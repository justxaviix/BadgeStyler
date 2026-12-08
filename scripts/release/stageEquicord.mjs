#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { readFile, readdir, realpath, writeFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

import {
    ADAPTER_FILES,
    ARTWORK_COUNT,
    PACKAGE_NAME,
    PACKAGE_SOURCE_FILES,
    PACKAGE_VERSION,
    PNPM_VERSION,
    assertEmptyUserpluginsDirectory,
    assertExactEntries,
    assertPathsDisjoint,
    assertRegularFile,
    assertUserpluginAllowList,
    cleanupOwnedWorkspace,
    createAssetEvidence,
    createOwnedWorkspace,
    createPluginDestination,
    deriveAssetManifest,
    derivePackageAllowList,
    packageJsonWithBadgeStyler,
    sha256,
    sha256File,
    sha512Integrity,
    stageVerifiedFiles,
    validateLockfileDelta,
    validatePackageArchive,
    validateTarballSpecifier,
    validatePackageManifest,
    validatePackageLock,
    writeExclusiveJson
} from "./staging.mjs";

const SCRIPT_DIRECTORY = path.dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = await realpath(path.resolve(SCRIPT_DIRECTORY, "../.."));
const BADGESTYLER_REPOSITORY = "https://github.com/justxaviix/BadgeStyler.git";
const EQUICORD_REPOSITORY = "https://github.com/Equicord/Equicord.git";

function usage() {
    return [
        "Stage a pinned BadgeStyler adapter into a fresh temporary Equicord checkout.",
        "",
        "  node scripts/release/stageEquicord.mjs --badge-sha <40-hex> --equicord-sha <40-hex>",
        "    --temp-root <existing-absolute-directory> --protected-equicord-checkout <existing-path>",
        "    --node-version <exact-x.y.z> --npm-version <exact-x.y.z>",
        "",
        "Cleanup an owned workspace after E3.4:",
        "  node scripts/release/stageEquicord.mjs --cleanup-run-id <uuid>",
        "    --temp-root <existing-absolute-directory> --protected-equicord-checkout <existing-path>"
    ].join("\n");
}

function parseArgs(argv) {
    const values = new Map();
    for (let index = 0; index < argv.length; index++) {
        const key = argv[index];
        if (!key.startsWith("--") || index + 1 >= argv.length || argv[index + 1].startsWith("--")) {
            throw new Error(`Invalid argument near ${key}\n${usage()}`);
        }
        if (values.has(key)) throw new Error(`Duplicate argument ${key}`);
        values.set(key, argv[++index]);
    }
    return values;
}

function required(values, key) {
    const value = values.get(key);
    if (!value) throw new Error(`Missing required option ${key}\n${usage()}`);
    return value;
}

function parseExactVersion(value, name) {
    if (!/^\d+\.\d+\.\d+$/.test(value)) throw new Error(`${name} must be an exact x.y.z version; received ${JSON.stringify(value)}`);
    return value.split(".").map(Number);
}

function atLeastVersion(actual, minimum) {
    const left = parseExactVersion(actual, "Node version");
    const right = parseExactVersion(minimum, "minimum Node version");
    for (let index = 0; index < 3; index++) {
        if (left[index] > right[index]) return true;
        if (left[index] < right[index]) return false;
    }
    return true;
}

function satisfiesSimpleNodeEngine(engine, actual) {
    const match = /^>=\s*(\d+\.\d+(?:\.\d+)?)$/.exec(engine ?? "");
    if (!match) return false;
    const minimum = match[1].split(".").map(Number);
    if (minimum.length === 2) minimum.push(0);
    return atLeastVersion(actual, minimum.join("."));
}

function execute(command, args, options = {}) {
    const result = spawnSync(command, args, {
        cwd: options.cwd,
        env: { ...process.env, ...options.env },
        encoding: "utf8",
        shell: options.shell ?? false,
        windowsHide: true,
        maxBuffer: 16 * 1024 * 1024
    });
    if (result.error) throw new Error(`Could not run ${command}: ${result.error.message}`);
    if (result.status !== 0) {
        const details = [result.stdout?.trim(), result.stderr?.trim()].filter(Boolean).join("\n");
        throw new Error(`${command} ${args.join(" ")} failed with exit code ${result.status}${details ? `:\n${details}` : ""}`);
    }
    return result.stdout.trim();
}

