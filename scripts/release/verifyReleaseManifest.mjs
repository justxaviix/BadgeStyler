import { constants as fsConstants } from "node:fs";
import { lstat, open, readdir, realpath } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { TextDecoder } from "node:util";

const FILE_LIMIT = 512 * 1024 * 1024;
const EVIDENCE_LIMIT = 64 * 1024 * 1024;
const READ_CHUNK = 64 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA256 = /^[a-f0-9]{64}$/;
const SHA1 = /^[a-f0-9]{40}$/i;
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const SOURCE_OWNER = "BadgeStyler E3.3";
const EQUILOTL = "EquilotlCli.exe";
const DESKTOP_ASAR = "desktop.asar";
const PAYLOAD_FILE_LIMITS = Object.freeze({ [EQUILOTL]: 32 * 1024 * 1024, [DESKTOP_ASAR]: 128 * 1024 * 1024 });
const ADAPTER_FILES = ["index.ts", "settings.ts", "assets.ts"];
const PACKAGE_SOURCE_FILES = ["src/core/badgeRegistry.ts", "src/resources/artworkFiles.ts"];
const PACKAGE_MEMBERS = ["LICENSE", "README.md", "package.json", ...PACKAGE_SOURCE_FILES];
const RESTORED_SOURCE_FILES = ["scripts/build/build.mjs", "scripts/build/common.mjs"];

function fail(message) { throw new Error(message); }
function record(value) { return value !== null && typeof value === "object" && !Array.isArray(value); }
function digest(bytes) { return createHash("sha256").update(bytes).digest("hex"); }
function exact(value, keys, label) {
    if (!record(value)) fail(`${label} must be an object`);
    const actual = Object.keys(value).sort();
    const expected = [...keys].sort();
    if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) fail(`${label} must contain exactly: ${keys.join(", ")}`);
}
function sha(value, label) { if (typeof value !== "string" || !SHA256.test(value)) fail(`${label} must be a lowercase SHA-256 digest`); }
function revision(value, label) { if (typeof value !== "string" || !SHA1.test(value)) fail(`${label} must be a full Git commit SHA`); }
function semver(value, label) { if (typeof value !== "string" || !SEMVER.test(value)) fail(`${label} must be a valid semantic version`); }
function positiveSize(value, label) { if (!Number.isSafeInteger(value) || value <= 0) fail(`${label} must be a positive safe integer`); }
function nonempty(value, label) { if (typeof value !== "string" || !value.trim()) fail(`${label} must be a non-empty string`); }

function parseJson(text, label) {
    const source = text.replace(/^\uFEFF/, "");
    let offset = 0;
    const bad = message => fail(`${label} is invalid JSON at character ${offset}: ${message}`);
    const ws = () => { while ([" ", "\t", "\r", "\n"].includes(source[offset])) offset++; };
    function string() {
        if (source[offset] !== '"') bad("expected a string");
        const start = offset++;
        while (offset < source.length) {
            const c = source[offset++];
            if (c === '"') {
                try { return JSON.parse(source.slice(start, offset)); }
                catch (error) { bad(error.message); }
            }
            if (c === "\\") { if (offset >= source.length) bad("unterminated escape"); offset++; }
            else if (c.charCodeAt(0) < 32) bad("unescaped control character");
        }
        bad("unterminated string");
    }
    function value(depth) {
        if (depth > 64) bad("maximum nesting depth exceeded");
        ws();
        if (source[offset] === '"') { string(); return; }
        if (source[offset] === "{") {
            offset++; ws(); const keys = new Set();
            if (source[offset] === "}") { offset++; return; }
            while (true) {
                ws(); const key = string();
                if (keys.has(key)) fail(`${label} contains duplicate object key: ${JSON.stringify(key)}`);
                keys.add(key); ws();
                if (source[offset++] !== ":") bad("expected ':'");
                value(depth + 1); ws();
                const next = source[offset++];
                if (next === "}") return;
                if (next !== ",") bad("expected ',' or '}'");
            }
        }
        if (source[offset] === "[") {
            offset++; ws(); if (source[offset] === "]") { offset++; return; }
            while (true) {
                value(depth + 1); ws(); const next = source[offset++];
                if (next === "]") return;
                if (next !== ",") bad("expected ',' or ']'");
            }
        }
        for (const literal of ["true", "false", "null"]) {
            if (source.startsWith(literal, offset)) { offset += literal.length; return; }
        }
        const number = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
        number.lastIndex = offset;
        if (number.exec(source)) { offset = number.lastIndex; return; }
        bad("expected a JSON value");
    }
    ws(); value(0); ws();
    if (offset !== source.length) bad("unexpected trailing content");
    try { return JSON.parse(source); }
    catch (error) { fail(`${label} is invalid JSON: ${error.message}`); }
}

function parseEvidence(bytes, label, expectedDigest) {
    if (!Buffer.isBuffer(bytes)) fail(`${label} evidence must be supplied as raw Buffer bytes`);
    if (bytes.length > EVIDENCE_LIMIT) fail(`${label} evidence exceeds the configured size limit`);
    sha(expectedDigest, `${label} expected evidence SHA-256`);
    if (digest(bytes) !== expectedDigest) fail(`${label} evidence digest differs from the independent expected identity`);
    let text;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
    catch (error) { fail(`${label} evidence is not valid UTF-8: ${error.message}`); }
    return parseJson(text, `${label} evidence`);
}

