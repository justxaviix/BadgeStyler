#!/usr/bin/env node

import { constants as fsConstants } from "node:fs";
import { lstat, mkdir, open, readdir, realpath, rmdir, unlink } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import {
    ADAPTER_FILES,
    ARTWORK_COUNT,
    PACKAGE_NAME,
    PACKAGE_SOURCE_FILES,
    PACKAGE_VERSION,
    assertExactEntries,
    assertPathsDisjoint,
    assertRegularFile,
    assertUserpluginAllowList,
    deriveAssetManifest,
    derivePackageAllowList,
    isPathWithin,
    resolveOwnedWorkspace,
    sha256,
    validatePackageLock,
    validatePackageManifest,
    validatePackageArchive
} from "./staging.mjs";
import { execute, validateEquicordWorkspaceStatus } from "./stageEquicord.mjs";
import { validateAssetManifestRecords, validateScannerEvidence } from "./validateEquicordBuild.mjs";

export const EQUILOTL_VERSION = "2.3.1";
export const EQUILOTL_PLATFORM = "windows-x64";
export const EQUILOTL_FILENAME = "EquilotlCli.exe";
export const EQUILOTL_SHA256 = "c57c6c49fce6bdae351897a570611186c3aca19dcf441bb21c43f76d9f9066f5";

const OWNER_NAME = "BadgeStyler E3.3";
const WORKSPACE_PREFIX = "badgestyler-e3.3-";
const ASAR_RELATIVE_PATH = "equicord/dist/desktop.asar";
const RENDERER_RELATIVE_PATH = "equicord/dist/desktop/renderer.js";
const BUILD_COMMAND = ["pnpm", "build", "--standalone"];
const PLUGIN_INPUTS = [
    "src/userplugins/badgeStyler/index.ts",
    "src/userplugins/badgeStyler/settings.ts",
    "src/userplugins/badgeStyler/assets.ts"
];
const RESTORED_SOURCE_PATHS = ["scripts/build/build.mjs", "scripts/build/common.mjs"];
const OUTPUT_FILES = [EQUILOTL_FILENAME, "desktop.asar", "payload-manifest.json"];

function fail(message) {
    throw new Error(message);
}

function samePath(left, right) {
    const a = path.resolve(left);
    const b = path.resolve(right);
    return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function fileIdentity(stats) {
    return { dev: String(stats.dev), ino: String(stats.ino), birthtimeMs: stats.birthtimeMs };
}

function sameIdentity(left, right) {
    return Boolean(left && right && left.dev === right.dev && left.ino === right.ino && left.birthtimeMs === right.birthtimeMs);
}

function isReparsePoint(stats) {
    return stats.isSymbolicLink() || Boolean(stats.attributes & 0x400);
}

function assertSha256Text(value, label) {
    if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) fail(`${label} must be a lowercase SHA-256 digest`);
    return value;
}

function assertFullRevision(value, label) {
    if (typeof value !== "string" || !/^[a-f0-9]{40}$/.test(value)) fail(`${label} must be a full 40-character source SHA`);
    return value;
}

function assertAbsolutePath(value, label) {
    if (typeof value !== "string" || !path.isAbsolute(value)) fail(`${label} must be an explicit absolute path`);
    return path.resolve(value);
}

async function readRegularFileBytes(filePath, label = filePath) {
    let before;
    try {
        before = await lstat(filePath);
    } catch (error) {
        if (error.code === "ENOENT") fail(`${label} is missing: ${filePath}`);
        throw error;
    }
    if (!before.isFile() || isReparsePoint(before) || before.nlink !== 1) fail(`${label} must be a regular, single-link file: ${filePath}`);

    const noFollow = typeof fsConstants.O_NOFOLLOW === "number" ? fsConstants.O_NOFOLLOW : 0;
    const handle = await open(filePath, fsConstants.O_RDONLY | noFollow);
    let contents;
    try {
        const opened = await handle.stat();
        if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino) fail(`${label} was replaced while being opened: ${filePath}`);
        contents = await handle.readFile();
    } finally {
        await handle.close();
    }

    const after = await lstat(filePath);
    if (!after.isFile() || isReparsePoint(after) || after.nlink !== 1 ||
        before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size ||
        before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) {
        fail(`${label} changed while being read: ${filePath}`);
    }
    return contents;
}

async function readJsonFile(filePath, label) {
    try {
        return JSON.parse((await readRegularFileBytes(filePath, label)).toString("utf8").replace(/^\uFEFF/, ""));
    } catch (error) {
        if (error instanceof SyntaxError) fail(`${label} is invalid JSON: ${error.message}`);
        throw error;
    }
}

