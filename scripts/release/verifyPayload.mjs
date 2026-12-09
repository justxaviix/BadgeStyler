import { constants as fsConstants } from "node:fs";
import { lstat, open, readdir, realpath } from "node:fs/promises";
import path from "node:path";
import { TextDecoder } from "node:util";

import { isPathWithin, sha256 } from "./staging.mjs";

const MANIFEST_FILENAME = "payload-manifest.json";
const EQUILOTL_FILENAME = "EquilotlCli.exe";
const DESKTOP_ASAR_FILENAME = "desktop.asar";
const EXPECTED_DIRECTORY_ENTRIES = [MANIFEST_FILENAME, EQUILOTL_FILENAME, DESKTOP_ASAR_FILENAME];
const EXPECTED_PAYLOAD_FILES = [EQUILOTL_FILENAME, DESKTOP_ASAR_FILENAME];
const MAX_FILE_BYTES = Object.freeze({
    [MANIFEST_FILENAME]: 64 * 1024,
    [EQUILOTL_FILENAME]: 32 * 1024 * 1024,
    [DESKTOP_ASAR_FILENAME]: 128 * 1024 * 1024
});
const READ_CHUNK_BYTES = 64 * 1024;
const MAX_JSON_DEPTH = 64;
const EQUILOTL_VERSION = "2.3.1";
const PNPM_VERSION = "12.18.0";
const BUILD_COMMAND = ["pnpm", "build", "--standalone"];
const RENDERER_PATH = "dist/desktop/renderer.js";
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const NUMERIC_IDENTIFIER = "(?:0|[1-9]\\d*)";
const PRERELEASE_IDENTIFIER = "(?:0|[1-9]\\d*|[0-9A-Za-z-]*[A-Za-z-][0-9A-Za-z-]*)";
const SEMVER = new RegExp(`^${NUMERIC_IDENTIFIER}\\.${NUMERIC_IDENTIFIER}\\.${NUMERIC_IDENTIFIER}(?:-${PRERELEASE_IDENTIFIER}(?:\\.${PRERELEASE_IDENTIFIER})*)?(?:\\+[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*)?$`);

function fail(message) {
    throw new Error(message);
}

function parseJsonWithoutDuplicateKeys(text, label) {
    const source = text.replace(/^\uFEFF/, "");
    let offset = 0;

    function syntaxError(message) {
        fail(`${label} is invalid JSON at character ${offset}: ${message}`);
    }

    function skipWhitespace() {
        while (source[offset] === " " || source[offset] === "\t" || source[offset] === "\r" || source[offset] === "\n") offset++;
    }

    function parseString() {
        if (source[offset] !== '"') syntaxError("expected a string");
        const start = offset++;
        while (offset < source.length) {
            const character = source[offset++];
            if (character === '"') {
                try {
                    return JSON.parse(source.slice(start, offset));
                } catch (error) {
                    syntaxError(error.message);
                }
            }
            if (character === "\\") {
                if (offset >= source.length) syntaxError("unterminated escape sequence");
                offset++;
            } else if (character.charCodeAt(0) < 0x20) {
                syntaxError("unescaped control character in string");
            }
        }
        syntaxError("unterminated string");
    }

    function parseObject(depth) {
        offset++;
        skipWhitespace();
        const keys = new Set();
        if (source[offset] === "}") {
            offset++;
            return;
        }
        while (true) {
            skipWhitespace();
            const key = parseString();
            if (keys.has(key)) fail(`${label} contains duplicate object key: ${JSON.stringify(key)}`);
            keys.add(key);
            skipWhitespace();
            if (source[offset++] !== ":") syntaxError("expected ':' after object key");
            skipWhitespace();
            parseValue(depth + 1);
            skipWhitespace();
            const delimiter = source[offset++];
            if (delimiter === "}") return;
            if (delimiter !== ",") syntaxError("expected ',' or '}' in object");
        }
    }

    function parseArray(depth) {
        offset++;
        skipWhitespace();
        if (source[offset] === "]") {
            offset++;
            return;
        }
        while (true) {
            skipWhitespace();
            parseValue(depth + 1);
            skipWhitespace();
            const delimiter = source[offset++];
            if (delimiter === "]") return;
            if (delimiter !== ",") syntaxError("expected ',' or ']' in array");
        }
    }

    function parseValue(depth) {
        if (depth > MAX_JSON_DEPTH) syntaxError(`maximum nesting depth ${MAX_JSON_DEPTH} exceeded`);
        const character = source[offset];
        if (character === "{") return parseObject(depth);
        if (character === "[") return parseArray(depth);
        if (character === '"') {
            parseString();
            return;
        }
        if (character === "t" && source.startsWith("true", offset)) {
            offset += 4;
            return;
        }
        if (character === "f" && source.startsWith("false", offset)) {
            offset += 5;
            return;
        }
        if (character === "n" && source.startsWith("null", offset)) {
            offset += 4;
            return;
        }
        const number = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
        number.lastIndex = offset;
        const match = number.exec(source);
        if (match) {
            offset = number.lastIndex;
            return;
        }
        syntaxError("expected a JSON value");
    }

    skipWhitespace();
    parseValue(0);
    skipWhitespace();
    if (offset !== source.length) syntaxError("unexpected trailing content");
    try {
        return JSON.parse(source);
    } catch (error) {
        fail(`${label} is invalid JSON: ${error.message}`);
    }
}