function validateCompatibility(value) {
    exact(value, ["supportedConfigurations", "testedConfigurations"], "windowsCompatibility");
    if (!Array.isArray(value.supportedConfigurations) || value.supportedConfigurations.length === 0) fail("At least one externally approved Windows support configuration is required");
    if (!Array.isArray(value.testedConfigurations)) fail("testedConfigurations must be an array");
    const seenSupport = new Set();
    for (const [index, item] of value.supportedConfigurations.entries()) {
        exact(item, ["family", "edition", "release", "buildRange"], `supportedConfigurations[${index}]`);
        if (!["Windows 10", "Windows 11"].includes(item.family)) fail("Unsupported Windows family in compatibility policy");
        nonempty(item.edition, "Windows edition"); nonempty(item.release, "Windows release");
        exact(item.buildRange, ["minimum", "maximum"], "Windows buildRange");
        for (const bound of [item.buildRange.minimum, item.buildRange.maximum]) {
            exact(bound, ["build", "updateRevision"], "Windows build bound");
            if (!Number.isSafeInteger(bound.build) || bound.build < 0 || !Number.isSafeInteger(bound.updateRevision) || bound.updateRevision < 0) fail("Windows build bounds must be non-negative safe integers");
        }
        const min = item.buildRange.minimum; const max = item.buildRange.maximum;
        if (min.build > max.build || (min.build === max.build && min.updateRevision > max.updateRevision)) fail("Windows build range minimum exceeds maximum");
        const key = `${item.family}\0${item.edition.toLowerCase()}\0${item.release.toLowerCase()}`;
        if (seenSupport.has(key)) fail("Duplicate supported Windows configuration");
        seenSupport.add(key);
    }
    let m1HandoffCount = 0;
    for (const [index, item] of value.testedConfigurations.entries()) {
        exact(item, ["environment", "method", "scope", "result", "evidenceId"], `testedConfigurations[${index}]`);
        exact(item.environment, ["family", "edition", "release", "build"], "tested environment");
        if (!["Windows 10", "Windows 11"].includes(item.environment.family)) fail("Unsupported tested Windows family");
        nonempty(item.environment.edition, "Tested Windows edition"); nonempty(item.environment.release, "Tested Windows release");
        exact(item.environment.build, ["build", "updateRevision"], "tested Windows build");
        if (!Number.isSafeInteger(item.environment.build.build) || item.environment.build.build < 0 || !Number.isSafeInteger(item.environment.build.updateRevision) || item.environment.build.updateRevision < 0) fail("Tested Windows build values must be non-negative safe integers");
        if (!["automated", "user-observed"].includes(item.method)) fail("Invalid tested configuration method");
        if (!["component-handoff", "completed-installer"].includes(item.scope)) fail("Invalid tested configuration scope");
        if (item.result !== "passed") fail("Only passed tested configurations may be recorded");
        nonempty(item.evidenceId, "Test evidence ID");
        const environment = item.environment;
        if (environment.family === "Windows 10" && environment.edition === "IoT Enterprise LTSC" && environment.release === "2021" && environment.build.build === 19044 && environment.build.updateRevision === 7725) {
            m1HandoffCount++;
            if (item.method !== "user-observed" || item.scope !== "component-handoff") fail("The M1 Windows 10 IoT LTSC observation must remain user-observed component-handoff evidence");
        }
    }
    if (m1HandoffCount !== 1) fail("Windows compatibility policy must retain the single M1 Windows 10 IoT LTSC handoff observation");
    return value;
}

function validateAllowlist(artifactAllowlist) {
    if (!Array.isArray(artifactAllowlist) || artifactAllowlist.length !== 1) fail("The external Windows x64 artifact allowlist must contain exactly one installer");
    const [item] = artifactAllowlist;
    exact(item, ["filename", "type", "maximumByteLength"], "artifact allowlist entry");
    if (typeof item.filename !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]*\.exe$/.test(item.filename)) fail("Allowlisted installer filename must be a canonical single-segment .exe name");
    if (item.type !== "windows-installer-executable") fail("Unsupported allowlisted artifact type");
    if (!Number.isSafeInteger(item.maximumByteLength) || item.maximumByteLength <= 0 || item.maximumByteLength > FILE_LIMIT) fail("Allowlisted maximumByteLength must be a positive safe integer within the verifier limit");
    return item;
}

function checkReparse(stats) { return stats.isSymbolicLink() || Boolean(stats.attributes & 0x400); }
function identity(stats) { return { dev: String(stats.dev), ino: String(stats.ino), birthtimeMs: stats.birthtimeMs }; }
function snapshot(stats) { return { ...identity(stats), mode: stats.mode, size: stats.size, nlink: stats.nlink, mtimeMs: stats.mtimeMs, ctimeMs: stats.ctimeMs }; }
function sameSnapshot(a, b) { return a.dev === b.dev && a.ino === b.ino && a.birthtimeMs === b.birthtimeMs && a.mode === b.mode && a.size === b.size && a.nlink === b.nlink && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs; }
function samePath(a, b) { const x = path.resolve(a); const y = path.resolve(b); return process.platform === "win32" ? x.toLowerCase() === y.toLowerCase() : x === y; }

async function loadArtifact(artifactRoot, filename, maximumByteLength) {
    if (typeof artifactRoot !== "string" || !path.isAbsolute(artifactRoot)) fail("artifactRoot must be an absolute path");
    const rootPath = path.resolve(artifactRoot);
    const rootBefore = await lstat(rootPath);
    if (!rootBefore.isDirectory() || checkReparse(rootBefore) || !samePath(rootPath, await realpath(rootPath))) fail("artifactRoot must be a canonical real directory");
    const rootIdentity = identity(rootBefore);
    const entries = await readdir(rootPath);
    const folded = new Set();
    for (const entry of entries) {
        const key = entry.normalize("NFC").toLowerCase();
        if (folded.has(key)) fail(`Artifact root contains a case-insensitive filename collision: ${entry}`);
        folded.add(key);
    }
    if (entries.length !== 1 || entries[0] !== filename) fail("Artifact root must contain exactly the externally allowlisted installer");
    const filePath = path.join(rootPath, filename);
    if (!samePath(path.dirname(filePath), rootPath)) fail("Artifact path escapes artifactRoot");
    const before = await lstat(filePath);
    if (!before.isFile() || checkReparse(before) || before.nlink !== 1) fail("Installer artifact must be a regular single-link file");
    if (before.size > maximumByteLength) fail("Installer exceeds the externally approved size limit");
    if (!samePath(filePath, await realpath(filePath))) fail("Installer artifact resolves through a link or reparse point");
    const beforeSnapshot = snapshot(before);
    const handle = await open(filePath, fsConstants.O_RDONLY | (typeof fsConstants.O_NOFOLLOW === "number" ? fsConstants.O_NOFOLLOW : 0));
    const chunks = [];
    let total = 0;
    try {
        const opened = await handle.stat();
        if (!opened.isFile() || !sameSnapshot(beforeSnapshot, snapshot(opened))) fail("Installer changed while being opened");
        while (true) {
            const buffer = Buffer.allocUnsafe(Math.min(READ_CHUNK, maximumByteLength - total + 1));
            const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
            if (bytesRead === 0) break;
            if (total + bytesRead > maximumByteLength) fail("Installer grew beyond the externally approved size limit while being read");
            chunks.push(buffer.subarray(0, bytesRead)); total += bytesRead;
        }
        const openedAfter = await handle.stat();
        if (!sameSnapshot(beforeSnapshot, snapshot(openedAfter))) fail("Installer changed while being read");
    } finally { await handle.close(); }
    const bytes = Buffer.concat(chunks, total);
    const after = await lstat(filePath);
    const rootAfter = await lstat(rootPath);
    if (!after.isFile() || checkReparse(after) || !sameSnapshot(beforeSnapshot, snapshot(after)) || bytes.length !== after.size || !samePath(filePath, await realpath(filePath))) fail("Installer changed after being read");
    if (!rootAfter.isDirectory() || checkReparse(rootAfter) || identity(rootAfter).dev !== rootIdentity.dev || identity(rootAfter).ino !== rootIdentity.ino || !samePath(rootPath, await realpath(rootPath))) fail("artifactRoot identity changed during verification");
    const sha256 = digest(bytes);
    const readOnlyArtifact = Object.freeze({
        path: filename,
        byteLength: bytes.length,
        sha256,
        readAt(offset, length) {
            if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 0 || offset + length > bytes.length) fail("Embedded-manifest adapter requested bytes outside the measured artifact");
            return Buffer.from(bytes.subarray(offset, offset + length));
        }
    });
    return { bytes, sha256, byteLength: total, path: filename, filePath, beforeSnapshot, rootPath, rootIdentity, readOnlyArtifact };
}