function isolatedPackageManagerEnvironment(overrides) {
    const env = { ...process.env };
    for (const key of Object.keys(env)) {
        if (/^npm_config_/i.test(key)) delete env[key];
    }
    return { ...env, ...overrides };
}

function versionCommand(command, args, env = {}) {
    const windows = process.platform === "win32";
    return execute(windows ? `${command}.cmd` : command, args, {
        shell: windows,
        env: { COREPACK_ENABLE_NETWORK: "0", ...env }
    });
}

function validateToolchain(nodeVersion, npmVersion) {
    parseExactVersion(nodeVersion, "Configured Node version");
    parseExactVersion(npmVersion, "Configured npm version");
    const actualNode = process.versions.node;
    if (actualNode !== nodeVersion) throw new Error(`Node toolchain mismatch: expected ${nodeVersion}, running ${actualNode}`);
    if (!atLeastVersion(actualNode, "22.18.0")) throw new Error(`BadgeStyler requires Node >=22.18.0; running ${actualNode}`);
    const actualNpm = versionCommand("npm", ["--version"]);
    if (actualNpm !== npmVersion) throw new Error(`npm toolchain mismatch: expected ${npmVersion}, found ${actualNpm}`);
    const actualPnpm = versionCommand("pnpm", ["--version"]);
    if (actualPnpm !== PNPM_VERSION) throw new Error(`pnpm toolchain mismatch: expected ${PNPM_VERSION}, found ${actualPnpm}`);
    return { node: actualNode, npm: actualNpm, pnpm: actualPnpm };
}

function runGit(args, cwd) {
    return execute("git", args, { cwd });
}

function validateFullCommitSha(value, name) {
    if (!/^[0-9a-f]{40}$/i.test(value)) throw new Error(`${name} must be an explicit full 40-character commit SHA`);
    return value.toLowerCase();
}

async function validateBadgeStylerSource(sourceDirectory, expectedSha) {
    const gitRoot = await realpath(runGit(["rev-parse", "--show-toplevel"], sourceDirectory));
    if (gitRoot !== sourceDirectory) throw new Error(`BadgeStyler package root is not the Git checkout root: ${gitRoot}`);
    const actualSha = runGit(["rev-parse", "--verify", "HEAD"], sourceDirectory).toLowerCase();
    if (actualSha !== expectedSha) throw new Error(`BadgeStyler source SHA mismatch: expected ${expectedSha}, found ${actualSha}`);
    const status = runGit(["status", "--porcelain=v1", "--untracked-files=all"], sourceDirectory);
    if (status) throw new Error(`BadgeStyler checkout is not clean at ${actualSha}; refusing to package uncommitted source:\n${status}`);
    const manifest = JSON.parse((await readFile(path.join(sourceDirectory, "package.json"), "utf8")).replace(/^\uFEFF/, ""));
    validatePackageManifest(manifest);
    try {
        await assertRegularFile(path.join(sourceDirectory, ".npmrc"));
        throw new Error("BadgeStyler release source must not contain a project .npmrc");
    } catch (error) {
        if (error.code !== "ENOENT") throw error;
    }
    await validatePackageLock(sourceDirectory, manifest);
    const packageAllowList = await derivePackageAllowList(sourceDirectory, manifest);
    for (const file of ADAPTER_FILES) await assertRegularFile(path.join(sourceDirectory, "src", "adapters", "equicord", file));
    await assertRegularFile(path.join(sourceDirectory, "src", "core", "badgeRegistry.ts"));
    await assertRegularFile(path.join(sourceDirectory, "src", "resources", "artworkFiles.ts"));
    return { manifest, packageAllowList };
}

async function validateProtectedEquicordCheckout(checkoutPath) {
    const checkout = await realpath(checkoutPath);
    const manifest = JSON.parse((await readFile(path.join(checkout, "package.json"), "utf8")).replace(/^\uFEFF/, ""));
    if (manifest.name !== "equicord") throw new Error(`Protected Equicord checkout must have package name equicord: ${checkout}`);
    const gitRoot = await realpath(runGit(["rev-parse", "--show-toplevel"], checkout));
    if (gitRoot !== checkout) throw new Error(`Protected Equicord path is not the checkout root: ${gitRoot}`);
    return checkout;
}

