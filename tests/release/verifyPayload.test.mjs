import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { appendFile, mkdtemp, mkdir, open, readFile, readdir, rename, rm, symlink, truncate, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { verifyPayloadDirectory } from "../../scripts/release/verifyPayload.mjs";

const CONTENTS = {
    "EquilotlCli.exe": Buffer.from("test-only Equilotl fixture"),
    "desktop.asar": Buffer.from("test-only desktop payload")
};
const RUN_ID = "a1b2c3d4-e5f6-4789-8abc-0123456789ab";
const MAX_MANIFEST_BYTES = 64 * 1024;
const MAX_EQUILOTL_BYTES = 32 * 1024 * 1024;
const MAX_DESKTOP_ASAR_BYTES = 128 * 1024 * 1024;

function digest(bytes) {
    return createHash("sha256").update(bytes).digest("hex");
}

function zeroDigest(size) {
    const hash = createHash("sha256");
    const zeros = Buffer.alloc(1024 * 1024);
    for (let remaining = size; remaining > 0; remaining -= zeros.length) {
        hash.update(zeros.subarray(0, Math.min(remaining, zeros.length)));
    }
    return hash.digest("hex");
}

function makeManifest() {
    return {
        schemaVersion: 2,
        product: "badge-styler",
        releaseVersion: "1.0.0",
        targetPlatform: "windows-x64",
        sourceRevisions: { badgeStyler: "a1".repeat(20), equicord: "b2".repeat(20) },
        equilotl: { version: "2.3.1", payloadFile: "EquilotlCli.exe" },
        payloadFiles: ["EquilotlCli.exe", "desktop.asar"].map(filename => ({
            path: filename,
            type: "regular-file",
            byteLength: CONTENTS[filename].length,
            sha256: digest(CONTENTS[filename])
        })),
        build: {
            command: ["pnpm", "build", "--standalone"],
            exitStatus: 0,
            toolchain: { node: "26.14.0", npm: "11.21.3", pnpm: "12.18.0" },
            artworkCount: 80,
            renderer: { path: "dist/desktop/renderer.js", byteLength: 123, sha256: "c3".repeat(32) }
        },
        evidence: {
            staging: { runId: RUN_ID, manifestSha256: "d4".repeat(32) },
            buildValidation: { runId: RUN_ID, validationId: "e1f2a3b4-c5d6-4789-8abc-0123456789ab", evidenceSha256: "e5".repeat(32) }
        }
    };
}

async function fixture(t, options = {}) {
    const base = await mkdtemp(path.join(os.tmpdir(), "badgestyler-verify-payload-"));
    t.after(() => rm(base, { recursive: true, force: true }));
    const payloadDirectory = path.join(base, "payload");
    await mkdir(payloadDirectory);
    for (const [filename, bytes] of Object.entries(CONTENTS)) await writeFile(path.join(payloadDirectory, filename), bytes);
    let manifest = makeManifest();
    if (options.mutateManifest) manifest = options.mutateManifest(manifest);
    const manifestBytes = options.manifestBytes ?? Buffer.from(JSON.stringify(manifest));
    await writeFile(path.join(payloadDirectory, "payload-manifest.json"), manifestBytes);
    return { base, payloadDirectory, manifest, manifestBytes };
}

const trustedTestAuthenticator = async () => ({
    authenticated: true,
    trusted: true,
    signer: "test-only fixture identity"
});

async function rejects(fixtureValue, pattern, manifestAuthenticator = trustedTestAuthenticator) {
    await assert.rejects(
        verifyPayloadDirectory({ payloadDirectory: fixtureValue.payloadDirectory, manifestAuthenticator }),
        pattern
    );
}

test("verifies a valid schema v2 payload without changing its files", async t => {
    const value = await fixture(t);
    const before = new Map(await Promise.all((await readdir(value.payloadDirectory)).map(async filename => [
        filename,
        await readFile(path.join(value.payloadDirectory, filename))
    ])));
    const result = await verifyPayloadDirectory({ payloadDirectory: value.payloadDirectory, manifestAuthenticator: trustedTestAuthenticator });
    assert.equal(result.authentication.accepted, true);
    assert.equal(result.authentication.signer, "test-only fixture identity");
    assert.equal(result.installationReady, false);
    assert.deepEqual(result.files.map(file => file.path), ["EquilotlCli.exe", "desktop.asar"]);
    for (const [filename, bytes] of before) assert.deepEqual(await readFile(path.join(value.payloadDirectory, filename)), bytes);
});

test("authenticator receives the exact original manifest bytes before parsing", async t => {
    const original = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(JSON.stringify(makeManifest()))]);
    const value = await fixture(t, { manifestBytes: original });
    let received;
    const authenticator = async bytes => {
        received = bytes;
        return { authenticated: true, trusted: true, signer: "test-only fixture identity" };
    };
    await verifyPayloadDirectory({ payloadDirectory: value.payloadDirectory, manifestAuthenticator: authenticator });
    assert.deepEqual(received, original);
});