// These path-based checks detect identity changes before, during and after reads. Node does not
// provide race-free handle-relative traversal for this Windows path, so a narrow check/use race remains.
async function assertArtifactUnchanged(artifact) {
    const root = await lstat(artifact.rootPath); const file = await lstat(artifact.filePath);
    if (!root.isDirectory() || checkReparse(root) || identity(root).dev !== artifact.rootIdentity.dev || identity(root).ino !== artifact.rootIdentity.ino || identity(root).birthtimeMs !== artifact.rootIdentity.birthtimeMs || !samePath(artifact.rootPath, await realpath(artifact.rootPath))) fail("artifactRoot changed during extraction");
    if (!file.isFile() || checkReparse(file) || !sameSnapshot(artifact.beforeSnapshot, snapshot(file)) || !samePath(artifact.filePath, await realpath(artifact.filePath))) fail("Installer changed during embedded-manifest extraction");
    const entries = await readdir(artifact.rootPath);
    if (entries.length !== 1 || entries[0] !== artifact.path) fail("artifactRoot contents changed during embedded-manifest extraction");
    const rootAfter = await lstat(artifact.rootPath); const fileAfter = await lstat(artifact.filePath);
    if (!rootAfter.isDirectory() || checkReparse(rootAfter) || identity(rootAfter).dev !== artifact.rootIdentity.dev || identity(rootAfter).ino !== artifact.rootIdentity.ino || identity(rootAfter).birthtimeMs !== artifact.rootIdentity.birthtimeMs || !samePath(artifact.rootPath, await realpath(artifact.rootPath))) fail("artifactRoot changed after extraction inventory check");
    if (!fileAfter.isFile() || checkReparse(fileAfter) || !sameSnapshot(artifact.beforeSnapshot, snapshot(fileAfter)) || !samePath(artifact.filePath, await realpath(artifact.filePath))) fail("Installer changed after extraction inventory check");
}

