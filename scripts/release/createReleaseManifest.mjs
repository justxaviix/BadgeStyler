import { constants as fsConstants } from "node:fs";
import { lstat, open, readdir, realpath } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { TextDecoder } from "node:util";

import { verifyFinalReleaseManifest } from "./verifyReleaseManifest.mjs";

const MAX_READ_CHUNK = 64 * 1024;
const MAX_EVIDENCE_BYTES = 64 * 1024 * 1024;
const SHA256 = /^[a-f0-9]{64}$/;

function fail(message) { throw new Error(message); }
function isReparsePoint(stats) { return stats.isSymbolicLink() || Boolean(stats.attributes & 0x400); }
function sha256(bytes) { return createHash("sha256").update(bytes).digest("hex"); }

async function readInstaller(artifactRoot, installerPath, artifactAllowlist) {
    if (typeof artifactRoot !== "string" || !path.isAbsolute(artifactRoot) || typeof installerPath !== "string" || !path.isAbsolute(installerPath)) {
        fail("artifactRoot and installerPath must be absolute paths");
    }
    if (!Array.isArray(artifactAllowlist) || artifactAllowlist.length !== 1) fail("An external single-installer allowlist is required");
    const allow = artifactAllowlist[0];
    if (path.basename(installerPath) !== allow.filename) fail("Installer filename is not in the external artifact allowlist");
    const root = path.resolve(artifactRoot); const file = path.resolve(installerPath);
    if (path.dirname(file) !== root) fail("Installer path must be directly under artifactRoot");
    const rootStats = await lstat(root);
    if (!rootStats.isDirectory() || isReparsePoint(rootStats) || path.resolve(await realpath(root)) !== root) fail("artifactRoot must be a canonical real directory");
    const rootIdentity = { dev: String(rootStats.dev), ino: String(rootStats.ino), birthtimeMs: rootStats.birthtimeMs };
    const before = await lstat(file);
    if (!before.isFile() || isReparsePoint(before) || before.nlink !== 1 || before.size > allow.maximumByteLength) fail("Installer is not an allowed regular file or exceeds its size limit");
    if (path.resolve(await realpath(file)) !== file) fail("Installer path resolves through a link or reparse point");
    const snapshot = { dev: String(before.dev), ino: String(before.ino), size: before.size, mode: before.mode, nlink: before.nlink, mtimeMs: before.mtimeMs, ctimeMs: before.ctimeMs, birthtimeMs: before.birthtimeMs };
    const handle = await open(file, fsConstants.O_RDONLY | (typeof fsConstants.O_NOFOLLOW === "number" ? fsConstants.O_NOFOLLOW : 0));
    const chunks = []; let total = 0;
    try {
        const opened = await handle.stat();
        if (!opened.isFile() || String(opened.dev) !== snapshot.dev || String(opened.ino) !== snapshot.ino || opened.size !== snapshot.size) fail("Installer changed while being opened");
        while (true) {
            const buffer = Buffer.allocUnsafe(Math.min(MAX_READ_CHUNK, allow.maximumByteLength - total + 1));
            const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
            if (bytesRead === 0) break;
            if (total + bytesRead > allow.maximumByteLength) fail("Installer grew beyond its allowlisted size limit while being read");
            chunks.push(buffer.subarray(0, bytesRead)); total += bytesRead;
        }
        const afterHandle = await handle.stat();
        if (String(afterHandle.dev) !== snapshot.dev || String(afterHandle.ino) !== snapshot.ino || afterHandle.size !== snapshot.size || afterHandle.mtimeMs !== snapshot.mtimeMs || afterHandle.ctimeMs !== snapshot.ctimeMs) fail("Installer changed while being read");
    } finally { await handle.close(); }
    const bytes = Buffer.concat(chunks, total);
    const after = await lstat(file);
    const rootAfter = await lstat(root);
    if (!after.isFile() || isReparsePoint(after) || String(after.dev) !== snapshot.dev || String(after.ino) !== snapshot.ino || after.size !== snapshot.size || after.mtimeMs !== snapshot.mtimeMs || after.ctimeMs !== snapshot.ctimeMs || path.resolve(await realpath(file)) !== file) fail("Installer changed after being read");
    if (!rootAfter.isDirectory() || isReparsePoint(rootAfter) || String(rootAfter.dev) !== rootIdentity.dev || String(rootAfter.ino) !== rootIdentity.ino || path.resolve(await realpath(root)) !== root) fail("artifactRoot identity changed during installer measurement");
    const entries = await readdir(root);
    if (entries.length !== 1 || entries[0] !== allow.filename) fail("artifactRoot must contain exactly the allowlisted installer");
    return { bytes, byteLength: total, sha256: sha256(bytes), filename: allow.filename };
}