async function assertNoReparsePath(rootDirectory, candidatePath) {
    const root = path.resolve(rootDirectory);
    const candidate = path.resolve(candidatePath);
    if (!isPathWithin(root, candidate)) fail(`Input path escapes the staging workspace: ${candidate}`);
    let current = root;
    const rootStats = await lstat(root);
    if (!rootStats.isDirectory() || isReparsePoint(rootStats)) fail(`Staging workspace is not a real directory: ${root}`);
    const relative = path.relative(root, candidate);
    for (const segment of relative.split(path.sep).filter(Boolean)) {
        current = path.join(current, segment);
        const stats = await lstat(current);
        if (isReparsePoint(stats)) fail(`Input path contains a symlink or reparse point: ${current}`);
        if (current !== candidate && !stats.isDirectory()) fail(`Input parent is not a directory: ${current}`);
    }
}

async function readWorkspaceFile(workspace, filePath, label = filePath) {
    try {
        await assertNoReparsePath(workspace, filePath);
    } catch (error) {
        if (error.code === "ENOENT") fail(`${label} is missing: ${filePath}`);
        throw error;
    }
    return readRegularFileBytes(filePath, label);
}

async function hashWorkspaceFile(workspace, filePath, label = filePath) {
    return sha256(await readWorkspaceFile(workspace, filePath, label));
}

async function readGit(args, cwd) {
    return execute("git", args, { cwd, preserveOutput: true });
}

async function validateGitCheckout(directory, expectedSha, label, { clean, gitRead }) {
    const gitRoot = (await gitRead(["rev-parse", "--show-toplevel"], directory)).trim();
    if (!samePath(await realpath(gitRoot), await realpath(directory))) fail(`${label} path is not its Git checkout root`);
    const head = (await gitRead(["rev-parse", "--verify", "HEAD"], directory)).trim().toLowerCase();
    if (head !== expectedSha) fail(`${label} HEAD mismatch: expected ${expectedSha}, received ${head}`);
    const status = await gitRead(["status", "--porcelain=v1", "--untracked-files=all"], directory);
    if (clean && status.length) fail(`${label} source checkout is not clean:\n${status}`);
    if (!clean) validateEquicordWorkspaceStatus(status);
}

function sameStringSet(actual, expected, label) {
    if (!Array.isArray(actual) || new Set(actual).size !== actual.length ||
        [...actual].sort().join("\n") !== [...expected].sort().join("\n")) {
        fail(`${label} do not match the expected set`);
    }
    return true;
}

function assertToolchain(stageToolchain, buildToolchain) {
    for (const key of ["node", "npm", "pnpm"]) {
        if (typeof stageToolchain?.[key] !== "string" || !/^\d+\.\d+\.\d+$/.test(stageToolchain[key]) ||
            buildToolchain?.[key] !== stageToolchain[key]) {
            fail(`Staging and build toolchain evidence mismatch: ${key}`);
        }
    }
    if (stageToolchain.pnpm !== "12.18.0") fail("Staging evidence does not use the approved pnpm version 12.18.0");
    return { node: stageToolchain.node, npm: stageToolchain.npm, pnpm: stageToolchain.pnpm };
}