async function runNpmPack(workspacePath, packageSourceDirectory, packageAllowList, packageManifest, npmConfigPath, packageSourceHashes) {
    const expectedArchive = path.join(workspacePath, `${PACKAGE_NAME}-${PACKAGE_VERSION}.tgz`);
    const accidentalArchive = path.join(packageSourceDirectory, `${PACKAGE_NAME}-${PACKAGE_VERSION}.tgz`);
    try {
        await assertRegularFile(expectedArchive);
        throw new Error(`Refusing to overwrite an existing package archive: ${expectedArchive}`);
    } catch (error) {
        if (error.code !== "ENOENT") throw error;
    }
    const stdout = execute(process.platform === "win32" ? "npm.cmd" : "npm", ["pack", "--json", "--ignore-scripts"], {
        cwd: packageSourceDirectory,
        shell: process.platform === "win32",
        env: isolatedPackageManagerEnvironment({
            npm_config_pack_destination: workspacePath,
            npm_config_userconfig: npmConfigPath,
            npm_config_globalconfig: npmConfigPath
        })
    });
    let output;
    try {
        output = JSON.parse(stdout);
    } catch (error) {
        throw new Error(`npm pack --json returned invalid JSON: ${error.message}`);
    }
    const result = Array.isArray(output) ? output[0] : output;
    if (!result || typeof result !== "object") throw new Error("npm pack --json returned no package result");
    const archivePath = expectedArchive;
    try {
        await assertRegularFile(accidentalArchive);
        throw new Error(`npm pack wrote into its source checkout instead of the isolated workspace: ${accidentalArchive}`);
    } catch (error) {
        if (error.code !== "ENOENT") throw error;
    }
    await assertRegularFile(archivePath);
    const archive = await readFile(archivePath);
    const archiveValidation = validatePackageArchive(archive, packageAllowList, result, packageSourceHashes);
    if (result.name !== packageManifest.name || result.version !== packageManifest.version) throw new Error("Generated archive identity differs from package.json");
    return {
        path: archivePath,
        filename: path.basename(archivePath),
        sha256: sha256(archive),
        members: packageAllowList,
        sourceHashes: archiveValidation.sourceHashes
    };
}

function parseUserpluginState(userpluginsDirectory) {
    return readdir(userpluginsDirectory, { withFileTypes: true });
}

async function clonePinnedRepository(repository, expectedSha, checkoutDirectory, label) {
    execute("git", ["clone", "--no-checkout", "--filter=blob:none", "--no-tags", repository, checkoutDirectory]);
    runGit(["fetch", "--no-tags", "origin", expectedSha], checkoutDirectory);
    runGit(["checkout", "--detach", expectedSha], checkoutDirectory);
    const actualSha = runGit(["rev-parse", "--verify", "HEAD"], checkoutDirectory).toLowerCase();
    if (actualSha !== expectedSha) throw new Error(`${label} checkout SHA mismatch: expected ${expectedSha}, found ${actualSha}`);
    const status = runGit(["status", "--porcelain=v1", "--untracked-files=all"], checkoutDirectory);
    if (status) throw new Error(`Fresh ${label} checkout is not clean:\n${status}`);
    return checkoutDirectory;
}