function parseRawJson(bytes, label) {
    if (!Buffer.isBuffer(bytes) || bytes.length > MAX_EVIDENCE_BYTES) fail(`${label} must be bounded raw Buffer bytes`);
    let text;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
    catch (error) { fail(`${label} is not valid UTF-8: ${error.message}`); }
    try { return JSON.parse(text.replace(/^\uFEFF/, "")); }
    catch (error) { fail(`${label} is invalid JSON: ${error.message}`); }
}

function evidenceInputs(evidenceBytes, expectedEvidenceIdentities) {
    if (!evidenceBytes || !expectedEvidenceIdentities) fail("Raw evidence bytes and independent expected evidence identities are required");
    for (const kind of ["staging", "buildValidation", "installerPackaging"]) {
        const bytes = evidenceBytes[kind]; const expected = expectedEvidenceIdentities[kind]?.sha256;
        if (!Buffer.isBuffer(bytes) || bytes.length > MAX_EVIDENCE_BYTES || typeof expected !== "string" || !SHA256.test(expected) || sha256(bytes) !== expected) fail(`${kind} evidence does not match its independent expected identity`);
    }
    return {
        staging: parseRawJson(evidenceBytes.staging, "Staging evidence"),
        buildValidation: parseRawJson(evidenceBytes.buildValidation, "Build-validation evidence"),
        installerPackaging: parseRawJson(evidenceBytes.installerPackaging, "Installer-packaging evidence")
    };
}

/**
 * Create deterministic final-manifest bytes from an allowlisted completed installer and
 * independently identified evidence. This does not write or modify any artifact.
 */
export async function createFinalReleaseManifest({
    artifactRoot, installerPath, artifactAllowlist, compatibilityPolicy, releaseIdentity,
    expectedEvidenceIdentities, evidenceBytes, embeddedManifestExtractor
} = {}) {
    const evidence = evidenceInputs(evidenceBytes, expectedEvidenceIdentities);
    const installer = await readInstaller(artifactRoot, installerPath, artifactAllowlist);
    const readOnlyArtifact = Object.freeze({
        path: installer.filename,
        byteLength: installer.byteLength,
        sha256: installer.sha256,
        readAt(offset, length) {
            if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 0 || offset + length > installer.bytes.length) fail("Embedded-manifest adapter requested bytes outside the measured installer");
            return Buffer.from(installer.bytes.subarray(offset, offset + length));
        }
    });
    if (typeof embeddedManifestExtractor !== "function") fail("An embeddedManifestExtractor adapter is required");
    const embeddedBytes = await embeddedManifestExtractor(readOnlyArtifact);
    if (!Buffer.isBuffer(embeddedBytes) || embeddedBytes.length > 64 * 1024) fail("Embedded-manifest adapter must return bounded exact Buffer bytes");
    const embedded = parseRawJson(embeddedBytes, "Embedded payload manifest");
    const stage = evidence.staging; const build = evidence.buildValidation; const packaging = evidence.installerPackaging;
    const embeddedHash = sha256(embeddedBytes);
    const manifest = {
        schemaVersion: 1,
        product: "badge-styler",
        releaseVersion: releaseIdentity.releaseVersion,
        releaseCandidateId: releaseIdentity.releaseCandidateId,
        targetPlatform: "windows-x64",
        windowsCompatibility: JSON.parse(JSON.stringify(compatibilityPolicy)),
        sourceRevisions: { ...embedded.sourceRevisions },
        embeddedPayloadManifest: { schemaVersion: 2, sha256: embeddedHash },
        artifacts: [{ path: installer.filename, type: "windows-installer-executable", byteLength: installer.byteLength, sha256: installer.sha256 }],
        provenance: {
            build: { command: [...build.build.command], toolchain: { ...build.toolchain } },
            packaging: {
                runId: packaging.runId,
                evidenceSha256: expectedEvidenceIdentities.installerPackaging.sha256,
                tool: { ...packaging.tool }
            },
            evidence: {
                staging: { runId: stage.runId, sha256: expectedEvidenceIdentities.staging.sha256 },
                buildValidation: {
                    runId: build.runId,
                    validationId: expectedEvidenceIdentities.buildValidation.validationId,
                    sha256: expectedEvidenceIdentities.buildValidation.sha256
                }
            }
        }
    };
    const manifestBytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, "utf8");
    await verifyFinalReleaseManifest({
        artifactRoot, manifestBytes, artifactAllowlist, compatibilityPolicy, releaseIdentity,
        expectedEvidenceIdentities, evidenceBytes, embeddedManifestExtractor
    });
    return { manifest, manifestBytes };
}