function validatePayloadManifest(bytes, expectedSources, evidence, releaseIdentity, buildEvidence) {
    if (!Buffer.isBuffer(bytes)) fail("Embedded-manifest adapter must return exact Buffer bytes");
    if (bytes.length > 64 * 1024) fail("Embedded payload manifest exceeds 64 KiB");
    let text;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
    catch (error) { fail(`Embedded payload manifest is not valid UTF-8: ${error.message}`); }
    const payload = parseJson(text, "Embedded payload manifest");
    exact(payload, ["schemaVersion", "product", "releaseVersion", "targetPlatform", "sourceRevisions", "equilotl", "payloadFiles", "build", "evidence"], "Embedded payload manifest");
    if (payload.schemaVersion !== 2 || payload.product !== "badge-styler" || payload.targetPlatform !== "windows-x64") fail("Embedded payload manifest identity or schema is unsupported");
    semver(payload.releaseVersion, "Embedded payload releaseVersion");
    if (payload.releaseVersion !== releaseIdentity.releaseVersion) fail("Embedded and final release versions differ");
    exact(payload.sourceRevisions, ["badgeStyler", "equicord"], "Embedded sourceRevisions");
    revision(payload.sourceRevisions.badgeStyler, "Embedded BadgeStyler source revision");
    revision(payload.sourceRevisions.equicord, "Embedded Equicord source revision");
    if (payload.sourceRevisions.badgeStyler !== expectedSources.badgeStyler || payload.sourceRevisions.equicord !== expectedSources.equicord) fail("Embedded payload source revisions differ from validated evidence");
    exact(payload.equilotl, ["version", "payloadFile"], "Embedded Equilotl declaration");
    if (payload.equilotl.version !== "2.3.1" || payload.equilotl.payloadFile !== EQUILOTL) fail("Embedded Equilotl declaration is unsupported");
    if (!Array.isArray(payload.payloadFiles) || payload.payloadFiles.length !== 2) fail("Embedded payload manifest must inventory exactly two files");
    const expectedFiles = new Set([EQUILOTL, DESKTOP_ASAR]);
    const payloadRecords = new Map();
    const foldedPaths = new Set();
    for (const [index, item] of payload.payloadFiles.entries()) {
        exact(item, ["path", "type", "byteLength", "sha256"], `Embedded payload file record ${index}`);
        if (typeof item.path !== "string" || item.path.includes("/") || item.path.includes("\\") || path.isAbsolute(item.path) || /^[A-Za-z]:/.test(item.path) || !expectedFiles.has(item.path)) fail(`Embedded payload file path is unexpected: ${item.path}`);
        const folded = item.path.normalize("NFC").toLowerCase();
        if (foldedPaths.has(folded) || payloadRecords.has(item.path)) fail(`Embedded payload inventory contains a duplicate or colliding path: ${item.path}`);
        foldedPaths.add(folded);
        if (item.type !== "regular-file") fail(`Embedded payload file type must be regular-file: ${item.path}`);
        positiveSize(item.byteLength, `Embedded ${item.path} byteLength`);
        if (item.byteLength > PAYLOAD_FILE_LIMITS[item.path]) fail(`Embedded ${item.path} byteLength exceeds the M3.2 verifier limit`);
        sha(item.sha256, `Embedded ${item.path} SHA-256`);
        payloadRecords.set(item.path, item);
    }
    if (payloadRecords.size !== expectedFiles.size || [...expectedFiles].some(filename => !payloadRecords.has(filename)) || !payloadRecords.has(payload.equilotl.payloadFile)) fail("Embedded payload inventory does not contain the exact required files");
    const desktopRecord = payloadRecords.get(DESKTOP_ASAR);
    if (desktopRecord.byteLength !== buildEvidence.desktopAsar.byteLength || desktopRecord.sha256 !== buildEvidence.desktopAsar.sha256) fail("Embedded desktop.asar measurements differ from build-validation evidence");
    exact(payload.build, ["command", "exitStatus", "toolchain", "artworkCount", "renderer"], "Embedded build metadata");
    if (!Array.isArray(payload.build.command) || payload.build.command.length !== 3 || payload.build.command[0] !== "pnpm" || payload.build.command[1] !== "build" || payload.build.command[2] !== "--standalone") fail("Embedded build command must be pnpm build --standalone");
    if (payload.build.exitStatus !== 0) fail("Embedded build exitStatus must be zero");
    exact(payload.build.toolchain, ["node", "npm", "pnpm"], "Embedded build toolchain");
    semver(payload.build.toolchain.node, "Embedded Node version");
    semver(payload.build.toolchain.npm, "Embedded npm version");
    if (payload.build.toolchain.pnpm !== "12.18.0") fail("Embedded pnpm version must be 12.18.0");
    if (payload.build.artworkCount !== 80) fail("Embedded build artworkCount must be 80");
    if (payload.build.command.some((argument, index) => argument !== buildEvidence.build.command[index]) ||
        payload.build.exitStatus !== buildEvidence.build.exitStatus ||
        ["node", "npm", "pnpm"].some(key => payload.build.toolchain[key] !== buildEvidence.toolchain[key]) ||
        payload.build.artworkCount !== buildEvidence.assets.count) fail("Embedded build metadata differs from build-validation evidence");
    exact(payload.build.renderer, ["path", "byteLength", "sha256"], "Embedded desktop renderer metadata");
    if (payload.build.renderer.path !== "dist/desktop/renderer.js") fail("Embedded renderer path is unsupported");
    positiveSize(payload.build.renderer.byteLength, "Embedded renderer byteLength");
    sha(payload.build.renderer.sha256, "Embedded renderer SHA-256");
    if (payload.build.renderer.path !== buildEvidence.renderer.output || payload.build.renderer.byteLength !== buildEvidence.renderer.byteLength || payload.build.renderer.sha256 !== buildEvidence.renderer.sha256) fail("Embedded renderer measurements differ from build-validation evidence");
    exact(payload.evidence, ["staging", "buildValidation"], "Embedded evidence");
    exact(payload.evidence.staging, ["runId", "manifestSha256"], "Embedded staging evidence");
    exact(payload.evidence.buildValidation, ["runId", "validationId", "evidenceSha256"], "Embedded build-validation evidence");
    if (!UUID.test(payload.evidence.staging.runId) || !UUID.test(payload.evidence.buildValidation.runId) || payload.evidence.buildValidation.runId !== payload.evidence.staging.runId || !UUID.test(payload.evidence.buildValidation.validationId)) fail("Embedded payload evidence run or validation ID is invalid");
    sha(payload.evidence.staging.manifestSha256, "Embedded staging evidence SHA-256");
    sha(payload.evidence.buildValidation.evidenceSha256, "Embedded build-validation evidence SHA-256");
    if (payload.evidence.staging.runId !== evidence.staging.runId || payload.evidence.staging.manifestSha256 !== evidence.staging.sha256 ||
        payload.evidence.buildValidation.runId !== evidence.buildValidation.runId || payload.evidence.buildValidation.validationId !== evidence.buildValidation.validationId ||
        payload.evidence.buildValidation.evidenceSha256 !== evidence.buildValidation.sha256) fail("Embedded payload evidence references differ from supplied validated evidence");
    return payload;
}

