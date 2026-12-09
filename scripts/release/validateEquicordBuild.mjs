#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { constants as fsConstants } from "node:fs";
import { mkdir, open, readFile, readdir, realpath, rmdir, unlink, lstat, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";

import {
    ADAPTER_FILES,
    ARTWORK_COUNT,
    assertExactEntries,
    assertPathsDisjoint,
    assertRegularFile,
    assertUserpluginAllowList,
    deriveAssetManifest,
    isPathWithin,
    resolveOwnedWorkspace,
    sha256File,
    writeExclusiveJson
} from "./staging.mjs";
import {
    execute,
    executePackageManager,
    packageManagerEnvironment,
    pnpmInstallEnvironment,
    resolvePackageManagerInvocation,
    validateEquicordWorkspaceStatus
} from "./stageEquicord.mjs";

export const PINNED_EQUICORD_SHA = "d4e64e006cc0c6172ff1069b598ddb76d9a94441";
export const EXPECTED_SOURCE_HASHES = Object.freeze({
    "scripts/build/common.mjs": "8e8ef51743b0342df2ab2c26321fc094468fcfd3196a763e6c7b70637da4762d",
    "scripts/build/build.mjs": "771cde4cd55cff50bafdc4c8912f495acbd8956a48146e436997e8c67c3cb2f9"
});

const WORKSPACE_PREFIX = "badgestyler-e3.3-";
const WORKSPACE_OWNER = "BadgeStyler E3.3";
const DESKTOP_RENDERER = "dist/desktop/renderer.js";
const BUILD_COMMAND = ["pnpm", "build", "--standalone"];
const SCAN_MARKER = "__BADGESTYLER_E37_PLUGIN_SCAN__";
const ASSET_MARKER = "__BADGESTYLER_E37_ASSET__";

function fail(message) {
    throw new Error(message);
}

function hashBytes(bytes) {
    return createHash("sha256").update(bytes).digest("hex");
}

function sameIdentity(left, right) {
    return left.dev === right.dev && left.ino === right.ino;
}

function fileIdentity(stats) {
    return { dev: stats.dev, ino: stats.ino };
}

function isReparsePoint(stats) {
    return stats.isSymbolicLink() || Boolean(stats.attributes & 0x400);
}

async function readRegularFileBytes(filePath, { singleLink = true, expectedIdentity } = {}) {
    const before = await lstat(filePath);
    if (!before.isFile() || isReparsePoint(before) || (singleLink && before.nlink !== 1) ||
        (expectedIdentity && !sameIdentity(fileIdentity(before), expectedIdentity))) {
        fail(`Expected a regular, non-link file: ${filePath}`);
    }
    const noFollow = typeof fsConstants.O_NOFOLLOW === "number" ? fsConstants.O_NOFOLLOW : 0;
    const handle = await open(filePath, fsConstants.O_RDONLY | noFollow);
    let bytes;
    try {
        const opened = await handle.stat();
        if (!opened.isFile() || !sameIdentity(fileIdentity(opened), fileIdentity(before)) ||
            (expectedIdentity && !sameIdentity(fileIdentity(opened), expectedIdentity))) {
            fail(`File changed while being opened: ${filePath}`);
        }
        bytes = await handle.readFile();
    } finally {
        await handle.close();
    }
    const after = await lstat(filePath);
    if (!after.isFile() || isReparsePoint(after) || !sameIdentity(fileIdentity(before), fileIdentity(after)) ||
        before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) {
        fail(`File changed while being read: ${filePath}`);
    }
    return bytes;
}

export async function safeWriteSameFile(filePath, bytes, expectedIdentity, expectedContents, {
    onMutationStart = () => {},
    writeChunk = (handle, contents, offset, length, position) => handle.write(contents, offset, length, position)
} = {}) {
    const before = await lstat(filePath);
    if (!before.isFile() || isReparsePoint(before) || before.nlink !== 1 || !sameIdentity(fileIdentity(before), expectedIdentity)) {
        fail(`Refusing to write a replaced or linked instrumentation file: ${filePath}`);
    }
    const noFollow = typeof fsConstants.O_NOFOLLOW === "number" ? fsConstants.O_NOFOLLOW : 0;
    const handle = await open(filePath, fsConstants.O_RDWR | noFollow);
    try {
        const opened = await handle.stat();
        if (!opened.isFile() || !sameIdentity(fileIdentity(opened), expectedIdentity)) {
            fail(`Instrumentation file changed while being opened: ${filePath}`);
        }
        if (expectedContents && !(await handle.readFile()).equals(expectedContents)) {
            fail(`Instrumentation file contents changed before replacement: ${filePath}`);
        }
        onMutationStart();
        await handle.truncate(0);
        let offset = 0;
        while (offset < bytes.length) {
            const { bytesWritten } = await writeChunk(handle, bytes, offset, bytes.length - offset, offset);
            if (bytesWritten === 0) fail(`Could not write instrumentation file completely: ${filePath}`);
            offset += bytesWritten;
        }
        await handle.sync();
    } finally {
        await handle.close();
    }
    const after = await lstat(filePath);
    if (!after.isFile() || isReparsePoint(after) || after.nlink !== 1 || !sameIdentity(fileIdentity(after), expectedIdentity)) {
        fail(`Instrumentation file changed while being written: ${filePath}`);
    }
}

export function replaceExactAnchors(source, edits) {
    let output = source;
    for (const { anchor, replacement, label } of edits) {
        if (!anchor) fail(`Instrumentation anchor is empty${label ? `: ${label}` : ""}`);
        const occurrences = output.split(anchor).length - 1;
        if (occurrences !== 1) fail(`Expected exactly one instrumentation anchor${label ? ` (${label})` : ""}; found ${occurrences}`);
        output = output.replace(anchor, replacement);
    }
    return output;
}

function scannerInstrumentation() {
    return [
        "            const e37Entry = userPlugin ? e37UserPluginEntries.find(entry => entry.name === fileName) : null;\n",
        "            if (fileName.startsWith(\"_\") || fileName.startsWith(\".\")) { if (e37Entry) { e37Entry.decision = \"excluded\"; e37Entry.reason = \"hidden or private entry name\"; } continue; }\n",
        "            if (fileName === \"index.ts\") { if (e37Entry) { e37Entry.decision = \"excluded\"; e37Entry.reason = \"reserved index.ts entry\"; } continue; }\n",
        "            if (/\\.(zip|rar|7z|tar|gz|bz2)/.test(fileName)) { if (e37Entry) { e37Entry.decision = \"excluded\"; e37Entry.reason = \"archive entry\"; } continue; }\n",
        "            if (e37Entry) e37Entry.targetSuffix = target;\n",
        "                        if (e37Entry) { e37Entry.decision = \"excluded\"; e37Entry.reason = \"target \" + target + \" excluded from \" + kind; }\n",
        "                    if (e37Entry) { e37Entry.decision = \"included\"; e37Entry.reason = target ? \"target accepted for \" + kind : \"no target suffix\"; e37Entry.generatedImport = { variable: \"p\" + i, specifier: \"./\" + dir + \"/\" + fileName.replace(/\\.tsx?$/, \"\") }; e37Entry.generatedMapEntry = \"[p\" + i + \".name]:p\" + i; e37Entry.metadata = { folderName: \"src/\" + dir + \"/\" + fileName, userPlugin }; }\n",
        "            if (kind === \"discordDesktop\" && process.env.BADGESTYLER_E37_SCAN_MARKER) console.info(process.env.BADGESTYLER_E37_SCAN_MARKER + JSON.stringify({ kind, entries: e37UserPluginEntries }));\n"
    ];
}

function instrumentationEdits() {
    const scanner = scannerInstrumentation();
    return {
        "scripts/build/common.mjs": [
            {
                label: "crypto import",
                anchor: 'import { exec, execSync } from "child_process";\n',
                replacement: 'import { exec, execSync } from "child_process";\nimport { createHash } from "crypto";\n'
            },
            {
                label: "evidence file writer import",
                anchor: 'import { access, readdir, readFile } from "fs/promises";\n',
                replacement: 'import { access, readdir, readFile, writeFile } from "fs/promises";\n'
            },
            {
                label: "scanner evidence collection",
                anchor: "            let i = 0;\n            for (const dir of pluginDirs) {\n",
                replacement: "            let i = 0;\n            const e37UserPluginEntries = [];\n            for (const dir of pluginDirs) {\n"
            },
            {
                label: "actual userplugins enumeration",
                anchor: "                const files = await readdir(fullDir, { withFileTypes: true });\n",
                replacement: "                const files = await readdir(fullDir, { withFileTypes: true });\n" +
                    "                if (userPlugin && process.env.BADGESTYLER_E37_SCAN_MARKER) e37UserPluginEntries.push(...files.map(file => ({ name: file.name, type: file.isDirectory() ? \"directory\" : file.isFile() ? \"file\" : file.isSymbolicLink() ? \"symlink\" : \"other\", targetSuffix: getPluginTarget(file.name), decision: \"pending\", reason: null, generatedImport: null, generatedMapEntry: null, metadata: null })));\n"
            },
            {
                label: "entry record association",
                anchor: "                    const fileName = file.name;\n",
                replacement: "                    const fileName = file.name;\n" + scanner[0]
            },
            {
                label: "hidden-entry decision",
                anchor: '                    if (fileName.startsWith("_") || fileName.startsWith(".")) continue;\n',
                replacement: scanner[1]
            },
            {
                label: "index-entry decision",
                anchor: '                    if (fileName === "index.ts") continue;\n',
                replacement: scanner[2]
            },
            {
                label: "archive-entry decision",
                anchor: "                    if (/\\.(zip|rar|7z|tar|gz|bz2)/.test(fileName)) continue;\n",
                replacement: scanner[3]
            },
            {
                label: "target decision capture",
                anchor: "                    const target = getPluginTarget(fileName);\n",
                replacement: "                    const target = getPluginTarget(fileName);\n" + scanner[4]
            },
            {
                label: "platform exclusion decision",
                anchor: "                        if (excluded) {\n",
                replacement: "                        if (excluded) {\n" + scanner[5]
            },
            {
                label: "generated import and metadata capture",
                anchor: "                    const folderName = `src/${dir}/${fileName}`;\n",
                replacement: scanner[6] + "                    const folderName = `src/${dir}/${fileName}`;\n"
            },
            {
                label: "actual scanner result emission",
                anchor: "            code += `export default {${pluginsCode}};export const PluginMeta={${metaCode}};export const ExcludedPlugins={${excludedCode}};`;\n",
                replacement: "            code += `export default {${pluginsCode}};export const PluginMeta={${metaCode}};export const ExcludedPlugins={${excludedCode}};`;\n" + scanner[7]
            },
            {
                label: "asset loader evidence",
                anchor: "            return {\n                contents: `export default ${JSON.stringify(content)}`\n            };\n",
                replacement: [
                    "            if (base64 && process.env.BADGESTYLER_E37_CAPTURE_ASSETS === \"1\" && process.env.BADGESTYLER_E37_ASSET_ROOT && process.env.BADGESTYLER_E37_ASSET_NAMES) {",
                    "                const assetRoot = resolve(process.env.BADGESTYLER_E37_ASSET_ROOT);",
                    "                const resolvedAssetPath = resolve(path);",
                    "                const relativeAssetPath = relative(assetRoot, resolvedAssetPath);",
                    "                const expectedNames = new Set(JSON.parse(process.env.BADGESTYLER_E37_ASSET_NAMES));",
                    "                if (expectedNames.has(relativeAssetPath) && !/[\\\\/]/.test(relativeAssetPath)) {",
                    "                    const sourceBytes = await readFile(path);",
                    "                    const emittedBytes = Buffer.from(content, \"base64\");",
                    "                    const hash = bytes => createHash(\"sha256\").update(bytes).digest(\"hex\");",
                    "                    if (!sourceBytes.equals(emittedBytes)) throw new Error(\"BadgeStyler asset loader changed emitted bytes for \" + uri);",
                    "                    console.info(process.env.BADGESTYLER_E37_ASSET_MARKER + JSON.stringify({ importUri: uri, resolvedPath: resolvedAssetPath, filename: relativeAssetPath, sourceByteLength: sourceBytes.length, sourceSha256: hash(sourceBytes), emittedBase64Length: Buffer.byteLength(content), emittedBase64Sha256: hash(Buffer.from(content, \"utf8\")), decodedByteLength: emittedBytes.length, decodedSha256: hash(emittedBytes), decodedMatchesSource: true, emittedBase64: content }));",
                    "                }",
                    "            }",
                    "            return {\n                contents: `export default ${JSON.stringify(content)}`\n            };\n"
                ].join("\n")
            }
        ],
        "scripts/build/build.mjs": [
            {
                label: "desktop renderer metafile",
                anchor: '        outfile: "dist/desktop/renderer.js",\n',
                replacement: '        outfile: "dist/desktop/renderer.js",\n        metafile: true,\n'
            }
        ]
    };
}

function commonBuildLoopEdit() {
    return {
        label: "capture asset evidence and desktop esbuild result",
        anchor: "            await build(cfg).catch(error => {\n                console.error(error.message);\n                process.exit(1);\n            });\n",
        replacement: [
            "            const e37CaptureVariable = \"BADGESTYLER_E37_CAPTURE_ASSETS\";",
            "            const e37PreviousCapture = process.env[e37CaptureVariable];",
            "            if (cfg.outfile === process.env.BADGESTYLER_E37_METAFILE_OUTFILE) process.env[e37CaptureVariable] = \"1\";",
            "            else delete process.env[e37CaptureVariable];",
            "            let result;",
            "            let buildError;",
            "            try {",
            "                try {",
            "                    result = await build(cfg);",
            "                } catch (error) {",
            "                    console.error(error.message);",
            "                    buildError = error;",
            "                }",
            "            } finally {",
            "                if (e37PreviousCapture === undefined) delete process.env[e37CaptureVariable];",
            "                else process.env[e37CaptureVariable] = e37PreviousCapture;",
            "            }",
            "            if (buildError) process.exit(1);",
            "            if (process.env.BADGESTYLER_E37_METAFILE_OUTFILE === cfg.outfile) {",
            "                if (!result.metafile) throw new Error(\"Desktop renderer build did not produce an esbuild metafile\");",
            "                const metafilePath = process.env.BADGESTYLER_E37_METAFILE_PATH;",
            "                if (!metafilePath) throw new Error(\"Missing BadgeStyler metafile evidence path\");",
            "                await writeFile(metafilePath, JSON.stringify(result.metafile), { flag: \"wx\" });",
            "            }",
            ""
        ].join("\n")
    };
}

export function buildInstrumentationEdits() {
    const edits = instrumentationEdits();
    edits["scripts/build/common.mjs"].push(commonBuildLoopEdit());
    return edits;
}

function normalizeNewlines(text) {
    const crlfCount = (text.match(/\r\n/g) ?? []).length;
    const lfCount = (text.match(/\n/g) ?? []).length;
    if (crlfCount !== 0 && crlfCount !== lfCount) fail("Instrumentation source has mixed line endings");
    return { text: text.replace(/\r\n/g, "\n"), lineEnding: crlfCount === lfCount && crlfCount > 0 ? "\r\n" : "\n" };
}

export function applySourceEdits(originalText, edits) {
    const { text, lineEnding } = normalizeNewlines(originalText);
    let output = replaceExactAnchors(text, edits.map(edit => ({
        ...edit,
        anchor: edit.anchor.replace(/\r?\n/g, "\n"),
        replacement: edit.replacement.replace(/\r?\n/g, "\n")
    })));
    if (lineEnding === "\r\n") output = output.replace(/\n/g, "\r\n");
    return output;
}

export function parseTaggedBuildOutput(stdout, stderr = "") {
    const scanner = [];
    const assets = [];
    for (const line of `${stdout}\n${stderr}`.split(/\r?\n/)) {
        if (line.startsWith(SCAN_MARKER)) scanner.push(JSON.parse(line.slice(SCAN_MARKER.length)));
        if (line.startsWith(ASSET_MARKER)) assets.push(JSON.parse(line.slice(ASSET_MARKER.length)));
    }
    return { scanner, assets };
}

export function validateScannerEvidence(scannerRecords) {
    if (!Array.isArray(scannerRecords) || scannerRecords.length !== 1) fail("Missing or duplicate desktop plugin scanner evidence");
    const scan = scannerRecords[0];
    if (scan.kind !== "discordDesktop" || !Array.isArray(scan.entries)) fail("Plugin scanner evidence is not for the Discord desktop renderer");
    if (scan.entries.length !== 1) fail(`Expected exactly one userplugin scanner entry, found ${scan.entries.length}`);
    const entry = scan.entries[0];
    if (entry.name !== "badgeStyler" || entry.type !== "directory" || entry.targetSuffix !== null || entry.decision !== "included" ||
        entry.generatedImport?.specifier !== "./userplugins/badgeStyler" || entry.generatedMapEntry !== `[${entry.generatedImport.variable}.name]:${entry.generatedImport.variable}` ||
        entry.metadata?.folderName !== "src/userplugins/badgeStyler" || entry.metadata?.userPlugin !== true) {
        fail("Desktop scanner did not discover and include the expected BadgeStyler directory and metadata");
    }
    return structuredClone(scan);
}

function resolveRendererOutput(metafile) {
    if (!metafile || typeof metafile !== "object" || !metafile.outputs || !metafile.inputs) fail("Desktop renderer metafile is missing or malformed");
    const matches = Object.entries(metafile.outputs).filter(([outputPath]) => path.resolve(outputPath) === path.resolve(DESKTOP_RENDERER));
    if (matches.length !== 1) fail(`Expected one desktop renderer metafile output, found ${matches.length}`);
    const [outputPath, output] = matches[0];
    if (path.resolve(output.entryPoint ?? "") !== path.resolve("src/Vencord.ts")) fail("Metafile desktop renderer entry point is not src/Vencord.ts");
    return { outputPath, output };
}

export function validateRendererEvidence({ metafile, pluginFileInputs, assetRecords, rendererBytes }) {
    const { outputPath, output } = resolveRendererOutput(metafile);
    const outputInputs = output.inputs ?? {};
    const requiredPluginInputs = ["src/userplugins/badgeStyler/index.ts", "src/userplugins/badgeStyler/settings.ts", "src/userplugins/badgeStyler/assets.ts"];
    const pluginContributions = Object.fromEntries(requiredPluginInputs.map(inputPath => {
        const contribution = outputInputs[inputPath]?.bytesInOutput;
        if (!Number.isInteger(contribution) || contribution <= 0) fail(`BadgeStyler input did not contribute bytes to desktop renderer: ${inputPath}`);
        return [inputPath, contribution];
    }));

    if (!Array.isArray(pluginFileInputs) || pluginFileInputs.length !== requiredPluginInputs.length ||
        new Set(pluginFileInputs.map(input => input.path)).size !== requiredPluginInputs.length ||
        pluginFileInputs.some(input => !requiredPluginInputs.includes(input.path) || input.bytesInOutput !== outputInputs[input.path]?.bytesInOutput || input.bytesInOutput <= 0)) {
        fail("Incomplete BadgeStyler plugin input contribution evidence");
    }
    if (!Array.isArray(assetRecords) || assetRecords.length !== ARTWORK_COUNT) fail(`Expected ${ARTWORK_COUNT} asset loader records, found ${assetRecords?.length ?? 0}`);
    const seenNames = new Set();
    const seenUris = new Set();
    const records = assetRecords.map(record => {
        if (typeof record.filename !== "string" || seenNames.has(record.filename)) fail(`Missing or duplicate BadgeStyler asset loader record: ${record.filename}`);
        const expectedImportUri = `file://./assets/${record.filename}?base64`;
        if (record.importUri !== expectedImportUri || seenUris.has(record.importUri)) {
            fail(`BadgeStyler asset import URI does not match its filename or is duplicated: ${record.importUri}`);
        }
        seenNames.add(record.filename);
        seenUris.add(record.importUri);
        if (record.decodedMatchesSource !== true || record.sourceByteLength !== record.decodedByteLength || record.sourceSha256 !== record.decodedSha256) {
            fail(`Decoded BadgeStyler asset bytes differ from source: ${record.filename}`);
        }
        const metafileKey = `file-uri:${record.importUri}`;
        const bytesInOutput = outputInputs[metafileKey]?.bytesInOutput;
        if (!Number.isInteger(bytesInOutput) || bytesInOutput <= 0) fail(`BadgeStyler asset input did not contribute to desktop renderer: ${metafileKey}`);
        const emittedBase64 = record.emittedBase64;
        if (typeof emittedBase64 !== "string" || Buffer.byteLength(emittedBase64) !== record.emittedBase64Length ||
            hashBytes(Buffer.from(emittedBase64, "utf8")) !== record.emittedBase64Sha256) {
            fail(`Invalid emitted base64 evidence for BadgeStyler asset: ${record.filename}`);
        }
        const needle = Buffer.from(JSON.stringify(emittedBase64), "utf8");
        if (rendererBytes.indexOf(needle) < 0) fail(`Emitted BadgeStyler asset value is absent from desktop renderer: ${record.filename}`);
        const { emittedBase64: _emittedBase64, ...auditableRecord } = record;
        return { ...auditableRecord, metafileInput: metafileKey, bytesInOutput, bundleLiteralPresent: true };
    });
    if (seenNames.size !== ARTWORK_COUNT) fail(`Expected ${ARTWORK_COUNT} unique BadgeStyler asset names, found ${seenNames.size}`);
    return {
        outputPath,
        outputInputs: { ...pluginContributions },
        assetRecords: records
    };
}

export function validateAssetManifestRecords(assetRecords, assetHashes, assetDirectory) {
    const expectedAssets = new Map(assetHashes.map(asset => [asset.filename, asset.sha256]));
    const seenAssetPaths = new Set();
    const resolvedPaths = [];
    for (const record of assetRecords) {
        const expectedPath = path.resolve(assetDirectory, record.filename ?? "");
        const resolvedPath = path.resolve(record.resolvedPath ?? "");
        if (!expectedAssets.has(record.filename) || seenAssetPaths.has(record.filename) || resolvedPath !== expectedPath ||
            record.sourceSha256 !== expectedAssets.get(record.filename) || record.decodedSha256 !== expectedAssets.get(record.filename)) {
            fail(`Asset loader evidence does not match the staged asset manifest: ${record.filename ?? "<missing>"}`);
        }
        seenAssetPaths.add(record.filename);
        resolvedPaths.push(resolvedPath);
    }
    if (seenAssetPaths.size !== ARTWORK_COUNT) fail(`Expected ${ARTWORK_COUNT} distinct staged asset loader paths, found ${seenAssetPaths.size}`);
    return resolvedPaths;
}

async function assertNoReparsePath(rootDirectory, candidatePath) {
    const root = path.resolve(rootDirectory);
    const candidate = path.resolve(candidatePath);
    if (!isPathWithin(root, candidate)) fail(`Path escapes the owned staging workspace: ${candidate}`);
    const relative = path.relative(root, candidate);
    let current = root;
    const rootStats = await lstat(current);
    if (!rootStats.isDirectory() || isReparsePoint(rootStats)) fail(`Workspace path is not a real directory: ${current}`);
    for (const segment of relative.split(path.sep).filter(Boolean)) {
        current = path.join(current, segment);
        const stats = await lstat(current);
        if (isReparsePoint(stats)) fail(`Symlink or reparse point is forbidden in validation path: ${current}`);
        if (current !== candidate && !stats.isDirectory()) fail(`Expected a real directory in validation path: ${current}`);
    }
    return current;
}

async function assertWorkspaceIdentity(identity) {
    const stats = await lstat(identity.workspacePath);
    if (!stats.isDirectory() || isReparsePoint(stats) || !sameIdentity(fileIdentity(stats), identity.filesystemIdentity)) {
        fail(`Owned staging workspace changed during build validation: ${identity.workspacePath}`);
    }
    const markerPath = path.join(identity.workspacePath, "workspace-owner.json");
    const markerBefore = await lstat(markerPath);
    if (!markerBefore.isFile() || isReparsePoint(markerBefore) || markerBefore.nlink !== 1 ||
        !sameIdentity(fileIdentity(markerBefore), identity.markerFilesystemIdentity)) {
        fail("Owned workspace marker was replaced during build validation");
    }
    const marker = await readJsonFile(markerPath);
    const markerAfter = await lstat(markerPath);
    if (!markerAfter.isFile() || isReparsePoint(markerAfter) || markerAfter.nlink !== 1 ||
        !sameIdentity(fileIdentity(markerBefore), fileIdentity(markerAfter)) ||
        marker.schemaVersion !== identity.ownershipMarker.schemaVersion ||
        marker.owner !== identity.ownershipMarker.owner ||
        marker.runId !== identity.ownershipMarker.runId ||
        marker.workspacePath !== identity.ownershipMarker.workspacePath ||
        !sameIdentity(marker.workspaceIdentity, identity.ownershipMarker.workspaceIdentity)) {
        fail("Owned workspace marker contents changed during build validation");
    }
}

async function assertBackupDirectoryIdentity(state) {
    const directory = path.resolve(state.backupDirectory);
    if (path.dirname(directory) !== path.resolve(state.workspaceIdentity.workspacePath) ||
        !isPathWithin(state.workspaceIdentity.workspacePath, directory)) {
        fail(`Instrumentation backup directory is outside the owned workspace: ${directory}`);
    }
    await assertWorkspaceIdentity(state.workspaceIdentity);
    await assertNoReparsePath(state.workspaceIdentity.workspacePath, directory);
    const stats = await lstat(directory);
    if (!stats.isDirectory() || isReparsePoint(stats) || !sameIdentity(fileIdentity(stats), state.backupDirectoryIdentity)) {
        fail(`Instrumentation backup directory was replaced or moved: ${directory}`);
    }
    return stats;
}

async function readVerifiedBackup(state, item) {
    await assertBackupDirectoryIdentity(state);
    const expectedPath = path.join(state.backupDirectory, `${path.basename(item.relativePath)}.original`);
    if (!item.backupPath || path.resolve(item.backupPath) !== path.resolve(expectedPath)) {
        fail(`Unexpected instrumentation backup path: ${item.relativePath}`);
    }
    await assertNoReparsePath(state.workspaceIdentity.workspacePath, expectedPath);
    const before = await lstat(expectedPath);
    if (!before.isFile() || isReparsePoint(before) || before.nlink !== 1 || !sameIdentity(fileIdentity(before), item.backupIdentity)) {
        fail(`Instrumentation backup file was replaced or linked: ${item.relativePath}`);
    }
    const bytes = await readRegularFileBytes(expectedPath, { expectedIdentity: item.backupIdentity });
    if (hashBytes(bytes) !== item.originalSha256 || !bytes.equals(item.originalBytes)) {
        fail(`Instrumentation backup is corrupt: ${item.relativePath}`);
    }
    await assertBackupDirectoryIdentity(state);
    const after = await lstat(expectedPath);
    if (!after.isFile() || isReparsePoint(after) || after.nlink !== 1 ||
        !sameIdentity(fileIdentity(after), item.backupIdentity) || !sameIdentity(fileIdentity(before), fileIdentity(after))) {
        fail(`Instrumentation backup changed while being verified: ${item.relativePath}`);
    }
    return bytes;
}

async function readJsonFile(filePath) {
    const bytes = await readRegularFileBytes(filePath);
    try {
        return JSON.parse(bytes.toString("utf8"));
    } catch (error) {
        throw new Error(`Invalid JSON in ${filePath}: ${error.message}`, { cause: error });
    }
}

async function verifyWorkspaceIdentity(workspaceInput, protectedCheckoutInput) {
    if (!path.isAbsolute(workspaceInput) || !path.isAbsolute(protectedCheckoutInput)) fail("Workspace and protected checkout arguments must be absolute paths");
    const workspaceCandidate = path.resolve(workspaceInput);
    const tempRoot = path.dirname(workspaceCandidate);
    const tempRootStats = await lstat(tempRoot);
    const workspaceStats = await lstat(workspaceCandidate);
    if (!tempRootStats.isDirectory() || isReparsePoint(tempRootStats) || !workspaceStats.isDirectory() || isReparsePoint(workspaceStats)) {
        fail("Staging workspace and its temporary root must be real directories");
    }
    const canonicalRoot = await realpath(tempRoot);
    const canonicalWorkspace = await realpath(workspaceCandidate);
    if (path.dirname(canonicalWorkspace) !== canonicalRoot || !isPathWithin(canonicalRoot, canonicalWorkspace)) {
        fail("Requested workspace is not a direct child of its temporary root");
    }
    assertPathsDisjoint(canonicalWorkspace, protectedCheckoutInput, "Protected development checkout");
    await assertNoReparsePath(canonicalWorkspace, path.join(canonicalWorkspace, "workspace-owner.json"));
    const preliminaryMarker = await readJsonFile(path.join(workspaceCandidate, "workspace-owner.json"));
    if (typeof preliminaryMarker.runId !== "string" || path.basename(workspaceCandidate) !== `${WORKSPACE_PREFIX}${preliminaryMarker.runId}`) {
        fail("Workspace path does not match its ownership marker run ID");
    }
    const workspacePath = await resolveOwnedWorkspace(tempRoot, preliminaryMarker.runId, [protectedCheckoutInput]);
    if (path.resolve(workspacePath) !== canonicalWorkspace || path.resolve(preliminaryMarker.workspacePath) !== canonicalWorkspace) {
        fail("Owned workspace path does not match the requested staging workspace");
    }
    assertPathsDisjoint(workspacePath, protectedCheckoutInput, "Protected development checkout");
    const afterOwnershipValidation = await lstat(workspacePath);
    if (!afterOwnershipValidation.isDirectory() || isReparsePoint(afterOwnershipValidation) || !sameIdentity(fileIdentity(workspaceStats), fileIdentity(afterOwnershipValidation))) {
        fail("Owned workspace changed while its identity was validated");
    }
    const markerPath = path.join(workspacePath, "workspace-owner.json");
    const markerStats = await lstat(markerPath);
    if (!markerStats.isFile() || isReparsePoint(markerStats) || markerStats.nlink !== 1) fail("Workspace owner marker is not a single-link regular file");
    const validatedMarker = await readJsonFile(markerPath);
    const markerAfterRead = await lstat(markerPath);
    if (!markerAfterRead.isFile() || isReparsePoint(markerAfterRead) || markerAfterRead.nlink !== 1 ||
        !sameIdentity(fileIdentity(markerStats), fileIdentity(markerAfterRead)) ||
        validatedMarker.schemaVersion !== preliminaryMarker.schemaVersion || validatedMarker.owner !== preliminaryMarker.owner ||
        validatedMarker.runId !== preliminaryMarker.runId || validatedMarker.workspacePath !== preliminaryMarker.workspacePath ||
        !sameIdentity(validatedMarker.workspaceIdentity, preliminaryMarker.workspaceIdentity)) {
        fail("Workspace owner marker changed while its identity was validated");
    }
    const manifestPath = path.join(workspacePath, "staging-manifest.json");
    await assertNoReparsePath(workspacePath, manifestPath);
    const manifest = await readJsonFile(manifestPath);
    if (manifest.schemaVersion !== 1 || manifest.runId !== preliminaryMarker.runId ||
        manifest.workspaceIdentity?.path !== workspacePath || manifest.workspaceIdentity?.owner !== WORKSPACE_OWNER ||
        preliminaryMarker.owner !== WORKSPACE_OWNER || preliminaryMarker.schemaVersion !== 2 || preliminaryMarker.workspacePath !== workspacePath) {
        fail("Staging manifest and workspace owner marker do not identify the same E3.3 workspace");
    }
    normalizeFullRevision(manifest.sourceRevisions?.badgeStyler, "Staging manifest BadgeStyler source revision");
    if (manifest.sourceRevisions?.equicord !== PINNED_EQUICORD_SHA) {
        fail("Staging manifest Equicord source revision does not match the E3.7 pinned revision");
    }
    return {
        workspacePath,
        tempRoot,
        runId: manifest.runId,
        manifestPath,
        manifest,
        filesystemIdentity: fileIdentity(afterOwnershipValidation),
        ownershipMarker: validatedMarker,
        markerFilesystemIdentity: fileIdentity(markerAfterRead),
        protectedCheckout: path.resolve(protectedCheckoutInput)
    };
}

async function gitOutput(args, cwd) {
    return execute("git", args, { cwd });
}

function normalizeFullRevision(revision, label) {
    if (typeof revision !== "string" || !/^[0-9a-f]{40}$/i.test(revision)) {
        fail(`${label} must be a full 40-character Git commit SHA`);
    }
    return revision.toLowerCase();
}

async function verifyGitCheckout(checkoutPath, expectedRevision, label, { clean }) {
    const head = (await gitOutput(["rev-parse", "--verify", "HEAD"], checkoutPath)).toLowerCase();
    if (head !== expectedRevision) fail(`${label} HEAD mismatch: expected ${expectedRevision}, received ${head}`);
    if (clean) {
        const status = execute("git", ["status", "--porcelain=v1", "--untracked-files=all"], { cwd: checkoutPath, preserveOutput: true });
        if (status.length) fail(`${label} source checkout is not clean:\n${status}`);
    }
    return head;
}

export async function verifyBadgeStylerCheckout(checkoutPath, stagingRevision) {
    const expectedRevision = normalizeFullRevision(stagingRevision, "Staging manifest BadgeStyler source revision");
    return verifyGitCheckout(checkoutPath, expectedRevision, "BadgeStyler", { clean: true });
}

async function verifyConfigFiles(workspacePath) {
    const userConfig = path.join(workspacePath, "release.user.npmrc");
    const globalConfig = path.join(workspacePath, "release.global.npmrc");
    if (userConfig === globalConfig) fail("Isolated npm configuration paths must be distinct");
    for (const configPath of [userConfig, globalConfig]) {
        await assertNoReparsePath(workspacePath, configPath);
        if ((await readRegularFileBytes(configPath)).length !== 0) fail(`Isolated npm configuration must be empty: ${configPath}`);
    }
    return { userConfig, globalConfig };
}

async function verifyStagedInputs(context) {
    const { workspacePath, manifest } = context;
    const equicordDirectory = path.join(workspacePath, "equicord");
    const badgeSourceDirectory = path.join(workspacePath, "badge-styler-source");
    const pluginDirectory = path.join(equicordDirectory, "src", "userplugins", "badgeStyler");
    for (const directory of [equicordDirectory, badgeSourceDirectory, path.join(equicordDirectory, "src"), path.join(equicordDirectory, "src", "userplugins"), pluginDirectory]) {
        await assertNoReparsePath(workspacePath, directory);
    }
    const equicordStats = await lstat(equicordDirectory);
    const actualBadgeSha = await verifyBadgeStylerCheckout(badgeSourceDirectory, manifest.sourceRevisions.badgeStyler);
    const actualEquicordSha = await verifyGitCheckout(equicordDirectory, PINNED_EQUICORD_SHA, "Equicord", { clean: false });
    const status = execute("git", ["status", "--porcelain=v1", "--untracked-files=all"], { cwd: equicordDirectory, preserveOutput: true });
    validateEquicordWorkspaceStatus(status);

    if (manifest.userplugins?.validation !== "passed" || manifest.userplugins?.badgeStylerRBExcluded !== true ||
        JSON.stringify(manifest.userplugins?.allowedDirectories) !== JSON.stringify(["badgeStyler"]) ||
        JSON.stringify(manifest.userplugins?.actualDirectories) !== JSON.stringify(["badgeStyler"])) {
        fail("Staging manifest does not confirm the exact badgeStyler-only userplugin allow-list");
    }
    await assertUserpluginAllowList(path.join(equicordDirectory, "src", "userplugins"));
    await assertExactEntries(pluginDirectory, { "index.ts": "file", "settings.ts": "file", "assets.ts": "file", assets: "directory" }, "Staged BadgeStyler plugin");

    const adapterEvidence = manifest.adapter?.sourceAndStagedHashes;
    if (!Array.isArray(adapterEvidence) || adapterEvidence.length !== ADAPTER_FILES.length) fail("Staging manifest has incomplete BadgeStyler adapter evidence");
    const adapterHashes = {};
    for (const item of adapterEvidence) {
        const filename = path.basename(item.path ?? "");
        if (!ADAPTER_FILES.includes(filename) || item.path !== `src/adapters/equicord/${filename}` || item.sha256 !== item.stagedSha256) {
            fail(`Unexpected BadgeStyler adapter evidence: ${item.path}`);
        }
        const stagedPath = path.join(pluginDirectory, filename);
        const sourcePath = path.join(badgeSourceDirectory, "src", "adapters", "equicord", filename);
        await assertNoReparsePath(workspacePath, stagedPath);
        await assertNoReparsePath(workspacePath, sourcePath);
        const actualHash = await sha256File(stagedPath);
        const sourceHash = await sha256File(sourcePath);
        if (actualHash !== item.stagedSha256 || sourceHash !== item.sha256) fail(`BadgeStyler adapter source or staged hash mismatch: ${filename}`);
        adapterHashes[filename] = actualHash;
    }
    if (Object.keys(adapterHashes).length !== ADAPTER_FILES.length) fail("Staging manifest omitted an adapter file");

    const resourceText = await readFile(path.join(badgeSourceDirectory, "src", "resources", "artworkFiles.ts"), "utf8");
    const sourceAssetsText = await readFile(path.join(badgeSourceDirectory, "src", "adapters", "equicord", "assets.ts"), "utf8");
    const mappedNames = deriveAssetManifest(resourceText, sourceAssetsText, ARTWORK_COUNT);
    const assetEvidence = manifest.assets?.manifest;
    if (manifest.assets?.count !== ARTWORK_COUNT || !Array.isArray(assetEvidence) || assetEvidence.length !== ARTWORK_COUNT) {
        fail(`Staging manifest must contain exactly ${ARTWORK_COUNT} mapped assets`);
    }
    const evidenceNames = assetEvidence.map(item => {
        const match = /^assets\/([^/]+)$/.exec(item.path ?? "");
        if (!match || !/^[a-f0-9]{64}$/.test(item.sha256 ?? "") || item.sha256 !== item.stagedSha256) fail(`Invalid staged asset evidence: ${item.path}`);
        return match[1];
    });
    if (new Set(evidenceNames).size !== ARTWORK_COUNT || [...mappedNames].sort().join("\n") !== [...evidenceNames].sort().join("\n")) {
        fail("Staged artwork evidence does not match the 80 source-mapped asset names");
    }
    const assetDirectory = path.join(pluginDirectory, "assets");
    const expectedAssetEntries = Object.fromEntries(evidenceNames.map(name => [name, "file"]));
    await assertExactEntries(assetDirectory, expectedAssetEntries, "Staged BadgeStyler artwork");
    const assetHashes = [];
    for (const item of assetEvidence) {
        const filename = path.basename(item.path);
        const filePath = path.join(assetDirectory, filename);
        const sourcePath = path.join(badgeSourceDirectory, "assets", filename);
        await assertNoReparsePath(workspacePath, filePath);
        await assertNoReparsePath(workspacePath, sourcePath);
        const actualHash = await sha256File(filePath);
        const sourceHash = await sha256File(sourcePath);
        if (actualHash !== item.stagedSha256 || sourceHash !== item.sha256) fail(`BadgeStyler asset source or staged hash mismatch: ${filename}`);
        assetHashes.push({ filename, sha256: actualHash });
    }
    if (assetHashes.length !== ARTWORK_COUNT) fail("Staged asset directory does not contain 80 validated files");
    return {
        equicordDirectory,
        equicordFilesystemIdentity: fileIdentity(equicordStats),
        badgeSourceDirectory,
        pluginDirectory,
        assetDirectory,
        badgeSha: actualBadgeSha,
        equicordSha: actualEquicordSha,
        adapterHashes,
        assetHashes,
        assetNames: mappedNames
    };
}

async function verifyToolchain(workspacePath, equicordDirectory, manifest) {
    const expected = manifest.toolchain;
    if (!expected || expected.pnpm !== "12.18.0" || !/^\d+\.\d+\.\d+$/.test(expected.npm ?? "") || !/^\d+\.\d+\.\d+$/.test(expected.node ?? "")) {
        fail("Staging manifest has invalid pinned toolchain versions");
    }
    const actualNode = process.versions.node;
    if (actualNode !== expected.node) fail(`Node toolchain mismatch: expected ${expected.node}, received ${actualNode}`);
    const configs = await verifyConfigFiles(workspacePath);
    const environment = packageManagerEnvironment(configs, { COREPACK_ENABLE_NETWORK: "0" });
    const npmVersion = await executePackageManager("npm", ["--version"], { cwd: equicordDirectory, env: environment });
    const pnpmVersion = await executePackageManager("pnpm", ["--version"], { cwd: equicordDirectory, env: environment });
    if (npmVersion !== expected.npm) fail(`npm toolchain mismatch: expected ${expected.npm}, received ${npmVersion}`);
    if (pnpmVersion !== expected.pnpm) fail(`pnpm toolchain mismatch: expected ${expected.pnpm}, received ${pnpmVersion}`);
    return { node: actualNode, npm: npmVersion, pnpm: pnpmVersion, configs };
}

function sourcePatchPlan(equicordDirectory) {
    const edits = buildInstrumentationEdits();
    return ["scripts/build/common.mjs", "scripts/build/build.mjs"].map(relativePath => ({
        relativePath,
        filePath: path.join(equicordDirectory, ...relativePath.split("/")),
        expectedSha256: EXPECTED_SOURCE_HASHES[relativePath],
        edits: edits[relativePath]
    }));
}

async function assertPathChain(root, filePath, expectedRootIdentity) {
    const resolved = path.resolve(filePath);
    if (!isPathWithin(root, resolved)) fail(`Instrumentation path escapes the Equicord checkout: ${resolved}`);
    let current = path.resolve(root);
    const rootStats = await lstat(current);
    if (!rootStats.isDirectory() || isReparsePoint(rootStats) ||
        (expectedRootIdentity && !sameIdentity(fileIdentity(rootStats), expectedRootIdentity))) {
        fail(`Equicord checkout root changed or is not a real directory: ${current}`);
    }
    const relative = path.relative(current, resolved);
    for (const segment of relative.split(path.sep).filter(Boolean)) {
        current = path.join(current, segment);
        const stats = await lstat(current);
        if (isReparsePoint(stats)) fail(`Instrumentation path contains a symlink or reparse point: ${current}`);
        if (current !== resolved && !stats.isDirectory()) fail(`Instrumentation parent is not a directory: ${current}`);
    }
}

export async function prepareInstrumentation(workspaceIdentity, equicordDirectory, runId, {
    files: fixturePlan,
    writeFileImpl = safeWriteSameFile
} = {}) {
    const { workspacePath } = workspaceIdentity;
    await assertWorkspaceIdentity(workspaceIdentity);
    if (typeof writeFileImpl !== "function") fail("Instrumentation writer must be a function");
    const plan = fixturePlan ?? sourcePatchPlan(equicordDirectory);
    const prepared = [];
    for (const item of plan) {
        const expectedPath = path.resolve(equicordDirectory, ...item.relativePath.split("/"));
        if (!isPathWithin(equicordDirectory, item.filePath) || path.resolve(item.filePath) !== expectedPath) {
            fail(`Instrumentation plan path does not match its relative path: ${item.relativePath}`);
        }
        await assertPathChain(equicordDirectory, item.filePath, workspaceIdentity.equicordFilesystemIdentity);
        const originalBytes = await readRegularFileBytes(item.filePath);
        const originalSha256 = hashBytes(originalBytes);
        if (item.expectedSha256 && originalSha256 !== item.expectedSha256) fail(`Pinned Equicord instrumentation source hash mismatch for ${item.relativePath}: expected ${item.expectedSha256}, received ${originalSha256}`);
        const patchedBytes = item.patchedBytes ?? Buffer.from(applySourceEdits(originalBytes.toString("utf8"), item.edits), "utf8");
        const currentBytes = await readRegularFileBytes(item.filePath);
        if (!currentBytes.equals(originalBytes)) fail(`Instrumentation source changed during preparation: ${item.relativePath}`);
        const stats = await lstat(item.filePath);
        prepared.push({
            ...item,
            originalBytes,
            originalSha256,
            identity: fileIdentity(stats),
            patchedBytes,
            patchedSha256: hashBytes(patchedBytes),
            modificationStarted: false
        });
    }

    const backupDirectory = path.join(workspacePath, `.build-validation-backup-${runId}-${randomUUID()}`);
    if (!isPathWithin(workspacePath, backupDirectory) || path.dirname(backupDirectory) !== workspacePath) fail("Instrumentation backup directory is outside the owned workspace");
    await mkdir(backupDirectory, { recursive: false });
    const backupDirectoryStats = await lstat(backupDirectory);
    if (!backupDirectoryStats.isDirectory() || isReparsePoint(backupDirectoryStats)) {
        fail(`Instrumentation backup path is not a real directory: ${backupDirectory}`);
    }
    const backupDirectoryIdentity = fileIdentity(backupDirectoryStats);
    const recoveryState = {
        backupDirectory,
        backupDirectoryIdentity,
        files: prepared,
        workspaceIdentity,
        equicordDirectory,
        equicordFilesystemIdentity: workspaceIdentity.equicordFilesystemIdentity
    };
    try {
        await assertWorkspaceIdentity(workspaceIdentity);
        await assertNoReparsePath(workspacePath, backupDirectory);
        const verifiedBackupDirectoryStats = await lstat(backupDirectory);
        if (!verifiedBackupDirectoryStats.isDirectory() || isReparsePoint(verifiedBackupDirectoryStats) ||
            !sameIdentity(fileIdentity(verifiedBackupDirectoryStats), backupDirectoryIdentity)) {
            fail(`Instrumentation backup directory changed during creation: ${backupDirectory}`);
        }
        for (const item of prepared) {
            await assertBackupDirectoryIdentity(recoveryState);
            const backupPath = path.join(backupDirectory, `${path.basename(item.relativePath)}.original`);
            await writeFile(backupPath, item.originalBytes, { flag: "wx" });
            item.backupPath = backupPath;
            await assertBackupDirectoryIdentity(recoveryState);
            const backupStats = await lstat(backupPath);
            if (!backupStats.isFile() || isReparsePoint(backupStats) || backupStats.nlink !== 1) {
                fail(`Instrumentation backup is not a regular single-link file: ${item.relativePath}`);
            }
            item.backupIdentity = fileIdentity(backupStats);
            await readVerifiedBackup(recoveryState, item);
        }
        for (const item of prepared) {
            await assertWorkspaceIdentity(workspaceIdentity);
            await writeFileImpl(item.filePath, item.patchedBytes, item.identity, item.originalBytes, {
                onMutationStart: () => { item.modificationStarted = true; }
            });
            if (await sha256File(item.filePath) !== item.patchedSha256) fail(`Instrumented source hash mismatch: ${item.relativePath}`);
        }
    } catch (error) {
        error.instrumentationState = recoveryState;
        throw error;
    }
    return recoveryState;
}

export async function restoreInstrumentation(state) {
    if (!state) return { restored: [], backupDirectory: null };
    const restored = [];
    const failures = [];
    for (const item of state.files) {
        try {
            await assertWorkspaceIdentity(state.workspaceIdentity);
            await assertPathChain(state.equicordDirectory, item.filePath, state.equicordFilesystemIdentity);
            const currentStats = await lstat(item.filePath);
            if (!currentStats.isFile() || isReparsePoint(currentStats) || currentStats.nlink !== 1 || !sameIdentity(fileIdentity(currentStats), item.identity)) {
                fail(`Cannot restore replaced instrumentation source safely: ${item.relativePath}`);
            }
            const currentBytes = await readRegularFileBytes(item.filePath);
            if (!item.modificationStarted) {
                if (hashBytes(currentBytes) !== item.originalSha256) {
                    fail(`Unmodified instrumentation source changed unexpectedly; backup retained: ${item.relativePath}`);
                }
            } else {
                if (!item.backupPath) fail(`Missing verified backup for modified source; backup retention required: ${item.relativePath}`);
                const backupBytes = await readVerifiedBackup(state, item);
                const isPartialPatch = currentBytes.length <= item.patchedBytes.length &&
                    item.patchedBytes.subarray(0, currentBytes.length).equals(currentBytes);
                if (!currentBytes.equals(item.originalBytes) && !currentBytes.equals(item.patchedBytes) && !isPartialPatch) {
                    fail(`Instrumentation source contents are outside the write-ahead states; backup retained: ${item.relativePath}`);
                }
                if (!currentBytes.equals(item.originalBytes)) {
                    await safeWriteSameFile(item.filePath, backupBytes, item.identity, currentBytes);
                }
            }
            const restoredHash = await sha256File(item.filePath);
            if (restoredHash !== item.originalSha256) fail(`Restored source hash mismatch: ${item.relativePath}`);
            restored.push({ path: item.relativePath, sha256: restoredHash });
        } catch (error) {
            failures.push(`${item.relativePath}: ${error.message}`);
        }
    }
    if (failures.length) return { restored, failures, backupDirectory: state.backupDirectory };
    try {
        await assertBackupDirectoryIdentity(state);
        const entries = await readdir(state.backupDirectory);
        await assertBackupDirectoryIdentity(state);
        const expected = state.files.filter(item => item.backupPath).map(item => `${path.basename(item.relativePath)}.original`).sort();
        if (entries.sort().join("\n") !== expected.join("\n")) fail("Instrumentation backup directory contains unexpected entries; backups retained");
        for (const item of state.files.filter(item => item.backupPath)) {
            await readVerifiedBackup(state, item);
            await assertBackupDirectoryIdentity(state);
            const backupStats = await lstat(item.backupPath);
            if (!backupStats.isFile() || isReparsePoint(backupStats) || backupStats.nlink !== 1 ||
                !sameIdentity(fileIdentity(backupStats), item.backupIdentity)) {
                fail(`Refusing to remove replaced instrumentation backup: ${item.relativePath}`);
            }
            await unlink(item.backupPath);
            await assertBackupDirectoryIdentity(state);
        }
        await assertBackupDirectoryIdentity(state);
        if ((await readdir(state.backupDirectory)).length !== 0) fail("Instrumentation backup directory changed during cleanup; backups retained");
        await assertBackupDirectoryIdentity(state);
        await rmdir(state.backupDirectory);
    } catch (error) {
        return { restored, failures: [`backup cleanup: ${error.message}`], backupDirectory: state.backupDirectory };
    }
    return { restored, backupDirectory: null };
}

export async function runWithInstrumentation(state, operation) {
    let result;
    let error = null;
    try {
        result = await operation();
    } catch (operationError) {
        error = operationError;
    }
    let restoration;
    try {
        restoration = await restoreInstrumentation(state);
    } catch (restoreError) {
        restoration = { restored: [], failures: [restoreError.message], backupDirectory: state?.backupDirectory ?? null };
    }
    if (restoration.failures?.length) {
        const restoreError = new Error(`Instrumentation restoration failed: ${restoration.failures.join("; ")}`);
        error = error
            ? new AggregateError([error, restoreError], `${error.message}; ${restoreError.message}`)
            : restoreError;
    }
    return { result, error, restoration };
}

export function buildEnvironment(toolchain, assetRoot, assetNames, metafilePath, inheritedEnvironment = process.env) {
    return pnpmInstallEnvironment(toolchain.configs, {
        ...inheritedEnvironment,
        BADGESTYLER_E37_SCAN_MARKER: SCAN_MARKER,
        BADGESTYLER_E37_ASSET_MARKER: ASSET_MARKER,
        BADGESTYLER_E37_ASSET_ROOT: path.join(assetRoot),
        BADGESTYLER_E37_ASSET_NAMES: JSON.stringify(assetNames),
        BADGESTYLER_E37_METAFILE_OUTFILE: DESKTOP_RENDERER,
        BADGESTYLER_E37_METAFILE_PATH: metafilePath
    });
}

export function runDesktopBuild(equicordDirectory, environment, spawn = spawnSync, resolveInvocation = resolvePackageManagerInvocation) {
    const invocation = resolveInvocation("pnpm", ["build", "--standalone"], { cwd: equicordDirectory, environment });
    const result = spawn(invocation.command, invocation.args, {
        cwd: equicordDirectory,
        env: environment,
        encoding: "utf8",
        shell: false,
        windowsHide: true,
        maxBuffer: 128 * 1024 * 1024
    });
    return {
        command: BUILD_COMMAND,
        exitStatus: result.status,
        launchError: result.error?.message ?? null,
        stdout: result.stdout ?? "",
        stderr: result.stderr ?? ""
    };
}

export function assertBuildSucceeded(build) {
    if (build.exitStatus !== 0 || build.launchError) fail(`Equicord build failed (${build.exitStatus ?? "not started"}): ${build.launchError ?? build.stderr.slice(-4000)}`);
}

function shaRecord(text) {
    const bytes = Buffer.from(text, "utf8");
    return { byteLength: bytes.length, sha256: hashBytes(bytes) };
}

async function validateBuildOutputs(context, staged, build, metafilePath) {
    assertBuildSucceeded(build);
    const markers = parseTaggedBuildOutput(build.stdout, build.stderr);
    const scanner = validateScannerEvidence(markers.scanner);
    const metafileBytes = await readRegularFileBytes(metafilePath);
    let metafile;
    try {
        metafile = JSON.parse(metafileBytes.toString("utf8"));
    } catch (error) {
        throw new Error(`Desktop renderer metafile is invalid JSON: ${error.message}`, { cause: error });
    }
    const { outputPath, output } = resolveRendererOutput(metafile);
    const resolvedAssetPaths = validateAssetManifestRecords(markers.assets, staged.assetHashes, staged.assetDirectory);
    for (const resolvedPath of resolvedAssetPaths) await assertNoReparsePath(context.workspacePath, resolvedPath);
    const pluginInputPaths = ["src/userplugins/badgeStyler/index.ts", "src/userplugins/badgeStyler/settings.ts", "src/userplugins/badgeStyler/assets.ts"];
    const pluginFileInputs = pluginInputPaths.map(inputPath => ({ path: inputPath, bytesInOutput: output.inputs?.[inputPath]?.bytesInOutput ?? 0 }));
    const rendererPath = path.join(staged.equicordDirectory, outputPath);
    await assertPathChain(staged.equicordDirectory, rendererPath, staged.equicordFilesystemIdentity);
    const rendererBytes = await readRegularFileBytes(rendererPath);
    const rendererEvidence = validateRendererEvidence({ metafile, pluginFileInputs, assetRecords: markers.assets, rendererBytes });
    const rendererSha256 = hashBytes(rendererBytes);

    const asarPath = path.join(staged.equicordDirectory, "dist", "desktop.asar");
    await assertPathChain(staged.equicordDirectory, asarPath, staged.equicordFilesystemIdentity);
    const asarBytes = await readRegularFileBytes(asarPath);
    const requireFromEquicord = createRequire(path.join(staged.equicordDirectory, "package.json"));
    const asar = requireFromEquicord("@electron/asar");
    if (typeof asar.extractFile !== "function") fail("Installed @electron/asar does not expose extractFile");
    const packagedRenderer = await asar.extractFile(asarPath, "renderer.js");
    if (!Buffer.isBuffer(packagedRenderer) || !packagedRenderer.equals(rendererBytes)) fail("Desktop ASAR renderer.js is missing or differs from dist/desktop/renderer.js");

    const buildEvidence = {
        command: BUILD_COMMAND,
        exitStatus: build.exitStatus,
        stdout: shaRecord(build.stdout),
        stderr: shaRecord(build.stderr)
    };
    return {
        build: buildEvidence,
        scanner,
        assets: { count: rendererEvidence.assetRecords.length, records: rendererEvidence.assetRecords },
        renderer: {
            entryPoint: output.entryPoint,
            output: outputPath,
            byteLength: rendererBytes.length,
            sha256: rendererSha256,
            inputContributions: rendererEvidence.outputInputs,
            assetInputs: rendererEvidence.assetRecords.map(record => ({ filename: record.filename, input: record.metafileInput, bytesInOutput: record.bytesInOutput })),
            metafile
        },
        desktopAsar: {
            path: "dist/desktop.asar",
            byteLength: asarBytes.length,
            sha256: hashBytes(asarBytes),
            rendererEntry: "renderer.js",
            rendererByteLength: packagedRenderer.length,
            rendererSha256: hashBytes(packagedRenderer),
            rendererMatchesBuild: true
        }
    };
}

function validationContext(workspaceIdentity, staged, toolchain, validationId) {
    return {
        schemaVersion: 1,
        runId: workspaceIdentity.runId,
        validationId,
        workspaceIdentity: {
            path: workspaceIdentity.workspacePath,
            owner: WORKSPACE_OWNER,
            filesystem: workspaceIdentity.filesystemIdentity
        },
        sourceRevisions: { badgeStyler: staged.badgeSha, equicord: staged.equicordSha },
        originalSourceHashes: { ...EXPECTED_SOURCE_HASHES },
        restorationHashes: {},
        toolchain,
        scanner: null,
        assets: null,
        renderer: null,
        desktopAsar: null,
        build: { command: BUILD_COMMAND, exitStatus: null },
        validation: { passed: false, failures: [] }
    };
}

export async function validateEquicordBuild({ workspacePath, protectedEquicordCheckout, spawn = spawnSync } = {}) {
    const identity = await verifyWorkspaceIdentity(workspacePath, protectedEquicordCheckout);
    let staged;
    let toolchain;
    const validationId = randomUUID();
    const evidencePath = path.join(identity.workspacePath, `build-validation-${identity.runId}-${validationId}.json`);
    const metafilePath = path.join(identity.workspacePath, `.build-validation-metafile-${identity.runId}-${validationId}.json`);
    let evidence = validationContext(identity, {
        badgeSha: identity.manifest.sourceRevisions.badgeStyler,
        equicordSha: identity.manifest.sourceRevisions.equicord
    }, identity.manifest.toolchain, validationId);
    let instrumentationState;
    let buildResult;
    let failure = null;
    let restoration = { restored: [], backupDirectory: null };

    try {
        staged = await verifyStagedInputs(identity);
        toolchain = await verifyToolchain(identity.workspacePath, staged.equicordDirectory, identity.manifest);
        evidence = validationContext(identity, staged, toolchain, validationId);
        const environment = buildEnvironment(toolchain, staged.assetDirectory, staged.assetNames, metafilePath);

        instrumentationState = await prepareInstrumentation({
            ...identity,
            equicordFilesystemIdentity: staged.equicordFilesystemIdentity
        }, staged.equicordDirectory, identity.runId);
        const instrumentedRun = await runWithInstrumentation(instrumentationState, async () => {
            buildResult = runDesktopBuild(staged.equicordDirectory, environment, spawn);
            evidence.build = {
                command: BUILD_COMMAND,
                exitStatus: buildResult.exitStatus,
                launchError: buildResult.launchError,
                stdout: shaRecord(buildResult.stdout),
                stderr: shaRecord(buildResult.stderr)
            };
            return validateBuildOutputs(identity, staged, buildResult, metafilePath);
        });
        restoration = instrumentedRun.restoration;
        instrumentationState = null;
        evidence.restorationHashes = Object.fromEntries(restoration.restored.map(item => [item.path, item.sha256]));
        if (instrumentedRun.error) throw instrumentedRun.error;
        Object.assign(evidence, instrumentedRun.result);
    } catch (error) {
        failure = error;
        if (error.instrumentationState) instrumentationState ??= error.instrumentationState;
        if (evidence) evidence.validation.failures.push(error.message);
    } finally {
        if (instrumentationState) {
            restoration = await restoreInstrumentation(instrumentationState);
            if (evidence) evidence.restorationHashes = Object.fromEntries(restoration.restored.map(item => [item.path, item.sha256]));
            if (restoration.failures?.length) {
                const restoreError = new Error(`Instrumentation restoration failed: ${restoration.failures.join("; ")}`);
                if (failure) failure = new AggregateError([failure, restoreError], `${failure.message}; ${restoreError.message}`);
                else failure = restoreError;
                evidence?.validation.failures.push(restoreError.message);
            }
        }
        if (metafilePath) {
            try {
                await assertWorkspaceIdentity(identity);
                const stats = await lstat(metafilePath);
                if (stats.isFile() && !isReparsePoint(stats) && isPathWithin(identity.workspacePath, metafilePath)) await unlink(metafilePath);
            } catch (error) {
                if (error.code !== "ENOENT") {
                    failure ??= error;
                    evidence?.validation.failures.push(`Could not remove temporary metafile: ${error.message}`);
                }
            }
        }
        if (evidence) {
            if (restoration.failures?.length) evidence.validation.failures.push("Backups retained because restoration was not verified");
            evidence.validation.passed = !failure && evidence.validation.failures.length === 0 && restoration.restored.length === 2;
            if (evidencePath) {
                try {
                    await assertWorkspaceIdentity(identity);
                    await writeExclusiveJson(evidencePath, evidence);
                } catch (writeError) {
                    if (failure) failure = new AggregateError([failure, writeError], `${failure.message}; evidence write failed: ${writeError.message}`);
                    else failure = writeError;
                }
            }
        }
    }

    if (failure) throw new Error(`Equicord build validation failed${evidencePath ? `; evidence: ${evidencePath}` : ""}: ${failure.message}`, { cause: failure });
    if (!evidence?.validation.passed) throw new Error(`Equicord build validation did not pass${evidencePath ? `; evidence: ${evidencePath}` : ""}`);
    return { validationId, evidencePath, evidence };
}

function parseArguments(argv) {
    const values = new Map();
    for (let index = 0; index < argv.length; index++) {
        const name = argv[index];
        if (!["--workspace", "--protected-equicord-checkout"].includes(name) || index + 1 >= argv.length || argv[index + 1].startsWith("--") || values.has(name)) {
            fail(`Invalid validation argument: ${name}`);
        }
        values.set(name, argv[++index]);
    }
    for (const required of ["--workspace", "--protected-equicord-checkout"]) if (!values.has(required)) fail(`Missing required argument ${required}`);
    return { workspacePath: values.get("--workspace"), protectedEquicordCheckout: values.get("--protected-equicord-checkout") };
}

async function runCli() {
    const result = await validateEquicordBuild(parseArguments(process.argv.slice(2)));
    process.stdout.write(`${JSON.stringify({ validation: "passed", validationId: result.validationId, evidencePath: result.evidencePath })}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    runCli().catch(error => {
        process.stderr.write(`${error.stack ?? error.message}\n`);
        process.exitCode = 1;
    });
}