async function prepareEquicordDependency(equicordDirectory, archivePath, npmConfigPath) {
    const packagePath = path.join(equicordDirectory, "package.json");
    const lockPath = path.join(equicordDirectory, "pnpm-lock.yaml");
    const equicordManifest = JSON.parse((await readFile(packagePath, "utf8")).replace(/^\uFEFF/, ""));
    if (equicordManifest.name !== "equicord") throw new Error(`Expected Equicord package, found ${equicordManifest.name ?? "<missing>"}`);
    if (equicordManifest.packageManager !== `pnpm@${PNPM_VERSION}`) throw new Error(`Equicord must pin pnpm@${PNPM_VERSION}`);
    if (!satisfiesSimpleNodeEngine(equicordManifest.engines?.node, process.versions.node)) throw new Error(`Equicord Node engine is unsupported by the running Node version: ${equicordManifest.engines?.node ?? "<missing>"}`);
    try {
        await assertRegularFile(path.join(equicordDirectory, ".npmrc"));
        throw new Error("Pinned Equicord source contains an unsupported root .npmrc");
    } catch (error) {
        if (error.code !== "ENOENT") throw error;
    }
    const originalLock = await readFile(lockPath, "utf8");
    await assertNoPackageDependency(equicordManifest, originalLock);
    const specifier = `file:${path.relative(equicordDirectory, archivePath).split(path.sep).join("/")}`;
    await validateTarballSpecifier(specifier, equicordDirectory, archivePath);
    const updatedManifest = packageJsonWithBadgeStyler(equicordManifest, specifier);
    const manifestBytes = `${JSON.stringify(updatedManifest, null, 4)}\n`;
    await writeFile(packagePath, manifestBytes);

    execute(process.platform === "win32" ? "pnpm.cmd" : "pnpm", ["install", "--lockfile-only", "--ignore-scripts", "--no-frozen-lockfile"], {
        cwd: equicordDirectory,
        shell: process.platform === "win32",
        env: isolatedPackageManagerEnvironment({
            COREPACK_ENABLE_NETWORK: "0",
            npm_config_userconfig: npmConfigPath,
            npm_config_globalconfig: npmConfigPath,
            NODE_ENV: "development"
        })
    });

    const afterManifest = JSON.parse((await readFile(packagePath, "utf8")).replace(/^\uFEFF/, ""));
    if (JSON.stringify(afterManifest) !== JSON.stringify(updatedManifest)) throw new Error("pnpm changed Equicord package.json beyond the intended BadgeStyler devDependency");
    const updatedLock = await readFile(lockPath, "utf8");
    const archiveHash = await sha256File(archivePath);
    const lockValidation = validateLockfileDelta(originalLock, updatedLock, specifier, sha512Integrity(await readFile(archivePath)));
    return {
        specifier,
        lockValidation,
        lockfileSha256: sha256(updatedLock),
        archiveSha256AfterLock: archiveHash
    };
}

function validateEquicordWorkspaceChanges(equicordDirectory) {
    const lines = runGit(["status", "--porcelain=v1", "--untracked-files=all"], equicordDirectory).split(/\r?\n/).filter(Boolean);
    for (const line of lines) {
        const filePath = line.slice(3).replaceAll("\\", "/");
        if (filePath === "package.json" || filePath === "pnpm-lock.yaml" || filePath.startsWith("src/userplugins/badgeStyler/")) continue;
        throw new Error(`Unexpected Equicord workspace change after staging: ${line}`);
    }
}

async function listUnreferencedAssetEntries(assetDirectory, referencedNames) {
    const entries = await readdir(assetDirectory, { withFileTypes: true });
    for (const entry of entries) {
        if (entry.isSymbolicLink() || !entry.isFile()) throw new Error(`Unsupported asset source entry: ${entry.name}`);
    }
    return entries.filter(entry => !referencedNames.includes(entry.name)).map(entry => entry.name).sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
}