function validateEvidenceBundle(evidenceBytes, expectedEvidenceIdentities) {
    exact(evidenceBytes, ["staging", "buildValidation", "installerPackaging"], "evidenceBytes");
    exact(expectedEvidenceIdentities, ["staging", "buildValidation", "installerPackaging"], "expectedEvidenceIdentities");
    exact(expectedEvidenceIdentities.staging, ["sha256"], "expected staging identity");
    exact(expectedEvidenceIdentities.buildValidation, ["sha256", "validationId"], "expected build-validation identity");
    exact(expectedEvidenceIdentities.installerPackaging, ["sha256"], "expected installer-packaging identity");
    if (!UUID.test(expectedEvidenceIdentities.buildValidation.validationId)) fail("Expected build-validation ID must be a UUID v4");
    const stage = parseEvidence(evidenceBytes.staging, "Staging", expectedEvidenceIdentities.staging.sha256);
    const build = parseEvidence(evidenceBytes.buildValidation, "Build-validation", expectedEvidenceIdentities.buildValidation.sha256);
    const packaging = parseEvidence(evidenceBytes.installerPackaging, "Installer-packaging", expectedEvidenceIdentities.installerPackaging.sha256);
    const stageKeys = ["schemaVersion", "runId", "workspaceIdentity", "sourceRevisions", "package", "toolchain", "adapter", "assets", "userplugins", "dependency"];
    exact(stage, stageKeys, "Staging evidence");
    if (stage.schemaVersion !== 1 || !UUID.test(stage.runId)) fail("Staging evidence schema or run ID is unsupported");
    exact(stage.workspaceIdentity, ["path", "owner"], "Staging workspaceIdentity");
    if (typeof stage.workspaceIdentity.path !== "string" || !path.isAbsolute(stage.workspaceIdentity.path) || stage.workspaceIdentity.owner !== SOURCE_OWNER) fail("Staging workspace identity is invalid");
    exact(stage.sourceRevisions, ["badgeStyler", "equicord"], "Staging sourceRevisions");
    revision(stage.sourceRevisions.badgeStyler, "Staging BadgeStyler revision"); revision(stage.sourceRevisions.equicord, "Staging Equicord revision");
    exact(stage.package, ["name", "version", "private", "archive", "archiveSha256", "sourceFiles", "members"], "Staging package evidence");
    if (stage.package.name !== "badge-styler" || stage.package.version !== "1.0.0" || stage.package.private !== true || stage.package.archive !== "badge-styler-1.0.0.tgz") fail("Staging package identity is invalid");
    sha(stage.package.archiveSha256, "Staging package archive SHA-256");
    exact(stage.package.sourceFiles, PACKAGE_SOURCE_FILES, "Staging package sourceFiles");
    for (const filename of PACKAGE_SOURCE_FILES) {
        exact(stage.package.sourceFiles[filename], ["sourceSha256", "archiveSha256"], `Staging package source ${filename}`);
        sha(stage.package.sourceFiles[filename].sourceSha256, `Staging package source ${filename} SHA-256`);
        sha(stage.package.sourceFiles[filename].archiveSha256, `Staging package archive ${filename} SHA-256`);
        if (stage.package.sourceFiles[filename].sourceSha256 !== stage.package.sourceFiles[filename].archiveSha256) fail(`Staging package source differs from archive: ${filename}`);
    }
    if (!Array.isArray(stage.package.members) || stableJson([...stage.package.members].sort()) !== stableJson([...PACKAGE_MEMBERS].sort())) fail("Staging package member inventory is incomplete or unexpected");
    exact(stage.toolchain, ["node", "npm", "pnpm"], "Staging toolchain");
    semver(stage.toolchain.node, "Staging Node version"); semver(stage.toolchain.npm, "Staging npm version");
    if (stage.toolchain.pnpm !== "12.18.0") fail("Staging pnpm version is unsupported");
    exact(stage.adapter, ["sourceAndStagedHashes"], "Staging adapter evidence");
    if (!Array.isArray(stage.adapter.sourceAndStagedHashes) || stage.adapter.sourceAndStagedHashes.length !== ADAPTER_FILES.length) fail("Staging adapter evidence is incomplete");
    const adapterNames = new Set();
    for (const item of stage.adapter.sourceAndStagedHashes) {
        exact(item, ["path", "sha256", "stagedSha256"], "Staging adapter record");
        const name = typeof item.path === "string" ? item.path.split("/").at(-1) : "";
        if (!ADAPTER_FILES.includes(name) || item.path !== `src/adapters/equicord/${name}` || adapterNames.has(name)) fail("Staging adapter path is missing, duplicated or unexpected");
        sha(item.sha256, "Staging adapter source SHA-256"); sha(item.stagedSha256, "Staging adapter staged SHA-256");
        if (item.sha256 !== item.stagedSha256) fail(`Staged adapter differs from source: ${name}`);
        adapterNames.add(name);
    }
    exact(stage.userplugins, ["allowedDirectories", "actualDirectories", "badgeStylerRBExcluded", "validation"], "Staging userplugins");
    if (JSON.stringify(stage.userplugins.allowedDirectories) !== '["badgeStyler"]' || JSON.stringify(stage.userplugins.actualDirectories) !== '["badgeStyler"]' || stage.userplugins.badgeStylerRBExcluded !== true || stage.userplugins.validation !== "passed") fail("Staging plugin allowlist or badgeStylerRB exclusion did not pass");
    if (stage.assets?.count !== 80 || !Array.isArray(stage.assets.manifest) || stage.assets.manifest.length !== 80) fail("Staging evidence does not contain all 80 artwork records");
    if (!Array.isArray(stage.assets.excludedSourceEntries)) fail("Staging excluded-source-entry evidence must be an array");
    const stagedNames = new Set(); const stagedFoldedNames = new Set(); const stagedHashes = new Map();
    for (const asset of stage.assets.manifest) {
        exact(asset, ["path", "sha256", "stagedSha256"], "Staging artwork record");
        const filename = typeof asset.path === "string" ? asset.path.slice("assets/".length) : "";
        const foldedName = filename.normalize("NFC").toLowerCase();
        if (typeof asset.path !== "string" || !/^assets\/[A-Za-z0-9][A-Za-z0-9._-]*$/.test(asset.path) || stagedNames.has(asset.path) || stagedFoldedNames.has(foldedName)) fail("Staging artwork paths are missing, duplicated or collide on Windows");
        stagedNames.add(asset.path); sha(asset.sha256, "Staging artwork SHA-256");
        sha(asset.stagedSha256, "Staging staged-artwork SHA-256");
        if (asset.sha256 !== asset.stagedSha256) fail("Staged artwork digest differs from source evidence");
        stagedFoldedNames.add(foldedName);
        stagedHashes.set(filename, asset.sha256);
    }
    exact(stage.dependency, ["name", "kind", "specifier", "lockfileSha256", "lockfileValidation"], "Staging dependency");
    if (stage.dependency.name !== "badge-styler" || stage.dependency.kind !== "devDependency" || stage.dependency.specifier !== "file:../badge-styler-1.0.0.tgz") fail("Staging dependency identity is invalid");
    sha(stage.dependency.lockfileSha256, "Staging lockfile SHA-256");
    exact(stage.dependency.lockfileValidation, ["validated", "dependency", "specifier", "packageKey"], "Staging lockfile validation");
    if (stage.dependency.lockfileValidation.validated !== true || stage.dependency.lockfileValidation.dependency !== "badge-styler" || stage.dependency.lockfileValidation.specifier !== stage.dependency.specifier || stage.dependency.lockfileValidation.packageKey !== "badge-styler@1.0.0") fail("Staging lockfile validation did not pass for the expected dependency");

    const buildKeys = ["schemaVersion", "runId", "validationId", "workspaceIdentity", "sourceRevisions", "originalSourceHashes", "restorationHashes", "toolchain", "scanner", "assets", "renderer", "desktopAsar", "build", "validation"];
    exact(build, buildKeys, "Build-validation evidence");
    if (build.schemaVersion !== 1 || build.runId !== stage.runId) fail("Build-validation run is not associated with staging");
    if (!UUID.test(build.validationId ?? "")) fail("Build-validation evidence validationId must be a UUID v4");
    if (build.validationId !== expectedEvidenceIdentities.buildValidation.validationId) fail("Build-validation evidence ID differs from the independently expected validation ID");
    exact(build.workspaceIdentity, ["path", "owner", "filesystem"], "Build workspaceIdentity");
    if (build.workspaceIdentity.path !== stage.workspaceIdentity.path || build.workspaceIdentity.owner !== SOURCE_OWNER) fail("Build-validation workspace differs from staging");
    exact(build.workspaceIdentity.filesystem, ["dev", "ino"], "Build workspace filesystem identity");
    nonempty(String(build.workspaceIdentity.filesystem.dev), "Workspace device identity"); nonempty(String(build.workspaceIdentity.filesystem.ino), "Workspace inode identity");
    exact(build.sourceRevisions, ["badgeStyler", "equicord"], "Build sourceRevisions");
    if (build.sourceRevisions.badgeStyler !== stage.sourceRevisions.badgeStyler || build.sourceRevisions.equicord !== stage.sourceRevisions.equicord) fail("Staging and build source revisions differ");
    exact(build.toolchain, ["node", "npm", "pnpm"], "Build toolchain");
    if (["node", "npm", "pnpm"].some(key => build.toolchain[key] !== stage.toolchain[key])) fail("Staging and build toolchains differ");
    exact(build.originalSourceHashes, RESTORED_SOURCE_FILES, "Original instrumented-source hashes");
    exact(build.restorationHashes, RESTORED_SOURCE_FILES, "Restored instrumented-source hashes");
    for (const filename of RESTORED_SOURCE_FILES) {
        sha(build.originalSourceHashes[filename], `Original ${filename} SHA-256`);
        sha(build.restorationHashes[filename], `Restored ${filename} SHA-256`);
        if (build.originalSourceHashes[filename] !== build.restorationHashes[filename]) fail(`Instrumentation source was not restored: ${filename}`);
    }
    exact(build.validation, ["passed", "failures"], "Build validation result");
    if (build.validation.passed !== true || !Array.isArray(build.validation.failures) || build.validation.failures.length !== 0) fail("Build-validation evidence did not pass");
    exact(build.build, ["command", "exitStatus", "launchError", "stdout", "stderr"], "Build result");
    if (JSON.stringify(build.build.command) !== '["pnpm","build","--standalone"]' || build.build.exitStatus !== 0 || build.build.launchError) fail("Standalone Equicord build did not complete successfully");
    for (const stream of ["stdout", "stderr"]) {
        exact(build.build[stream], ["byteLength", "sha256"], `Build ${stream} record`);
        if (!Number.isSafeInteger(build.build[stream].byteLength) || build.build[stream].byteLength < 0) fail(`Build ${stream} byteLength is invalid`);
        sha(build.build[stream].sha256, `Build ${stream} SHA-256`);
    }
    if (!record(build.scanner) || build.scanner.kind !== "discordDesktop" || build.scanner.entries?.length !== 1 || build.scanner.entries[0]?.name !== "badgeStyler" || build.scanner.entries[0]?.type !== "directory" || build.scanner.entries[0]?.targetSuffix !== null || build.scanner.entries[0]?.decision !== "included" || build.scanner.entries[0]?.generatedImport?.specifier !== "./userplugins/badgeStyler" || build.scanner.entries[0]?.generatedMapEntry !== `[${build.scanner.entries[0]?.generatedImport?.variable}.name]:${build.scanner.entries[0]?.generatedImport?.variable}` || build.scanner.entries[0]?.metadata?.folderName !== "src/userplugins/badgeStyler" || build.scanner.entries[0]?.metadata?.userPlugin !== true) fail("Desktop scanner evidence does not include the canonical BadgeStyler plugin");
    if (build.assets?.count !== 80 || !Array.isArray(build.assets.records) || build.assets.records.length !== 80) fail("Build evidence does not validate all 80 artwork assets");
    const builtNames = new Set(); const builtFoldedNames = new Set();
    for (const asset of build.assets.records) {
        const expectedResolvedPath = path.join(stage.workspaceIdentity.path, "equicord", "src", "userplugins", "badgeStyler", "assets", asset.filename ?? "");
        const foldedName = typeof asset.filename === "string" ? asset.filename.normalize("NFC").toLowerCase() : "";
        if (typeof asset.filename !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(asset.filename) || !stagedHashes.has(asset.filename) || builtNames.has(asset.filename) || builtFoldedNames.has(foldedName) || asset.importUri !== `file://./assets/${asset.filename}?base64` || asset.metafileInput !== `file-uri:${asset.importUri}` || typeof asset.resolvedPath !== "string" || !path.isAbsolute(asset.resolvedPath) || !samePath(asset.resolvedPath, expectedResolvedPath) || asset.decodedMatchesSource !== true || asset.sourceSha256 !== asset.decodedSha256 || stagedHashes.get(asset.filename) !== asset.sourceSha256 || !Number.isSafeInteger(asset.sourceByteLength) || asset.sourceByteLength <= 0 || asset.sourceByteLength !== asset.decodedByteLength || !Number.isSafeInteger(asset.emittedBase64Length) || asset.emittedBase64Length <= 0 || !SHA256.test(asset.emittedBase64Sha256 ?? "") || !Number.isSafeInteger(asset.bytesInOutput) || asset.bytesInOutput <= 0 || asset.bundleLiteralPresent !== true) fail("Build artwork evidence is incomplete or mismatched");
        sha(asset.sourceSha256, "Build artwork source SHA-256"); sha(asset.decodedSha256, "Build artwork decoded SHA-256");
        builtNames.add(asset.filename);
        builtFoldedNames.add(foldedName);
    }
    if (builtNames.size !== stagedNames.size) fail("Staging and build artwork inventories differ");
    exact(build.renderer, ["entryPoint", "output", "byteLength", "sha256", "inputContributions", "assetInputs", "metafile"], "Renderer evidence");
    if (build.renderer.output !== "dist/desktop/renderer.js" || build.renderer.entryPoint !== "src/Vencord.ts" || !Number.isSafeInteger(build.renderer.byteLength) || build.renderer.byteLength <= 0) fail("Desktop renderer evidence is incomplete");
    sha(build.renderer.sha256, "Desktop renderer SHA-256");
    exact(build.renderer.inputContributions, ["src/userplugins/badgeStyler/index.ts", "src/userplugins/badgeStyler/settings.ts", "src/userplugins/badgeStyler/assets.ts"], "Desktop renderer plugin contributions");
    for (const [filename, contribution] of Object.entries(build.renderer.inputContributions)) if (!Number.isSafeInteger(contribution) || contribution <= 0) fail(`Desktop renderer did not include ${filename}`);
    if (!Array.isArray(build.renderer.assetInputs) || build.renderer.assetInputs.length !== 80) fail("Desktop renderer asset contribution evidence is incomplete");
    const rendererAssetNames = new Set();
    for (const item of build.renderer.assetInputs) {
        exact(item, ["filename", "input", "bytesInOutput"], "Renderer asset contribution");
        if (!stagedHashes.has(item.filename) || rendererAssetNames.has(item.filename) || item.input !== `file-uri:file://./assets/${item.filename}?base64` || !Number.isSafeInteger(item.bytesInOutput) || item.bytesInOutput <= 0) fail("Renderer asset contribution is missing, duplicated or invalid");
        rendererAssetNames.add(item.filename);
    }
    exact(build.desktopAsar, ["path", "byteLength", "sha256", "rendererEntry", "rendererByteLength", "rendererSha256", "rendererMatchesBuild"], "Desktop ASAR evidence");
    if (build.desktopAsar.path !== "dist/desktop.asar" || build.desktopAsar.rendererEntry !== "renderer.js" || build.desktopAsar.rendererMatchesBuild !== true || build.desktopAsar.rendererByteLength !== build.renderer.byteLength || build.desktopAsar.rendererSha256 !== build.renderer.sha256) fail("Desktop ASAR evidence does not match the validated renderer");
    positiveSize(build.desktopAsar.byteLength, "desktop.asar byteLength"); sha(build.desktopAsar.sha256, "desktop.asar SHA-256");

    const packageKeys = ["schemaVersion", "runId", "status", "exitStatus", "sourceRevisions", "sourceEvidence", "tool", "output", "embeddedPayloadManifestSha256"];
    exact(packaging, packageKeys, "Installer-packaging evidence");
    if (packaging.schemaVersion !== 1 || !UUID.test(packaging.runId) || packaging.status !== "succeeded" || packaging.exitStatus !== 0) fail("Installer-packaging evidence is failed or unsupported");
    exact(packaging.sourceRevisions, ["badgeStyler", "equicord"], "Packaging sourceRevisions");
    if (packaging.sourceRevisions.badgeStyler !== stage.sourceRevisions.badgeStyler || packaging.sourceRevisions.equicord !== stage.sourceRevisions.equicord) fail("Packaging source revisions differ from staging and build evidence");
    exact(packaging.sourceEvidence, ["stagingRunId", "buildValidationId"], "Packaging sourceEvidence");
    if (packaging.sourceEvidence.stagingRunId !== stage.runId || packaging.sourceEvidence.buildValidationId !== expectedEvidenceIdentities.buildValidation.validationId) fail("Packaging evidence does not reference the supplied staging/build-validation evidence");
    exact(packaging.tool, ["name", "version"], "Packaging tool"); nonempty(packaging.tool.name, "Packaging tool name"); semver(packaging.tool.version, "Packaging tool version");
    exact(packaging.output, ["path", "fileName", "byteLength", "sha256"], "Packaging output");
    if (packaging.output.path !== packaging.output.fileName || !/^[A-Za-z0-9][A-Za-z0-9._-]*\.exe$/.test(packaging.output.fileName)) fail("Packaging output path or filename is invalid");
    positiveSize(packaging.output.byteLength, "Packaging output byteLength"); sha(packaging.output.sha256, "Packaging output SHA-256"); sha(packaging.embeddedPayloadManifestSha256, "Packaging embedded-manifest SHA-256");
    return { stage, build, packaging };
}