async function validateWorkspace({ workspacePath, stagingEvidencePath, buildEvidencePath, asarPath, gitRead }) {
    const workspace = assertAbsolutePath(workspacePath, "Staging workspace");
    const canonicalWorkspace = await realpath(workspace);
    if (!samePath(workspace, canonicalWorkspace)) fail("Staging workspace path must be canonical and must not use a link or reparse-point alias");
    const stagePath = assertAbsolutePath(stagingEvidencePath, "Staging evidence path");
    const buildPath = assertAbsolutePath(buildEvidencePath, "Build-validation evidence path");
    const expectedStagePath = path.join(canonicalWorkspace, "staging-manifest.json");
    if (!samePath(stagePath, expectedStagePath)) fail("Staging evidence must be staging-manifest.json inside the supplied workspace");
    if (!isPathWithin(canonicalWorkspace, buildPath) || samePath(canonicalWorkspace, buildPath)) fail("Build evidence must be inside the supplied staging workspace");
    if (!samePath(asarPath, path.join(canonicalWorkspace, ASAR_RELATIVE_PATH))) fail(`desktop.asar must be the prepared artifact at ${ASAR_RELATIVE_PATH} inside the supplied workspace`);

    await assertNoReparsePath(canonicalWorkspace, stagePath);
    await assertNoReparsePath(canonicalWorkspace, buildPath);
    const stagingBytes = await readWorkspaceFile(canonicalWorkspace, stagePath, "Staging evidence");
    let staging;
    try {
        staging = JSON.parse(stagingBytes.toString("utf8").replace(/^\uFEFF/, ""));
    } catch (error) {
        if (error instanceof SyntaxError) fail(`Staging evidence is invalid JSON: ${error.message}`);
        throw error;
    }
    if (staging.schemaVersion !== 1) fail(`Unsupported staging evidence schema: ${staging.schemaVersion ?? "<missing>"}`);
    const runId = staging.runId;
    if (typeof runId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(runId)) fail("Staging evidence has an invalid run identifier");
    if (path.basename(canonicalWorkspace) !== `${WORKSPACE_PREFIX}${runId}`) fail("Staging workspace name does not match its run identifier");
    if (staging.workspaceIdentity?.owner !== OWNER_NAME || !samePath(staging.workspaceIdentity?.path ?? "", canonicalWorkspace)) fail("Staging evidence does not identify the supplied owned workspace");

    const ownedWorkspace = await resolveOwnedWorkspace(path.dirname(canonicalWorkspace), runId);
    if (!samePath(ownedWorkspace, canonicalWorkspace)) fail("Staging evidence does not resolve to the supplied owned workspace");
    const ownerPath = path.join(canonicalWorkspace, "workspace-owner.json");
    const owner = await readJsonFile(ownerPath, "Workspace ownership marker");
    if (owner.schemaVersion !== 2 || owner.owner !== OWNER_NAME || owner.runId !== runId ||
        !samePath(owner.workspacePath ?? "", canonicalWorkspace) || !owner.workspaceIdentity) {
        fail("Workspace ownership marker does not match staging evidence");
    }

    const buildPrefix = `build-validation-${runId}-`;
    const buildNameMatch = path.basename(buildPath).startsWith(buildPrefix)
        ? /^([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.json$/.exec(path.basename(buildPath).slice(buildPrefix.length))
        : null;
    if (!buildNameMatch) fail("Build evidence filename does not identify this staging run and a validation run");
    const buildBytes = await readWorkspaceFile(canonicalWorkspace, buildPath, "Build-validation evidence");
    let build;
    try {
        build = JSON.parse(buildBytes.toString("utf8").replace(/^\uFEFF/, ""));
    } catch (error) {
        if (error instanceof SyntaxError) fail(`Build-validation evidence is invalid JSON: ${error.message}`);
        throw error;
    }
    if (build.schemaVersion !== 1 || build.runId !== runId || !samePath(build.workspaceIdentity?.path ?? "", canonicalWorkspace) ||
        build.workspaceIdentity?.owner !== OWNER_NAME) fail("Build evidence does not belong to the supplied staging run/workspace");
    if (String(build.workspaceIdentity?.filesystem?.dev) !== owner.workspaceIdentity.dev ||
        String(build.workspaceIdentity?.filesystem?.ino) !== owner.workspaceIdentity.ino) {
        fail("Build evidence filesystem identity does not match the owned staging workspace");
    }

    const badgeSha = assertFullRevision(staging.sourceRevisions?.badgeStyler, "BadgeStyler source revision");
    const equicordSha = assertFullRevision(staging.sourceRevisions?.equicord, "Equicord source revision");
    if (build.sourceRevisions?.badgeStyler !== badgeSha) fail("Build evidence BadgeStyler source revision differs from staging evidence");
    if (build.sourceRevisions?.equicord !== equicordSha) fail("Build evidence Equicord source revision differs from staging evidence");

    if (build.validation?.passed !== true || !Array.isArray(build.validation.failures) || build.validation.failures.length !== 0) {
        fail("Build-validation evidence is failed or incomplete");
    }
    if (!Array.isArray(build.build?.command) || build.build.command.join("\n") !== BUILD_COMMAND.join("\n") || build.build.exitStatus !== 0 || build.build.launchError) {
        fail("Build evidence does not record a successful pnpm build --standalone invocation");
    }
    if (staging.userplugins?.validation !== "passed" || staging.userplugins.badgeStylerRBExcluded !== true) fail("Staging evidence does not confirm successful userplugin validation and badgeStylerRB exclusion");
    sameStringSet(staging.userplugins.allowedDirectories, ["badgeStyler"], "Staging plugin allow-list");
    sameStringSet(staging.userplugins.actualDirectories, ["badgeStyler"], "Staged plugin directories");
    if (!build.scanner || typeof build.scanner !== "object" || Array.isArray(build.scanner)) {
        fail("Build evidence must contain one persisted desktop plugin scanner object");
    }
    validateScannerEvidence([build.scanner]);

    return { canonicalWorkspace, runId, buildValidationId: buildNameMatch[1], staging, build, owner, stagingBytes, buildBytes, badgeSha, equicordSha };
}

async function validateStagedInputs(context) {
    const { canonicalWorkspace: workspace, staging, badgeSha, equicordSha, gitRead } = context;
    const badgeSource = path.join(workspace, "badge-styler-source");
    const equicord = path.join(workspace, "equicord");
    const plugin = path.join(equicord, "src", "userplugins", "badgeStyler");
    const assetsDirectory = path.join(plugin, "assets");
    for (const target of [badgeSource, equicord, path.join(equicord, "src"), path.join(equicord, "src", "userplugins"), plugin, assetsDirectory]) {
        await assertNoReparsePath(workspace, target);
    }

    await validateGitCheckout(badgeSource, badgeSha, "BadgeStyler", { clean: true, gitRead });
    await validateGitCheckout(equicord, equicordSha, "Equicord", { clean: false, gitRead });
    await assertUserpluginAllowList(path.join(equicord, "src", "userplugins"));
    const packageManifest = JSON.parse((await readWorkspaceFile(workspace, path.join(badgeSource, "package.json"), "BadgeStyler package.json")).toString("utf8"));
    validatePackageManifest(packageManifest);
    if (packageManifest.name !== PACKAGE_NAME || packageManifest.version !== PACKAGE_VERSION) fail("BadgeStyler package identity/version does not match the release contract");
    if (staging.package?.name !== PACKAGE_NAME || staging.package.version !== PACKAGE_VERSION || staging.package.private !== true) fail("Staging evidence does not confirm the private BadgeStyler 1.0.0 package");
    await assertNoReparsePath(workspace, path.join(badgeSource, "package-lock.json"));
    await validatePackageLock(badgeSource, packageManifest);

    const adapterEvidence = staging.adapter?.sourceAndStagedHashes;
    if (!Array.isArray(adapterEvidence) || adapterEvidence.length !== ADAPTER_FILES.length) fail("Staging evidence does not contain all three canonical adapter records");
    const adapterHashes = new Map();
    for (const record of adapterEvidence) {
        const filename = path.basename(record.path ?? "");
        if (!ADAPTER_FILES.includes(filename) || record.path !== `src/adapters/equicord/${filename}` ||
            !/^[a-f0-9]{64}$/.test(record.sha256 ?? "") || record.sha256 !== record.stagedSha256 || adapterHashes.has(filename)) {
            fail(`Invalid staged adapter evidence: ${record.path ?? "<missing>"}`);
        }
        const sourcePath = path.join(badgeSource, "src", "adapters", "equicord", filename);
        const stagedPath = path.join(plugin, filename);
        if (await hashWorkspaceFile(workspace, sourcePath) !== record.sha256 || await hashWorkspaceFile(workspace, stagedPath) !== record.stagedSha256) fail(`Adapter source/staged hash mismatch: ${filename}`);
        adapterHashes.set(filename, record.sha256);
    }

    const sourceHashes = staging.package?.sourceFiles;
    if (!sourceHashes || PACKAGE_SOURCE_FILES.some(file => {
        const values = sourceHashes[file];
        return !values || !/^[a-f0-9]{64}$/.test(values.sourceSha256 ?? "") || values.sourceSha256 !== values.archiveSha256;
    })) fail("Staging evidence has incomplete or inconsistent package source hashes");
    for (const sourcePath of PACKAGE_SOURCE_FILES) {
        if (await hashWorkspaceFile(workspace, path.join(badgeSource, sourcePath)) !== sourceHashes[sourcePath].sourceSha256) fail(`BadgeStyler package source hash mismatch: ${sourcePath}`);
    }

    const expectedAssets = deriveAssetManifest(
        (await readWorkspaceFile(workspace, path.join(badgeSource, "src", "resources", "artworkFiles.ts"))).toString("utf8"),
        (await readWorkspaceFile(workspace, path.join(badgeSource, "src", "adapters", "equicord", "assets.ts"))).toString("utf8"),
        ARTWORK_COUNT
    );
    const stageAssets = staging.assets?.manifest;
    if (staging.assets?.count !== ARTWORK_COUNT || !Array.isArray(stageAssets) || stageAssets.length !== ARTWORK_COUNT) fail(`Staging evidence must contain exactly ${ARTWORK_COUNT} artwork records`);
    const expectedNames = [];
    const expectedHashes = [];
    const seenAssets = new Set();
    for (const record of stageAssets) {
        const match = /^assets\/([^/]+)$/.exec(record.path ?? "");
        if (!match || seenAssets.has(match[1]) || !/^[a-f0-9]{64}$/.test(record.sha256 ?? "") || record.sha256 !== record.stagedSha256) {
            fail(`Invalid or duplicate staged asset evidence: ${record.path ?? "<missing>"}`);
        }
        seenAssets.add(match[1]);
        expectedNames.push(match[1]);
        expectedHashes.push({ filename: match[1], sha256: record.sha256 });
        const sourceAsset = path.join(badgeSource, "assets", match[1]);
        const stagedAsset = path.join(assetsDirectory, match[1]);
        if (await hashWorkspaceFile(workspace, sourceAsset) !== record.sha256 || await hashWorkspaceFile(workspace, stagedAsset) !== record.stagedSha256) fail(`Artwork source/staged hash mismatch: ${match[1]}`);
    }
    sameStringSet(expectedNames, expectedAssets, "Staging artwork filenames versus package source mapping");
    await assertExactEntries(plugin, { "index.ts": "file", "settings.ts": "file", "assets.ts": "file", assets: "directory" }, "Staged BadgeStyler plugin");
    await assertExactEntries(assetsDirectory, Object.fromEntries(expectedNames.map(name => [name, "file"])), "Staged BadgeStyler artwork");

    const packageArchive = path.join(workspace, `${PACKAGE_NAME}-${PACKAGE_VERSION}.tgz`);
    assertSha256Text(staging.package.archiveSha256, "Staged npm archive hash");
    const packageArchiveBytes = await readWorkspaceFile(workspace, packageArchive, "Internal BadgeStyler package archive");
    if (staging.package.archive !== path.basename(packageArchive) || sha256(packageArchiveBytes) !== staging.package.archiveSha256) {
        fail("Internal BadgeStyler package archive does not match staging evidence");
    }
    const packageAllowList = await derivePackageAllowList(badgeSource, packageManifest);
    const archiveValidation = validatePackageArchive(packageArchiveBytes, packageAllowList, {
        name: PACKAGE_NAME,
        version: PACKAGE_VERSION,
        filename: path.basename(packageArchive),
        files: (staging.package.members ?? []).map(member => ({ path: member }))
    }, Object.fromEntries(PACKAGE_SOURCE_FILES.map(file => [file, sourceHashes[file].sourceSha256])));
    sameStringSet(staging.package.members, archiveValidation.members, "Staging package archive member evidence");
    if (staging.dependency?.name !== PACKAGE_NAME || staging.dependency.kind !== "devDependency" ||
        staging.dependency.specifier !== `file:../${path.basename(packageArchive)}` ||
        staging.dependency.lockfileValidation?.validated !== true) fail("Staging evidence does not confirm the expected internal package dependency");
    const equicordManifest = JSON.parse((await readWorkspaceFile(workspace, path.join(equicord, "package.json"), "Staged Equicord package.json")).toString("utf8"));
    if (equicordManifest.devDependencies?.[PACKAGE_NAME] !== staging.dependency.specifier) fail("Staged Equicord dependency differs from staging evidence");
    if (await hashWorkspaceFile(workspace, path.join(equicord, "pnpm-lock.yaml")) !== staging.dependency.lockfileSha256) fail("Staged Equicord lockfile hash differs from staging evidence");

    return { equicord, plugin, assetsDirectory, expectedNames, expectedHashes };
}

async function validateBuildEvidence(context, staged) {
    const { build } = context;
    const toolchain = assertToolchain(context.staging.toolchain, build.toolchain);
    if (build.assets?.count !== ARTWORK_COUNT || !Array.isArray(build.assets.records) || build.assets.records.length !== ARTWORK_COUNT) {
        fail(`Build evidence must contain exactly ${ARTWORK_COUNT} validated artwork records`);
    }
    validateAssetManifestRecords(build.assets.records, staged.expectedHashes, staged.assetsDirectory);
    const stageHashes = new Map(staged.expectedHashes.map(item => [item.filename, item.sha256]));
    const seenAssetNames = new Set();
    for (const record of build.assets.records) {
        const expectedHash = stageHashes.get(record.filename);
        if (!expectedHash || seenAssetNames.has(record.filename) || record.importUri !== `file://./assets/${record.filename}?base64` ||
            record.decodedMatchesSource !== true || record.sourceByteLength <= 0 || record.sourceByteLength !== record.decodedByteLength ||
            record.sourceSha256 !== expectedHash || record.decodedSha256 !== expectedHash ||
            !Number.isInteger(record.emittedBase64Length) || record.emittedBase64Length <= 0 ||
            !/^[a-f0-9]{64}$/.test(record.emittedBase64Sha256 ?? "") || record.bundleLiteralPresent !== true ||
            record.metafileInput !== `file-uri:${record.importUri}` || !Number.isInteger(record.bytesInOutput) || record.bytesInOutput <= 0) {
            fail(`Build evidence does not establish successful asset validation: ${record.filename ?? "<missing>"}`);
        }
        seenAssetNames.add(record.filename);
    }
    sameStringSet([...seenAssetNames], staged.expectedNames, "Build evidence artwork records");

    const renderer = build.renderer;
    if (renderer?.output !== "dist/desktop/renderer.js" || renderer.entryPoint !== "src/Vencord.ts" ||
        !Number.isInteger(renderer.byteLength) || renderer.byteLength <= 0 || !/^[a-f0-9]{64}$/.test(renderer.sha256 ?? "")) {
        fail("Build evidence does not record valid desktop renderer integrity data");
    }
    const rendererPath = path.join(staged.equicord, ...RENDERER_RELATIVE_PATH.split("/").slice(1));
    await assertNoReparsePath(context.canonicalWorkspace, rendererPath);
    const rendererBytes = readWorkspaceFile(context.canonicalWorkspace, rendererPath, "Prepared desktop renderer");
    const rendererContents = rendererBytes.then(bytes => {
        if (bytes.length !== renderer.byteLength || sha256(bytes) !== renderer.sha256) fail("Prepared desktop renderer differs from successful build evidence");
        return bytes;
    });
    const output = renderer.metafile?.outputs?.[renderer.output];
    if (!output || output.entryPoint !== renderer.entryPoint || output.bytes !== renderer.byteLength) fail("Renderer metafile does not match the recorded desktop renderer");
    for (const input of PLUGIN_INPUTS) {
        const expectedBytes = renderer.inputContributions?.[input];
        if (!Number.isInteger(expectedBytes) || expectedBytes <= 0 || output.inputs?.[input]?.bytesInOutput !== expectedBytes) {
            fail(`Build evidence does not establish renderer contribution from ${input}`);
        }
    }
    if (!Array.isArray(renderer.assetInputs) || renderer.assetInputs.length !== ARTWORK_COUNT) fail("Renderer evidence does not contain all 80 artwork contributions");
    const rendererAssetNames = new Set();
    for (const asset of renderer.assetInputs) {
        const uri = `file://./assets/${asset.filename}?base64`;
        if (!stageHashes.has(asset.filename) || rendererAssetNames.has(asset.filename) || asset.input !== `file-uri:${uri}` || !Number.isInteger(asset.bytesInOutput) || asset.bytesInOutput <= 0 ||
            output.inputs?.[asset.input]?.bytesInOutput !== asset.bytesInOutput) fail(`Renderer evidence has an invalid asset contribution: ${asset.filename ?? "<missing>"}`);
        rendererAssetNames.add(asset.filename);
    }
    sameStringSet([...rendererAssetNames], staged.expectedNames, "Renderer artwork contributions");

    const asar = build.desktopAsar;
    if (asar?.path !== "dist/desktop.asar" || !Number.isSafeInteger(asar.byteLength) || asar.byteLength <= 0 ||
        !/^[a-f0-9]{64}$/.test(asar.sha256 ?? "") || asar.rendererEntry !== "renderer.js" || asar.rendererMatchesBuild !== true ||
        asar.rendererByteLength !== renderer.byteLength || asar.rendererSha256 !== renderer.sha256) {
        fail("Build evidence does not establish a valid desktop.asar and matching renderer");
    }

    const originalHashes = build.originalSourceHashes;
    const restoredHashes = build.restorationHashes;
    if (!originalHashes || !restoredHashes || !sameStringSet(Object.keys(originalHashes), RESTORED_SOURCE_PATHS, "Original build source hashes") ||
        !sameStringSet(Object.keys(restoredHashes), RESTORED_SOURCE_PATHS, "Restored build source hashes")) {
        fail("Build evidence is missing complete Equicord instrumentation restoration hashes");
    }
    for (const file of RESTORED_SOURCE_PATHS) {
        assertSha256Text(originalHashes[file], `Original ${file} hash`);
        assertSha256Text(restoredHashes[file], `Restored ${file} hash`);
        if (restoredHashes[file] !== originalHashes[file]) fail(`Equicord instrumentation source was not restored: ${file}`);
    }

    return { toolchain, rendererBytes: rendererContents, renderer, asar };
}

async function validateInputPayload(context, staged, buildValidation, desktopAsarPath, equilotlPath, expectedEquilotlSha256) {
    const asarBytes = await readWorkspaceFile(context.canonicalWorkspace, desktopAsarPath, "Prepared desktop.asar");
    if (asarBytes.length !== buildValidation.asar.byteLength || sha256(asarBytes) !== buildValidation.asar.sha256) {
        fail("Supplied desktop.asar size or SHA-256 differs from successful build evidence");
    }
    const equilotlStats = await assertRegularFile(equilotlPath);
    if (equilotlStats.nlink !== 1) fail("Equilotl executable must be a regular single-link file");
    const equilotlBytes = await readRegularFileBytes(equilotlPath, "Equilotl executable");
    const equilotlSha256 = sha256(equilotlBytes);
    if (equilotlSha256 !== expectedEquilotlSha256) fail(`Equilotl SHA-256 mismatch: expected ${expectedEquilotlSha256}, received ${equilotlSha256}`);

    const actualRenderer = await buildValidation.rendererBytes;
    return {
        asarBytes,
        equilotlBytes,
        rendererBytes: actualRenderer,
        equilotlSha256,
        asarSha256: buildValidation.asar.sha256,
        toolchain: buildValidation.toolchain
    };
}

async function validateOutputParent(outputPath, workspacePath, inputs) {
    const parent = path.dirname(outputPath);
    let parentStats;
    try {
        parentStats = await lstat(parent);
    } catch (error) {
        if (error.code === "ENOENT") fail(`Output parent directory does not exist: ${parent}`);
        throw error;
    }
    if (!parentStats.isDirectory() || isReparsePoint(parentStats)) fail(`Output parent must be a real directory: ${parent}`);
    if (!samePath(parent, await realpath(parent))) fail(`Output parent must not resolve through a symlink or reparse point: ${parent}`);
    assertPathsDisjoint(workspacePath, outputPath, "Payload output");
    for (const input of inputs) assertPathsDisjoint(input, outputPath, "Payload output/input");
    try {
        await lstat(outputPath);
        fail(`Refusing to overwrite an existing output directory or file: ${outputPath}`);
    } catch (error) {
        if (error.code !== "ENOENT") throw error;
    }
    return { path: parent, identity: fileIdentity(parentStats) };
}

async function writeOwnedFile(outputPath, filename, contents, outputIdentity, parentIdentity, createdFiles) {
    await assertOutputDirectory(outputPath, outputIdentity, parentIdentity);
    const filePath = path.join(outputPath, filename);
    const handle = await open(filePath, "wx", 0o600);
    let identity;
    try {
        const stats = await handle.stat();
        if (!stats.isFile() || isReparsePoint(stats)) fail(`Created output is not a regular file: ${filePath}`);
        identity = fileIdentity(stats);
        createdFiles.set(filename, identity);
        await handle.writeFile(contents);
        await handle.sync();
    } finally {
        await handle.close();
    }
    await assertOutputDirectory(outputPath, outputIdentity, parentIdentity);
    const written = await lstat(filePath);
    if (!written.isFile() || isReparsePoint(written) || written.nlink !== 1 || !sameIdentity(identity, fileIdentity(written))) {
        fail(`Created output file changed while being written: ${filePath}`);
    }
    const verified = await readRegularFileBytes(filePath, `Assembled ${filename}`);
    if (!verified.equals(contents)) fail(`Assembled file changed while being verified: ${filename}`);
}

async function assertOutputDirectory(outputPath, outputIdentity, parentIdentity) {
    const parent = path.dirname(outputPath);
    const parentStats = await lstat(parent);
    if (!parentStats.isDirectory() || isReparsePoint(parentStats) || !sameIdentity(parentIdentity, fileIdentity(parentStats)) || !samePath(parent, await realpath(parent))) {
        fail(`Output parent changed during assembly: ${parent}`);
    }
    const stats = await lstat(outputPath);
    if (!stats.isDirectory() || isReparsePoint(stats) || !sameIdentity(outputIdentity, fileIdentity(stats)) || !samePath(outputPath, await realpath(outputPath))) {
        fail(`Payload output directory changed during assembly: ${outputPath}`);
    }
}

async function cleanupCreatedOutput(outputPath, outputIdentity, parentIdentity, createdFiles) {
    const failures = [];
    try {
        await assertOutputDirectory(outputPath, outputIdentity, parentIdentity);
        for (const [filename, expectedIdentity] of createdFiles) {
            const filePath = path.join(outputPath, filename);
            let stats;
            try {
                stats = await lstat(filePath);
            } catch (error) {
                if (error.code === "ENOENT") continue;
                throw error;
            }
            if (!stats.isFile() || isReparsePoint(stats) || stats.nlink !== 1 || !sameIdentity(expectedIdentity, fileIdentity(stats))) {
                fail(`Refusing to remove replaced payload output: ${filePath}`);
            }
            await assertOutputDirectory(outputPath, outputIdentity, parentIdentity);
            await unlink(filePath);
        }
        await assertOutputDirectory(outputPath, outputIdentity, parentIdentity);
        if ((await readdir(outputPath)).length !== 0) fail("Payload output contains unexpected files; refusing cleanup");
        await assertOutputDirectory(outputPath, outputIdentity, parentIdentity);
        await rmdir(outputPath);
    } catch (error) {
        failures.push(error.message);
    }
    return failures;
}

function createPayloadManifest(context, buildValidation, inputBytes, evidenceHashes) {
    const { staging, runId, buildValidationId, badgeSha, equicordSha } = context;
    return {
        schemaVersion: 1,
        product: PACKAGE_NAME,
        version: staging.package.version,
        sourceRevisions: { badgeStyler: badgeSha, equicord: equicordSha },
        equilotl: {
            version: EQUILOTL_VERSION,
            platform: EQUILOTL_PLATFORM,
            filename: EQUILOTL_FILENAME,
            sha256: inputBytes.equilotlSha256,
            byteLength: inputBytes.equilotlBytes.length
        },
        build: {
            command: [...BUILD_COMMAND],
            exitStatus: 0,
            toolchain: buildValidation.toolchain,
            artworkCount: ARTWORK_COUNT,
            renderer: {
                path: "dist/desktop/renderer.js",
                byteLength: buildValidation.renderer.byteLength,
                sha256: buildValidation.renderer.sha256
            },
            desktopAsar: {
                path: "desktop.asar",
                byteLength: inputBytes.asarBytes.length,
                sha256: inputBytes.asarSha256,
                rendererMatchesBuild: true
            }
        },
        evidence: {
            stagingRunId: runId,
            stagingManifestSha256: evidenceHashes.staging,
            buildValidationRunId: runId,
            buildValidationId,
            buildValidationSha256: evidenceHashes.build
        },
        files: [
            { path: EQUILOTL_FILENAME, byteLength: inputBytes.equilotlBytes.length, sha256: inputBytes.equilotlSha256 },
            { path: "desktop.asar", byteLength: inputBytes.asarBytes.length, sha256: inputBytes.asarSha256 }
        ]
    };
}

export async function assemblePayload({
    workspacePath,
    stagingEvidencePath,
    buildEvidencePath,
    desktopAsarPath,
    equilotlPath,
    outputPath
}, {
    expectedEquilotlSha256 = EQUILOTL_SHA256,
    gitRead = readGit
} = {}) {
    const workspaceInput = assertAbsolutePath(workspacePath, "Staging workspace");
    const stagingInput = assertAbsolutePath(stagingEvidencePath, "Staging evidence path");
    const buildInput = assertAbsolutePath(buildEvidencePath, "Build-validation evidence path");
    const asarInput = assertAbsolutePath(desktopAsarPath, "desktop.asar path");
    const equilotlInput = assertAbsolutePath(equilotlPath, "Equilotl executable path");
    const output = assertAbsolutePath(outputPath, "Payload output path");
    assertSha256Text(expectedEquilotlSha256, "Expected Equilotl SHA-256");

    const context = await validateWorkspace({ workspacePath: workspaceInput, stagingEvidencePath: stagingInput, buildEvidencePath: buildInput, asarPath: asarInput, gitRead });
    const staged = await validateStagedInputs({ ...context, gitRead });
    const buildValidation = await validateBuildEvidence(context, staged);
    const inputBytes = await validateInputPayload(context, staged, buildValidation, asarInput, equilotlInput, expectedEquilotlSha256);
    if (sha256(await readWorkspaceFile(context.canonicalWorkspace, stagingInput, "Staging evidence")) !== sha256(context.stagingBytes)) fail("Staging evidence changed during payload assembly");
    if (sha256(await readWorkspaceFile(context.canonicalWorkspace, buildInput, "Build-validation evidence")) !== sha256(context.buildBytes)) {
        fail("Build-validation evidence changed during payload assembly");
    }
    const stageEvidenceHash = sha256(context.stagingBytes);
    const buildEvidenceHash = sha256(context.buildBytes);
    const manifest = createPayloadManifest(context, buildValidation, inputBytes, { staging: stageEvidenceHash, build: buildEvidenceHash });
    const manifestBytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, "utf8");
    const parent = await validateOutputParent(output, context.canonicalWorkspace, [stagingInput, buildInput, asarInput, equilotlInput]);

    try {
        await mkdir(output, { recursive: false });
    } catch (error) {
        if (error.code === "EEXIST") fail(`Refusing to overwrite an existing output directory or file: ${output}`);
        throw error;
    }
    const outputStats = await lstat(output);
    if (!outputStats.isDirectory() || isReparsePoint(outputStats)) fail(`Created payload output is not a real directory: ${output}`);
    const outputIdentity = fileIdentity(outputStats);
    const createdFiles = new Map();
    try {
        if (!samePath(output, await realpath(output))) fail(`Payload output resolves through a link or reparse point: ${output}`);
        await writeOwnedFile(output, EQUILOTL_FILENAME, inputBytes.equilotlBytes, outputIdentity, parent.identity, createdFiles);
        await writeOwnedFile(output, "desktop.asar", inputBytes.asarBytes, outputIdentity, parent.identity, createdFiles);
        await writeOwnedFile(output, "payload-manifest.json", manifestBytes, outputIdentity, parent.identity, createdFiles);
        await assertExactEntries(output, Object.fromEntries(OUTPUT_FILES.map(filename => [filename, "file"])), "Assembled payload");
        await assertOutputDirectory(output, outputIdentity, parent.identity);
        return { outputPath: output, manifest, manifestPath: path.join(output, "payload-manifest.json") };
    } catch (error) {
        const cleanupFailures = await cleanupCreatedOutput(output, outputIdentity, parent.identity, createdFiles);
        if (cleanupFailures.length) throw new AggregateError([error, ...cleanupFailures.map(message => new Error(message))], `${error.message}; partial payload retained at ${output}`);
        throw error;
    }
}

function usage() {
    return [
        "Assemble a release payload from matching E3.3 and E3.7 evidence.",
        "",
        "  node scripts/release/assemblePayload.mjs --workspace <path>",
        "    --staging-evidence <path> --build-evidence <path>",
        "    --desktop-asar <path> --equilotl-exe <path> --output <new-path>"
    ].join("\n");
}

export function parseAssemblyArgs(argv) {
    const names = new Map([
        ["--workspace", "workspacePath"],
        ["--staging-evidence", "stagingEvidencePath"],
        ["--build-evidence", "buildEvidencePath"],
        ["--desktop-asar", "desktopAsarPath"],
        ["--equilotl-exe", "equilotlPath"],
        ["--output", "outputPath"]
    ]);
    const values = {};
    for (let index = 0; index < argv.length; index++) {
        const name = argv[index];
        if (!names.has(name) || index + 1 >= argv.length || argv[index + 1].startsWith("--") || Object.hasOwn(values, names.get(name))) {
            fail(`Invalid assembler argument: ${name}\n${usage()}`);
        }
        values[names.get(name)] = argv[++index];
    }
    for (const key of names.values()) if (!values[key]) fail(`Missing required assembler argument for ${key}\n${usage()}`);
    return values;
}

async function runCli() {
    const result = await assemblePayload(parseAssemblyArgs(process.argv.slice(2)));
    process.stdout.write(`${JSON.stringify({ assembled: result.outputPath, manifest: result.manifestPath })}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    runCli().catch(error => {
        process.stderr.write(`[BadgeStyler payload assembly] ${error.stack ?? error.message}\n`);
        process.exitCode = 1;
    });
}