function isRecord(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function assertExactKeys(value, expected, label) {
    if (!isRecord(value)) fail(`${label} must be an object`);
    const actual = Object.keys(value).sort();
    const wanted = [...expected].sort();
    if (actual.length !== wanted.length || actual.some((key, index) => key !== wanted[index])) {
        fail(`${label} must contain exactly: ${expected.join(", ")}`);
    }
}

function assertSemver(value, label) {
    if (typeof value !== "string" || !SEMVER.test(value)) fail(`${label} must be a valid semantic version`);
}

function assertSha256(value, label) {
    if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) fail(`${label} must be a lowercase SHA-256 digest`);
}

function assertFileSize(value, label) {
    if (!Number.isSafeInteger(value) || value <= 0) fail(`${label} must be a positive safe integer`);
}

function assertManifestPath(value, seenPaths) {
    if (typeof value !== "string" || value.length === 0 || value.includes("\\") || value.includes("/") ||
        value === "." || value === ".." || path.isAbsolute(value) || /^[a-zA-Z]:/.test(value)) {
        fail("Payload file path must be a canonical single-segment relative POSIX path");
    }
    const folded = value.normalize("NFC").toLowerCase();
    if (seenPaths.has(folded)) fail(`Payload inventory contains a duplicate or case-insensitive path collision: ${value}`);
    seenPaths.add(folded);
    if (!EXPECTED_PAYLOAD_FILES.includes(value)) fail(`Unexpected payload inventory path: ${value}`);
}