test("requires explicit successful authentication", async t => {
    const value = await fixture(t);
    await assert.rejects(verifyPayloadDirectory({ payloadDirectory: value.payloadDirectory }), /manifestAuthenticator callback is required/);
    await rejects(value, /authentication callback failed/, async () => { throw new Error("fixture failure"); });
    await rejects(value, /did not explicitly confirm/, async () => ({ authenticated: false, trusted: true, signer: "test" }));
    await rejects(value, /did not explicitly confirm/, async () => ({ authenticated: true, trusted: false, signer: "test" }));
    await rejects(value, /did not explicitly confirm/, async () => ({ authenticated: true, trusted: true, signer: " " }));
});

test("rejects malformed JSON after authentication", async t => {
    const value = await fixture(t, { manifestBytes: Buffer.from("{not json") });
    await rejects(value, /payload-manifest\.json is invalid JSON/);
});

test("rejects duplicate keys at every object depth and escaped-key equivalents", async t => {
    const validJson = JSON.stringify(makeManifest());
    const duplicateDocuments = [
        validJson.replace('{"schemaVersion":2,', '{"schemaVersion":2,"schemaVersion":2,'),
        validJson.replace('"sourceRevisions":{"badgeStyler":', '"sourceRevisions":{"badgeStyler":"a1","badgeStyler":'),
        validJson.replace('"renderer":{"path":', '"renderer":{"path":"x","path":'),
        validJson.replace('"evidence":{', '"deep":{"a":[{"b":{"value":1,"value":2}}]},"evidence":{'),
        validJson.replace('{"schemaVersion":2,', '{"schemaVersion":2,"schema\\u0056ersion":2,')
    ];
    for (const document of duplicateDocuments) {
        const value = await fixture(t, { manifestBytes: Buffer.from(document) });
        await rejects(value, /contains duplicate object key/);
    }
});

test("allows repeated property names in separate objects", async t => {
    const value = await fixture(t);
    const result = await verifyPayloadDirectory({ payloadDirectory: value.payloadDirectory, manifestAuthenticator: trustedTestAuthenticator });
    assert.equal(result.manifest.payloadFiles[0].path, "EquilotlCli.exe");
    assert.equal(result.manifest.payloadFiles[1].path, "desktop.asar");
});

test("authenticates raw bytes before duplicate-key validation", async t => {
    const bytes = Buffer.from(JSON.stringify(makeManifest()).replace('{"schemaVersion":2,', '{"schemaVersion":2,"schemaVersion":2,'));
    const value = await fixture(t, { manifestBytes: bytes });
    let received;
    await assert.rejects(
        verifyPayloadDirectory({
            payloadDirectory: value.payloadDirectory,
            manifestAuthenticator: async raw => {
                received = Buffer.from(raw);
                return { authenticated: false, trusted: true, signer: "test-only identity" };
            }
        }),
        /did not explicitly confirm/
    );
    assert.deepEqual(received, bytes);
});

test("rejects a manifest above its configured size limit before parsing", async t => {
    const value = await fixture(t, { manifestBytes: Buffer.alloc(MAX_MANIFEST_BYTES + 1, 0x20) });
    await rejects(value, /exceeds maximum permitted size/);
});