async function stageRelease(args) {
    const badgeSha = validateFullCommitSha(required(args, "--badge-sha"), "BadgeStyler SHA");
    const equicordSha = validateFullCommitSha(required(args, "--equicord-sha"), "Equicord SHA");
    const tempRootInput = required(args, "--temp-root");
    const protectedEquicordInput = required(args, "--protected-equicord-checkout");
    const nodeExpected = required(args, "--node-version");
    const npmExpected = required(args, "--npm-version");

    const toolchain = validateToolchain(nodeExpected, npmExpected);
    if (!path.isAbsolute(tempRootInput)) throw new Error("--temp-root must be an absolute path");
    const protectedEquicord = await validateProtectedEquicordCheckout(protectedEquicordInput);
    const badgeRoot = await realpath(PACKAGE_ROOT);
    const tempRoot = await realpath(tempRootInput);
    assertPathsDisjoint(tempRoot, badgeRoot, "Temporary root");
    assertPathsDisjoint(tempRoot, protectedEquicord, "Temporary root");

    await validateBadgeStylerSource(PACKAGE_ROOT, badgeSha);

    const owner = await createOwnedWorkspace(tempRoot, [badgeRoot, protectedEquicord]);
    let success = false;
    let stagingError;
    try {
        const badgeSourceDirectory = path.join(owner.workspacePath, "badge-styler-source");
        await clonePinnedRepository(BADGESTYLER_REPOSITORY, badgeSha, badgeSourceDirectory, "BadgeStyler");
        const { manifest: badgePackage, packageAllowList } = await validateBadgeStylerSource(badgeSourceDirectory, badgeSha);
        const npmConfigPath = path.join(owner.workspacePath, "release.npmrc");
        await writeFile(npmConfigPath, "", { flag: "wx" });
        const resourceText = await readFile(path.join(badgeSourceDirectory, "src/resources/artworkFiles.ts"), "utf8");
        const adapterText = await readFile(path.join(badgeSourceDirectory, "src/adapters/equicord/assets.ts"), "utf8");
        const assetNames = deriveAssetManifest(resourceText, adapterText, ARTWORK_COUNT);
        const assetDirectory = path.join(badgeSourceDirectory, "assets");
        const assetEvidence = await createAssetEvidence(assetDirectory, assetNames);
        const excludedAssets = await listUnreferencedAssetEntries(assetDirectory, assetNames);
        const adapterEvidence = [];
        for (const filename of ADAPTER_FILES) {
            const filePath = path.join(badgeSourceDirectory, "src/adapters/equicord", filename);
            adapterEvidence.push({ path: `src/adapters/equicord/${filename}`, sha256: await sha256File(filePath) });
        }
        const packageSourceHashes = Object.fromEntries(await Promise.all(PACKAGE_SOURCE_FILES.map(async file => [file, await sha256File(path.join(badgeSourceDirectory, file))])));

        const packageArchive = await runNpmPack(owner.workspacePath, badgeSourceDirectory, packageAllowList, badgePackage, npmConfigPath, packageSourceHashes);
        await validateBadgeStylerSource(badgeSourceDirectory, badgeSha);
        const equicordDirectory = await clonePinnedRepository(EQUICORD_REPOSITORY, equicordSha, path.join(owner.workspacePath, "equicord"), "Equicord");
        const userpluginsDirectory = path.join(equicordDirectory, "src/userplugins");
        await assertEmptyUserpluginsDirectory(userpluginsDirectory);
        const { pluginDirectory, assetDirectory: stagedAssetDirectory } = await createPluginDestination(userpluginsDirectory);

        const stagedAdapter = await stageVerifiedFiles(path.join(badgeSourceDirectory, "src/adapters/equicord"), pluginDirectory,
            adapterEvidence.map(item => ({ source: path.basename(item.path), destination: path.basename(item.path), sha256: item.sha256 })));
        const stagedAssets = await stageVerifiedFiles(assetDirectory, stagedAssetDirectory,
            assetEvidence.map(item => ({ source: path.basename(item.path), destination: path.basename(item.path), sha256: item.sha256 })));

        await assertUserpluginAllowList(userpluginsDirectory);
        await assertExactEntries(pluginDirectory, { "index.ts": "file", "settings.ts": "file", "assets.ts": "file", assets: "directory" }, "BadgeStyler plugin directory");
        await assertExactEntries(stagedAssetDirectory, Object.fromEntries(assetNames.map(filename => [filename, "file"])), "BadgeStyler assets directory");

        const dependency = await prepareEquicordDependency(equicordDirectory, packageArchive.path, npmConfigPath);
        if (dependency.archiveSha256AfterLock !== packageArchive.sha256) throw new Error("BadgeStyler package archive changed while the dependency lock was being prepared");
        validateEquicordWorkspaceChanges(equicordDirectory);
        await assertUserpluginAllowList(userpluginsDirectory);
        await assertExactEntries(pluginDirectory, { "index.ts": "file", "settings.ts": "file", "assets.ts": "file", assets: "directory" }, "BadgeStyler plugin handoff contents");
        await assertExactEntries(stagedAssetDirectory, Object.fromEntries(assetNames.map(filename => [filename, "file"])), "BadgeStyler assets handoff contents");

        const actualUserplugins = (await parseUserpluginState(userpluginsDirectory)).map(entry => entry.name).sort();
        if (actualUserplugins.includes("badgeStylerRB")) throw new Error("badgeStylerRB is forbidden in the release workspace");
        const evidence = {
            schemaVersion: 1,
            runId: owner.runId,
            workspaceIdentity: { path: owner.workspacePath, owner: owner.marker.owner },
            sourceRevisions: { badgeStyler: badgeSha, equicord: equicordSha },
            package: {
                name: badgePackage.name,
                version: badgePackage.version,
                private: badgePackage.private,
                archive: packageArchive.filename,
                archiveSha256: packageArchive.sha256,
                sourceFiles: packageArchive.sourceHashes,
                members: packageArchive.members
            },
            toolchain,
            adapter: { sourceAndStagedHashes: adapterEvidence.map((item, index) => ({ ...item, stagedSha256: stagedAdapter[index].sha256 })) },
            assets: {
                count: assetNames.length,
                manifest: assetEvidence.map((item, index) => ({ ...item, stagedSha256: stagedAssets[index].sha256 })),
                excludedSourceEntries: excludedAssets
            },
            userplugins: {
                allowedDirectories: ["badgeStyler"],
                actualDirectories: actualUserplugins,
                badgeStylerRBExcluded: !actualUserplugins.includes("badgeStylerRB"),
                validation: "passed"
            },
            dependency: {
                name: PACKAGE_NAME,
                kind: "devDependency",
                specifier: dependency.specifier,
                lockfileSha256: dependency.lockfileSha256,
                lockfileValidation: dependency.lockValidation
            }
        };
        await writeExclusiveJson(path.join(owner.workspacePath, "staging-manifest.json"), evidence);
        success = true;
        return { runId: owner.runId, workspacePath: owner.workspacePath, manifestPath: path.join(owner.workspacePath, "staging-manifest.json"), evidence };
    } catch (error) {
        stagingError = error;
        throw error;
    } finally {
        if (!success) {
            try {
                await cleanupOwnedWorkspace(tempRoot, owner.runId, [badgeRoot, protectedEquicord]);
            } catch (cleanupError) {
                throw new AggregateError([stagingError, cleanupError], `Staging failed; workspace was left intact at ${owner.workspacePath}. Cleanup failed: ${cleanupError.message}`);
            }
        }
    }
}