function validateManifest(manifest) {
    assertExactKeys(manifest, [
        "schemaVersion", "product", "releaseVersion", "targetPlatform", "sourceRevisions",
        "equilotl", "payloadFiles", "build", "evidence"
    ], "Payload manifest");
    if (manifest.schemaVersion !== 2) fail(`Unsupported payload manifest schema version: ${String(manifest.schemaVersion)}`);
    if (manifest.product !== "badge-styler") fail("Payload manifest product is unsupported");
    assertSemver(manifest.releaseVersion, "Payload manifest releaseVersion");
    if (manifest.targetPlatform !== "windows-x64") fail("Payload manifest targetPlatform must be windows-x64");

    assertExactKeys(manifest.sourceRevisions, ["badgeStyler", "equicord"], "Payload sourceRevisions");
    for (const name of ["badgeStyler", "equicord"]) {
        if (typeof manifest.sourceRevisions[name] !== "string" || !/^[a-f0-9]{40}$/i.test(manifest.sourceRevisions[name])) {
            fail(`Payload ${name} source revision must be a full 40-character Git commit SHA`);
        }
    }

    assertExactKeys(manifest.equilotl, ["version", "payloadFile"], "Payload equilotl");
    if (manifest.equilotl.version !== EQUILOTL_VERSION) fail(`Payload Equilotl version must be ${EQUILOTL_VERSION}`);
    if (manifest.equilotl.payloadFile !== EQUILOTL_FILENAME) fail(`Payload Equilotl reference must be ${EQUILOTL_FILENAME}`);

    if (!Array.isArray(manifest.payloadFiles) || manifest.payloadFiles.length !== EXPECTED_PAYLOAD_FILES.length) {
        fail(`Payload manifest must inventory exactly ${EXPECTED_PAYLOAD_FILES.length} files`);
    }
    const seenPaths = new Set();
    const records = new Map();
    for (const [index, record] of manifest.payloadFiles.entries()) {
        assertExactKeys(record, ["path", "type", "byteLength", "sha256"], `Payload file record ${index}`);
        assertManifestPath(record.path, seenPaths);
        if (record.type !== "regular-file") fail(`Payload file type must be regular-file: ${record.path}`);
        assertFileSize(record.byteLength, `${record.path} byteLength`);
        assertSha256(record.sha256, `${record.path} sha256`);
        records.set(record.path, record);
    }
    if (EXPECTED_PAYLOAD_FILES.some(filename => !records.has(filename))) fail("Payload manifest is missing an expected payload file");
    if (records.has(MANIFEST_FILENAME)) fail("Payload manifest must not inventory itself");
    if (!records.has(manifest.equilotl.payloadFile)) fail("Equilotl reference does not identify a payload inventory entry");

    assertExactKeys(manifest.build, ["command", "exitStatus", "toolchain", "artworkCount", "renderer"], "Payload build");
    if (!Array.isArray(manifest.build.command) || manifest.build.command.length !== BUILD_COMMAND.length ||
        manifest.build.command.some((argument, index) => argument !== BUILD_COMMAND[index])) {
        fail("Payload build command must be pnpm build --standalone");
    }
    if (manifest.build.exitStatus !== 0) fail("Payload build exitStatus must be zero");
    assertExactKeys(manifest.build.toolchain, ["node", "npm", "pnpm"], "Payload build toolchain");
    assertSemver(manifest.build.toolchain.node, "Payload Node version");
    assertSemver(manifest.build.toolchain.npm, "Payload npm version");
    if (manifest.build.toolchain.pnpm !== PNPM_VERSION) fail(`Payload pnpm version must be ${PNPM_VERSION}`);
    if (manifest.build.artworkCount !== 80) fail("Payload build artworkCount must be 80");
    assertExactKeys(manifest.build.renderer, ["path", "byteLength", "sha256"], "Payload build renderer");
    if (manifest.build.renderer.path !== RENDERER_PATH) fail(`Payload renderer path must be ${RENDERER_PATH}`);
    assertFileSize(manifest.build.renderer.byteLength, "Payload renderer byteLength");
    assertSha256(manifest.build.renderer.sha256, "Payload renderer sha256");

    assertExactKeys(manifest.evidence, ["staging", "buildValidation"], "Payload evidence");
    assertExactKeys(manifest.evidence.staging, ["runId", "manifestSha256"], "Payload staging evidence");
    assertExactKeys(manifest.evidence.buildValidation, ["runId", "validationId", "evidenceSha256"], "Payload build-validation evidence");
    const stagingRunId = manifest.evidence.staging.runId;
    const buildRunId = manifest.evidence.buildValidation.runId;
    if (typeof stagingRunId !== "string" || !UUID_V4.test(stagingRunId)) fail("Payload staging runId must be a UUID v4");
    if (typeof buildRunId !== "string" || !UUID_V4.test(buildRunId) || buildRunId !== stagingRunId) {
        fail("Payload build-validation runId must match the staging runId");
    }
    if (typeof manifest.evidence.buildValidation.validationId !== "string" || !UUID_V4.test(manifest.evidence.buildValidation.validationId)) {
        fail("Payload build-validation validationId must be a UUID v4");
    }
    assertSha256(manifest.evidence.staging.manifestSha256, "Payload staging manifestSha256");
    assertSha256(manifest.evidence.buildValidation.evidenceSha256, "Payload build-validation evidenceSha256");

    return records;
}

function isReparsePoint(stats) {
    return stats.isSymbolicLink() || Boolean(stats.attributes & 0x400);
}

function identity(stats) {
    return { dev: String(stats.dev), ino: String(stats.ino), birthtimeMs: stats.birthtimeMs };
}

function sameIdentity(left, right) {
    return left.dev === right.dev && left.ino === right.ino && left.birthtimeMs === right.birthtimeMs;
}

function fileSnapshot(stats) {
    return {
        ...identity(stats),
        size: stats.size,
        mode: stats.mode,
        nlink: stats.nlink,
        mtimeMs: stats.mtimeMs,
        ctimeMs: stats.ctimeMs
    };
}

function sameFileSnapshot(left, right) {
    return sameIdentity(left, right) && left.size === right.size && left.mode === right.mode &&
        left.nlink === right.nlink && left.mtimeMs === right.mtimeMs && left.ctimeMs === right.ctimeMs;
}