test("rejects Equilotl and desktop files above their configured size limits", async t => {
    for (const [filename, limit] of [["EquilotlCli.exe", MAX_EQUILOTL_BYTES], ["desktop.asar", MAX_DESKTOP_ASAR_BYTES]]) {
        const value = await fixture(t);
        await truncate(path.join(value.payloadDirectory, filename), limit + 1);
        await rejects(value, /exceeds maximum permitted size/);
    }
});

test("accepts all three files exactly at their configured size limits", async t => {
    const manifestValue = makeManifest();
    for (const [filename, byteLength] of [["EquilotlCli.exe", MAX_EQUILOTL_BYTES], ["desktop.asar", MAX_DESKTOP_ASAR_BYTES]]) {
        const record = manifestValue.payloadFiles.find(file => file.path === filename);
        record.byteLength = byteLength;
        record.sha256 = zeroDigest(byteLength);
    }
    const json = Buffer.from(JSON.stringify(manifestValue));
    assert.ok(json.length < MAX_MANIFEST_BYTES);
    const manifestBytes = Buffer.concat([json, Buffer.alloc(MAX_MANIFEST_BYTES - json.length, 0x20)]);
    const value = await fixture(t, { manifestBytes, mutateManifest: () => manifestValue });
    for (const [filename, byteLength] of [["EquilotlCli.exe", MAX_EQUILOTL_BYTES], ["desktop.asar", MAX_DESKTOP_ASAR_BYTES]]) {
        await writeFile(path.join(value.payloadDirectory, filename), Buffer.alloc(0));
        await truncate(path.join(value.payloadDirectory, filename), byteLength);
    }
    const result = await verifyPayloadDirectory({ payloadDirectory: value.payloadDirectory, manifestAuthenticator: trustedTestAuthenticator });
    assert.equal(result.files.find(file => file.path === "EquilotlCli.exe").byteLength, MAX_EQUILOTL_BYTES);
    assert.equal(result.files.find(file => file.path === "desktop.asar").byteLength, MAX_DESKTOP_ASAR_BYTES);
});

test("detects a manifest that grows beyond its limit while being read", async t => {
    const json = Buffer.from(JSON.stringify(makeManifest()));
    const manifestBytes = Buffer.concat([json, Buffer.alloc(MAX_MANIFEST_BYTES - json.length, 0x20)]);
    const value = await fixture(t, { manifestBytes });
    const temporaryHandle = await open(path.join(value.base, "payload-manifest-prototype"), "w+");
    const prototype = Object.getPrototypeOf(temporaryHandle);
    await temporaryHandle.close();
    const originalRead = prototype.read;
    const manifestPath = path.join(value.payloadDirectory, "payload-manifest.json");
    let grew = false;
    prototype.read = async function (...args) {
        const beforeRead = await this.stat();
        const result = await originalRead.apply(this, args);
        if (!grew && beforeRead.size === MAX_MANIFEST_BYTES) {
            grew = true;
            await appendFile(manifestPath, " ");
        }
        return result;
    };
    try {
        await rejects(value, /grew beyond maximum permitted size/);
        assert.equal(grew, true);
    } finally {
        prototype.read = originalRead;
    }
});

test("rejects schema v1 and unsupported schema versions", async t => {
    for (const schemaVersion of [1, 3, "2"]) {
        const value = await fixture(t, { mutateManifest: manifest => ({ ...manifest, schemaVersion }) });
        await rejects(value, /Unsupported payload manifest schema version/);
    }
});

test("rejects missing, additional, null and incorrectly typed schema fields", async t => {
    const mutations = [
        manifest => { delete manifest.evidence; return manifest; },
        manifest => ({ ...manifest, unexpected: true }),
        manifest => ({ ...manifest, equilotl: null }),
        manifest => ({ ...manifest, releaseVersion: 1 })
    ];
    for (const mutateManifest of mutations) {
        const value = await fixture(t, { mutateManifest });
        await rejects(value, /must contain exactly|must be an object|releaseVersion/);
    }
});