function validateFinalSchema(manifest, allowlist, policy, identity) {
    exact(manifest, ["schemaVersion", "product", "releaseVersion", "releaseCandidateId", "targetPlatform", "windowsCompatibility", "sourceRevisions", "embeddedPayloadManifest", "artifacts", "provenance"], "Final release manifest");
    if (manifest.schemaVersion !== 1 || manifest.product !== "badge-styler" || manifest.targetPlatform !== "windows-x64") fail("Final release manifest schema or product target is unsupported");
    semver(manifest.releaseVersion, "Final release version");
    if (manifest.releaseVersion !== identity.releaseVersion || manifest.releaseCandidateId !== identity.releaseCandidateId) fail("Final release identity differs from the independent release identity input");
    const compatibility = validateCompatibility(manifest.windowsCompatibility);
    if (stableJson(compatibility) !== stableJson(policy)) fail("Manifest Windows compatibility differs from the independent approved policy");
    exact(manifest.sourceRevisions, ["badgeStyler", "equicord"], "Final sourceRevisions");
    revision(manifest.sourceRevisions.badgeStyler, "Final BadgeStyler revision"); revision(manifest.sourceRevisions.equicord, "Final Equicord revision");
    exact(manifest.embeddedPayloadManifest, ["schemaVersion", "sha256"], "embeddedPayloadManifest");
    if (manifest.embeddedPayloadManifest.schemaVersion !== 2) fail("Final manifest must reference embedded payload schema v2");
    sha(manifest.embeddedPayloadManifest.sha256, "Embedded payload manifest SHA-256");
    if (!Array.isArray(manifest.artifacts) || manifest.artifacts.length !== 1) fail("Final manifest must contain exactly one primary installer artifact");
    exact(manifest.artifacts[0], ["path", "type", "byteLength", "sha256"], "Final artifact record");
    if (manifest.artifacts[0].path !== allowlist.filename || manifest.artifacts[0].type !== allowlist.type) fail("Final artifact name or type is not in the external allowlist");
    positiveSize(manifest.artifacts[0].byteLength, "Final artifact byteLength"); sha(manifest.artifacts[0].sha256, "Final artifact SHA-256");
    exact(manifest.provenance, ["build", "packaging", "evidence"], "Final provenance");
    exact(manifest.provenance.build, ["command", "toolchain"], "Build provenance");
    exact(manifest.provenance.build.toolchain, ["node", "npm", "pnpm"], "Build toolchain provenance");
    if (JSON.stringify(manifest.provenance.build.command) !== '["pnpm","build","--standalone"]') fail("Final build provenance command is unsupported");
    exact(manifest.provenance.packaging, ["runId", "evidenceSha256", "tool"], "Packaging provenance");
    if (!UUID.test(manifest.provenance.packaging.runId)) fail("Packaging run ID is invalid");
    sha(manifest.provenance.packaging.evidenceSha256, "Packaging evidence SHA-256");
    exact(manifest.provenance.packaging.tool, ["name", "version"], "Packaging tool provenance");
    exact(manifest.provenance.evidence, ["staging", "buildValidation"], "Release evidence references");
    exact(manifest.provenance.evidence.staging, ["runId", "sha256"], "Staging evidence reference");
    exact(manifest.provenance.evidence.buildValidation, ["runId", "validationId", "sha256"], "Build-validation evidence reference");
    return manifest;
}