function samePath(left, right) {
    const a = path.resolve(left);
    const b = path.resolve(right);
    return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

async function resolvePayloadRoot(payloadDirectory) {
    if (typeof payloadDirectory !== "string" || !path.isAbsolute(payloadDirectory)) fail("Payload directory must be an absolute path");
    const requestedPath = path.resolve(payloadDirectory);
    let before;
    try {
        before = await lstat(requestedPath);
    } catch (error) {
        if (error.code === "ENOENT") fail(`Payload directory is missing: ${requestedPath}`);
        throw error;
    }
    if (!before.isDirectory() || isReparsePoint(before)) fail("Payload directory must be a real directory, not a link or reparse point");
    const canonicalPath = await realpath(requestedPath);
    if (!samePath(requestedPath, canonicalPath)) fail("Payload directory must be addressed through its canonical path");
    const after = await lstat(canonicalPath);
    if (!after.isDirectory() || isReparsePoint(after) || !sameIdentity(identity(before), identity(after))) {
        fail("Payload directory changed while being resolved");
    }
    return { path: canonicalPath, identity: identity(after) };
}

async function assertRootIdentity(root) {
    const stats = await lstat(root.path);
    if (!stats.isDirectory() || isReparsePoint(stats) || !sameIdentity(root.identity, identity(stats)) || !samePath(root.path, await realpath(root.path))) {
        fail("Payload directory identity or canonical path changed during verification");
    }
}

function assertRegularSingleLink(stats, label) {
    if (!stats.isFile() || isReparsePoint(stats) || stats.nlink !== 1) fail(`${label} must be a regular, single-link file`);
}

async function inspectDirectory(root) {
    await assertRootIdentity(root);
    const names = await readdir(root.path);
    const foldedNames = new Set();
    for (const name of names) {
        const folded = name.normalize("NFC").toLowerCase();
        if (foldedNames.has(folded)) fail(`Payload directory contains a case-insensitive name collision: ${name}`);
        foldedNames.add(folded);
    }
    const unexpected = names.filter(name => !EXPECTED_DIRECTORY_ENTRIES.includes(name));
    const missing = EXPECTED_DIRECTORY_ENTRIES.filter(name => !names.includes(name));
    if (unexpected.length || missing.length || names.length !== EXPECTED_DIRECTORY_ENTRIES.length) {
        fail(`Payload directory entries differ; unexpected: ${unexpected.join(", ") || "none"}; missing: ${missing.join(", ") || "none"}`);
    }

    const snapshots = new Map();
    for (const name of names) {
        const filePath = path.join(root.path, name);
        if (!isPathWithin(root.path, filePath) || !samePath(path.dirname(filePath), root.path)) fail(`Payload entry escapes its directory: ${name}`);
        const stats = await lstat(filePath);
        assertRegularSingleLink(stats, `Payload entry ${name}`);
        snapshots.set(name, fileSnapshot(stats));
    }
    await assertRootIdentity(root);
    return snapshots;
}

async function readStableFile(root, filename, expectedSnapshot) {
    if (!Object.hasOwn(MAX_FILE_BYTES, filename)) fail(`Unsupported payload filename: ${filename}`);
    const maximumBytes = MAX_FILE_BYTES[filename];
    await assertRootIdentity(root);
    const filePath = path.join(root.path, filename);
    if (!isPathWithin(root.path, filePath) || !samePath(path.dirname(filePath), root.path)) fail(`Payload file escapes its directory: ${filename}`);
    const before = await lstat(filePath);
    assertRegularSingleLink(before, `Payload file ${filename}`);
    if (before.size > maximumBytes) fail(`Payload file exceeds maximum permitted size of ${maximumBytes} bytes: ${filename}`);
    const beforeSnapshot = fileSnapshot(before);
    if (expectedSnapshot && !sameFileSnapshot(expectedSnapshot, beforeSnapshot)) fail(`Payload file changed before it was read: ${filename}`);
    if (!samePath(filePath, await realpath(filePath))) fail(`Payload file resolves through a link or reparse point: ${filename}`);

    const noFollow = typeof fsConstants.O_NOFOLLOW === "number" ? fsConstants.O_NOFOLLOW : 0;
    const handle = await open(filePath, fsConstants.O_RDONLY | noFollow);
    let bytes;
    try {
        const openedBefore = await handle.stat();
        assertRegularSingleLink(openedBefore, `Opened payload file ${filename}`);
        if (!sameFileSnapshot(beforeSnapshot, fileSnapshot(openedBefore))) fail(`Payload file was replaced while opening: ${filename}`);
        const chunks = [];
        let totalBytes = 0;
        while (true) {
            const remainingBytes = maximumBytes - totalBytes;
            const chunk = Buffer.allocUnsafe(Math.min(READ_CHUNK_BYTES, remainingBytes + 1));
            const { bytesRead } = await handle.read(chunk, 0, chunk.length, null);
            if (bytesRead === 0) break;
            if (totalBytes + bytesRead > maximumBytes) {
                fail(`Payload file grew beyond maximum permitted size of ${maximumBytes} bytes while being read: ${filename}`);
            }
            chunks.push(chunk.subarray(0, bytesRead));
            totalBytes += bytesRead;
        }
        bytes = Buffer.concat(chunks, totalBytes);
        const openedAfter = await handle.stat();
        if (!sameFileSnapshot(beforeSnapshot, fileSnapshot(openedAfter))) fail(`Payload file changed while being read: ${filename}`);
    } finally {
        await handle.close();
    }

    const after = await lstat(filePath);
    assertRegularSingleLink(after, `Payload file ${filename}`);
    if (!sameFileSnapshot(beforeSnapshot, fileSnapshot(after)) || bytes.length !== after.size ||
        !samePath(filePath, await realpath(filePath))) fail(`Payload file changed after being read: ${filename}`);
    await assertRootIdentity(root);
    return { bytes, snapshot: beforeSnapshot };
}

async function assertSnapshotUnchanged(root, filename, snapshot) {
    await assertRootIdentity(root);
    const filePath = path.join(root.path, filename);
    const stats = await lstat(filePath);
    assertRegularSingleLink(stats, `Payload file ${filename}`);
    if (!sameFileSnapshot(snapshot, fileSnapshot(stats)) || !samePath(filePath, await realpath(filePath))) {
        fail(`Payload file changed during verification: ${filename}`);
    }
}

async function authenticateManifest(manifestAuthenticator, bytes) {
    let result;
    try {
        result = await manifestAuthenticator(Buffer.from(bytes));
    } catch (error) {
        fail(`Payload manifest authentication callback failed: ${error.message}`);
    }
    if (!isRecord(result) || result.authenticated !== true || result.trusted !== true ||
        typeof result.signer !== "string" || result.signer.trim().length === 0) {
        fail("Payload manifest authentication callback did not explicitly confirm an authenticated, trusted signer");
    }
    return result.signer;
}

/**
 * Verify the exact payload inventory and its manifest. The required callback receives a copy
 * of the original manifest bytes and must return { authenticated: true, trusted: true, signer }.
 * This callback contract does not itself implement or establish a production trust policy.
 */
export async function verifyPayloadDirectory({ payloadDirectory, manifestAuthenticator } = {}) {
    if (typeof manifestAuthenticator !== "function") fail("A manifestAuthenticator callback is required");
    const root = await resolvePayloadRoot(payloadDirectory);
    const initialSnapshots = await inspectDirectory(root);
    const manifestFile = await readStableFile(root, MANIFEST_FILENAME, initialSnapshots.get(MANIFEST_FILENAME));
    const signer = await authenticateManifest(manifestAuthenticator, manifestFile.bytes);
    await assertRootIdentity(root);
    await assertSnapshotUnchanged(root, MANIFEST_FILENAME, manifestFile.snapshot);

    let manifestText;
    try {
        manifestText = new TextDecoder("utf-8", { fatal: true }).decode(manifestFile.bytes);
    } catch (error) {
        fail(`Payload manifest is not valid UTF-8: ${error.message}`);
    }
    const manifest = parseJsonWithoutDuplicateKeys(manifestText, MANIFEST_FILENAME);
    const records = validateManifest(manifest);

    const verifiedFiles = [];
    for (const filename of EXPECTED_PAYLOAD_FILES) {
        const record = records.get(filename);
        const read = await readStableFile(root, filename, initialSnapshots.get(filename));
        const actualByteLength = read.bytes.length;
        const actualSha256 = sha256(read.bytes);
        if (actualByteLength !== record.byteLength) fail(`Payload file byteLength mismatch: ${filename}`);
        if (actualSha256 !== record.sha256) fail(`Payload file SHA-256 mismatch: ${filename}`);
        verifiedFiles.push({ path: filename, byteLength: actualByteLength, sha256: actualSha256 });
    }

    const finalSnapshots = await inspectDirectory(root);
    for (const filename of EXPECTED_DIRECTORY_ENTRIES) {
        const initial = initialSnapshots.get(filename);
        if (!sameFileSnapshot(initial, finalSnapshots.get(filename))) fail(`Payload directory entry changed during verification: ${filename}`);
        await assertSnapshotUnchanged(root, filename, initial);
    }

    return {
        manifest,
        files: verifiedFiles,
        authentication: { accepted: true, signer },
        scope: "manifest callback authentication and payload integrity verification only",
        installationReady: false
    };
}