test("rejects invalid source revisions, digests and file sizes", async t => {
    const mutations = [
        manifest => ({ ...manifest, sourceRevisions: { ...manifest.sourceRevisions, badgeStyler: "abc" } }),
        manifest => ({ ...manifest, payloadFiles: manifest.payloadFiles.map((file, index) => index ? file : { ...file, sha256: "A1".repeat(32) }) }),
        manifest => ({ ...manifest, payloadFiles: manifest.payloadFiles.map((file, index) => index ? file : { ...file, byteLength: -1 }) }),
        manifest => ({ ...manifest, payloadFiles: manifest.payloadFiles.map((file, index) => index ? file : { ...file, byteLength: 1.5 }) }),
        manifest => ({ ...manifest, payloadFiles: manifest.payloadFiles.map((file, index) => index ? file : { ...file, byteLength: Number.MAX_SAFE_INTEGER + 1 }) })
    ];
    for (const mutateManifest of mutations) {
        const value = await fixture(t, { mutateManifest });
        await rejects(value, /source revision|SHA-256|byteLength/);
    }
});

test("rejects wrong product, platform, Equilotl reference and nested structures", async t => {
    const mutations = [
        manifest => ({ ...manifest, product: "other" }),
        manifest => ({ ...manifest, targetPlatform: "windows-arm64" }),
        manifest => ({ ...manifest, equilotl: { ...manifest.equilotl, payloadFile: "desktop.asar" } }),
        manifest => ({ ...manifest, build: { ...manifest.build, toolchain: { ...manifest.build.toolchain, extra: "x" } } }),
        manifest => ({ ...manifest, evidence: { ...manifest.evidence, staging: { ...manifest.evidence.staging, extra: "x" } } })
    ];
    for (const mutateManifest of mutations) {
        const value = await fixture(t, { mutateManifest });
        await rejects(value, /unsupported|must be windows-x64|Equilotl reference|must contain exactly/);
    }
});

test("rejects malformed inventory records, duplicates and missing entries", async t => {
    const mutations = [
        manifest => ({ ...manifest, payloadFiles: manifest.payloadFiles.slice(0, 1) }),
        manifest => ({ ...manifest, payloadFiles: [manifest.payloadFiles[0], manifest.payloadFiles[0]] }),
        manifest => ({ ...manifest, payloadFiles: manifest.payloadFiles.map(file => ({ ...file, type: "directory" })) }),
        manifest => ({ ...manifest, payloadFiles: [...manifest.payloadFiles, { path: "payload-manifest.json", type: "regular-file", byteLength: 1, sha256: "a1".repeat(32) }] })
    ];
    for (const mutateManifest of mutations) {
        const value = await fixture(t, { mutateManifest });
        await rejects(value, /exactly 2 files|duplicate|file type|manifest|exactly: path/);
    }
});

test("rejects non-canonical, traversing and unapproved manifest paths", async t => {
    const invalidPaths = ["", ".", "..", "../desktop.asar", "folder/desktop.asar", "folder\\desktop.asar", "C:\\desktop.asar", "\\\\server\\share", "/desktop.asar", "payload-manifest.json"];
    for (const invalidPath of invalidPaths) {
        const value = await fixture(t, {
            mutateManifest: manifest => ({
                ...manifest,
                payloadFiles: manifest.payloadFiles.map((file, index) => index ? file : { ...file, path: invalidPath })
            })
        });
        await rejects(value, /canonical single-segment|Unexpected payload inventory path/);
    }
});

test("rejects missing and unexpected payload directory entries", async t => {
    for (const filename of Object.keys(CONTENTS)) {
        const value = await fixture(t);
        await rm(path.join(value.payloadDirectory, filename));
        await rejects(value, /directory entries differ/);
    }
    for (const unexpectedEntry of ["unexpected.txt", "unexpected-directory"]) {
        const value = await fixture(t);
        if (unexpectedEntry.endsWith(".txt")) await writeFile(path.join(value.payloadDirectory, unexpectedEntry), "unexpected");
        else await mkdir(path.join(value.payloadDirectory, unexpectedEntry));
        await rejects(value, /directory entries differ/);
    }
});

test("rejects a missing manifest file", async t => {
    const value = await fixture(t);
    await rm(path.join(value.payloadDirectory, "payload-manifest.json"));
    await assert.rejects(
        verifyPayloadDirectory({ payloadDirectory: value.payloadDirectory, manifestAuthenticator: trustedTestAuthenticator }),
        /directory entries differ/
    );
});