async function runCli() {
    const args = parseArgs(process.argv.slice(2));
    const tempRoot = required(args, "--temp-root");
    const protectedEquicord = required(args, "--protected-equicord-checkout");
    const cleanupRunId = args.get("--cleanup-run-id");

    if (cleanupRunId) {
        if (args.size !== 3) throw new Error(`Cleanup accepts only --cleanup-run-id, --temp-root, and --protected-equicord-checkout\n${usage()}`);
        if (!path.isAbsolute(tempRoot)) throw new Error("--temp-root must be an absolute path");
        const badgeRoot = await realpath(PACKAGE_ROOT);
        const protectedRoot = await validateProtectedEquicordCheckout(protectedEquicord);
        const workspace = await cleanupOwnedWorkspace(tempRoot, cleanupRunId, [badgeRoot, protectedRoot]);
        process.stdout.write(`${JSON.stringify({ cleaned: workspace, runId: cleanupRunId })}\n`);
        return;
    }

    const allowed = new Set(["--badge-sha", "--equicord-sha", "--temp-root", "--protected-equicord-checkout", "--node-version", "--npm-version"]);
    for (const key of args.keys()) if (!allowed.has(key)) throw new Error(`Unknown option ${key}\n${usage()}`);
    const result = await stageRelease(args);
    process.stdout.write(`${JSON.stringify({ runId: result.runId, workspacePath: result.workspacePath, manifestPath: result.manifestPath })}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    runCli().catch(error => {
        process.stderr.write(`[BadgeStyler staging] ${error.stack ?? error.message}\n`);
        process.exitCode = 1;
    });
}