function stableJson(value) {
    if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
    if (record(value)) return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
    return JSON.stringify(value);
}

export async function verifyFinalReleaseManifest({
    artifactRoot, manifestBytes, artifactAllowlist, compatibilityPolicy, releaseIdentity,
    expectedEvidenceIdentities, evidenceBytes, embeddedManifestExtractor
} = {}) {
    if (typeof embeddedManifestExtractor !== "function") fail("An embeddedManifestExtractor adapter is required");
    exact(releaseIdentity, ["releaseVersion", "releaseCandidateId"], "releaseIdentity");
    semver(releaseIdentity.releaseVersion, "Independent release version"); nonempty(releaseIdentity.releaseCandidateId, "Independent release candidate ID");
    const allowlist = validateAllowlist(artifactAllowlist);
    const policy = validateCompatibility(compatibilityPolicy);
    if (!Buffer.isBuffer(manifestBytes) || manifestBytes.length > 1024 * 1024) fail("Final manifest must be supplied as bounded raw Buffer bytes");
    let manifestText;
    try { manifestText = new TextDecoder("utf-8", { fatal: true }).decode(manifestBytes); }
    catch (error) { fail(`Final release manifest is not valid UTF-8: ${error.message}`); }
    const manifest = parseJson(manifestText, "Final release manifest");
    validateFinalSchema(manifest, allowlist, policy, releaseIdentity);
    const evidence = validateEvidenceBundle(evidenceBytes, expectedEvidenceIdentities);
    const stage = evidence.stage; const build = evidence.build; const packaging = evidence.packaging;
    if (manifest.sourceRevisions.badgeStyler !== stage.sourceRevisions.badgeStyler || manifest.sourceRevisions.equicord !== stage.sourceRevisions.equicord) fail("Final source revisions differ from staging evidence");
    if (manifest.provenance.evidence.staging.runId !== stage.runId || manifest.provenance.evidence.staging.sha256 !== expectedEvidenceIdentities.staging.sha256) fail("Final staging evidence reference mismatch");
    if (manifest.provenance.evidence.buildValidation.runId !== build.runId || manifest.provenance.evidence.buildValidation.validationId !== expectedEvidenceIdentities.buildValidation.validationId || manifest.provenance.evidence.buildValidation.sha256 !== expectedEvidenceIdentities.buildValidation.sha256) fail("Final build-validation evidence reference mismatch");
    if (manifest.provenance.packaging.runId !== packaging.runId || manifest.provenance.packaging.evidenceSha256 !== expectedEvidenceIdentities.installerPackaging.sha256 || stableJson(manifest.provenance.packaging.tool) !== stableJson(packaging.tool)) fail("Final packaging evidence reference mismatch");
    if (manifest.provenance.build.command.join("\n") !== build.build.command.join("\n") || stableJson(manifest.provenance.build.toolchain) !== stableJson(build.toolchain)) fail("Final build provenance differs from validated build evidence");
    const artifact = await loadArtifact(artifactRoot, allowlist.filename, allowlist.maximumByteLength);
    const artifactRecord = manifest.artifacts[0];
    if (artifactRecord.byteLength !== artifact.byteLength || artifactRecord.sha256 !== artifact.sha256) fail("Installer artifact measurements differ from final manifest");
    if (packaging.output.path !== allowlist.filename || packaging.output.fileName !== allowlist.filename || packaging.output.byteLength !== artifact.byteLength || packaging.output.sha256 !== artifact.sha256) fail("Packaging evidence does not describe the actual allowlisted installer output");
    let embeddedBytes;
    try { embeddedBytes = await embeddedManifestExtractor(artifact.readOnlyArtifact); }
    catch (error) { fail(`Embedded payload manifest extraction failed: ${error.message}`); }
    if (!Buffer.isBuffer(embeddedBytes)) fail("Embedded-manifest adapter must return a Buffer");
    await assertArtifactUnchanged(artifact);
    if (digest(embeddedBytes) !== manifest.embeddedPayloadManifest.sha256 || digest(embeddedBytes) !== packaging.embeddedPayloadManifestSha256) fail("Embedded payload manifest digest differs from packaging evidence or final manifest");
    const payloadManifest = validatePayloadManifest(embeddedBytes, manifest.sourceRevisions, {
        staging: { runId: stage.runId, sha256: expectedEvidenceIdentities.staging.sha256 },
        buildValidation: { runId: build.runId, validationId: expectedEvidenceIdentities.buildValidation.validationId, sha256: expectedEvidenceIdentities.buildValidation.sha256 }
    }, releaseIdentity, build);
    return {
        manifest,
        installer: { path: artifact.path, byteLength: artifact.byteLength, sha256: artifact.sha256 },
        embeddedPayloadManifest: { schemaVersion: payloadManifest.schemaVersion, sha256: digest(embeddedBytes) },
        evidence: { stagingSha256: expectedEvidenceIdentities.staging.sha256, buildValidationSha256: expectedEvidenceIdentities.buildValidation.sha256, installerPackagingSha256: expectedEvidenceIdentities.installerPackaging.sha256 },
        verification: { structure: "passed", evidence: "validated against independent identities", artifactIntegrity: "passed", authenticated: false, installationReady: false }
    };
}