test("rejects a directory where a payload file is expected", async t => {
    const value = await fixture(t);
    await rm(path.join(value.payloadDirectory, "desktop.asar"));
    await mkdir(path.join(value.payloadDirectory, "desktop.asar"));
    await rejects(value, /regular, single-link file/);
});

test("rejects a symlinked payload file where supported", async t => {
    const value = await fixture(t);
    const outside = path.join(value.base, "outside.asar");
    await writeFile(outside, CONTENTS["desktop.asar"]);
    await rm(path.join(value.payloadDirectory, "desktop.asar"));
    try {
        await symlink(outside, path.join(value.payloadDirectory, "desktop.asar"), "file");
    } catch (error) {
        if (process.platform === "win32" && ["EPERM", "EACCES", "ENOTSUP"].includes(error.code)) {
            t.skip(`File symlink creation unavailable: ${error.code}`);
            return;
        }
        throw error;
    }
    await rejects(value, /regular, single-link file/);

});

test("rejects a junctioned or symlinked payload root where supported", async t => {
    const value = await fixture(t);
    const linkedRoot = path.join(value.base, "linked-payload");
    try {
        await symlink(value.payloadDirectory, linkedRoot, "junction");
    } catch (error) {
        if (process.platform === "win32" && ["EPERM", "EACCES", "ENOTSUP"].includes(error.code)) {
            t.skip(`Directory link creation unavailable: ${error.code}`);
            return;
        }
        throw error;
    }
    await assert.rejects(verifyPayloadDirectory({ payloadDirectory: linkedRoot, manifestAuthenticator: trustedTestAuthenticator }), /real directory/);
});

test("rejects payload content whose length or digest differs from the manifest", async t => {
    for (const filename of Object.keys(CONTENTS)) {
        const value = await fixture(t);
        await writeFile(path.join(value.payloadDirectory, filename), Buffer.from("altered"));
        await rejects(value, new RegExp(`(?:byteLength|SHA-256) mismatch: ${filename.replaceAll(".", "\\.")}`));
    }
});

test("rejects same-size payload content with an incorrect SHA-256", async t => {
    for (const filename of Object.keys(CONTENTS)) {
        const value = await fixture(t);
        const altered = Buffer.from(CONTENTS[filename]);
        altered[0] ^= 0xff;
        await writeFile(path.join(value.payloadDirectory, filename), altered);
        await rejects(value, new RegExp(`SHA-256 mismatch: ${filename.replaceAll(".", "\\.")}`));
    }
});

test("rejects case-insensitive collisions in the payload directory", async t => {
    if (process.platform === "win32") {
        t.skip("Windows payload directory is case-insensitive, so distinct colliding entries cannot be created");
        return;
    }
    const value = await fixture(t);
    await writeFile(path.join(value.payloadDirectory, "Desktop.asar"), CONTENTS["desktop.asar"]);
    await rejects(value, /case-insensitive name collision/);
});

test("rejects a payload directory replaced during authentication", async t => {
    const value = await fixture(t);
    const moved = path.join(value.base, "moved-payload");
    const authenticator = async () => {
        await rename(value.payloadDirectory, moved);
        await mkdir(value.payloadDirectory);
        return { authenticated: true, trusted: true, signer: "test-only fixture identity" };
    };
    await assert.rejects(
        verifyPayloadDirectory({ payloadDirectory: value.payloadDirectory, manifestAuthenticator: authenticator }),
        /identity or canonical path changed/
    );
});

test("rejects a payload file replaced during authentication", async t => {
    const value = await fixture(t);
    const authenticator = async () => {
        await rm(path.join(value.payloadDirectory, "desktop.asar"));
        await writeFile(path.join(value.payloadDirectory, "desktop.asar"), CONTENTS["desktop.asar"]);
        return { authenticated: true, trusted: true, signer: "test-only fixture identity" };
    };
    await assert.rejects(
        verifyPayloadDirectory({ payloadDirectory: value.payloadDirectory, manifestAuthenticator: authenticator }),
        /changed|replaced/
    );
});
