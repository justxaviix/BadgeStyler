import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createFinalReleaseManifest } from "../../scripts/release/createReleaseManifest.mjs";

const RUN = "a1b2c3d4-e5f6-4789-8abc-0123456789ab";
const VALIDATION = "b1b2c3d4-e5f6-4789-8abc-0123456789ab";
const PACKAGE_RUN = "c1b2c3d4-e5f6-4789-8abc-0123456789ab";
const SOURCE = { badgeStyler: "a1".repeat(20), equicord: "b2".repeat(20) };
const TOOLCHAIN = { node: "26.14.0", npm: "11.21.3", pnpm: "12.18.0" };
const INSTALLER = Buffer.from("test fixture executable containing the payload manifest:");

function hash(bytes) { return createHash("sha256").update(bytes).digest("hex"); }
function json(value) { return Buffer.from(JSON.stringify(value)); }

function payloadManifest(stagingHash, buildHash) {
    return {
        schemaVersion: 2, product: "badge-styler", releaseVersion: "1.0.0", targetPlatform: "windows-x64",
        sourceRevisions: SOURCE, equilotl: { version: "2.3.1", payloadFile: "EquilotlCli.exe" },
        payloadFiles: [
            { path: "EquilotlCli.exe", type: "regular-file", byteLength: 1, sha256: "c3".repeat(32) },
            { path: "desktop.asar", type: "regular-file", byteLength: 200, sha256: "66".repeat(32) }
        ],
        build: { command: ["pnpm", "build", "--standalone"], exitStatus: 0, toolchain: TOOLCHAIN, artworkCount: 80, renderer: { path: "dist/desktop/renderer.js", byteLength: 100, sha256: "33".repeat(32) } },
        evidence: { staging: { runId: RUN, manifestSha256: stagingHash }, buildValidation: { runId: RUN, validationId: VALIDATION, evidenceSha256: buildHash } }
    };
}

function compatibilityPolicy() {
    return {
        supportedConfigurations: [{ family: "Windows 10", edition: "Fixture Edition", release: "Fixture Release", buildRange: { minimum: { build: 1, updateRevision: 0 }, maximum: { build: 9, updateRevision: 9 } } }],
        testedConfigurations: [{
            environment: { family: "Windows 10", edition: "IoT Enterprise LTSC", release: "2021", build: { build: 19044, updateRevision: 7725 } },
            method: "user-observed", scope: "component-handoff", result: "passed", evidenceId: "M1 Canary Strategy A handoff"
        }]
    };
}

function makeEvidence(embeddedHash, installerHash, installerSize) {
    const assets = Array.from({ length: 80 }, (_, i) => {
        const filename = `asset-${String(i).padStart(2, "0")}.png`;
        const assetHash = hash(Buffer.from(filename));
        return { filename, assetHash, record: { path: `assets/${filename}`, sha256: assetHash, stagedSha256: assetHash } };
    });
    const sourceFiles = Object.fromEntries(["src/core/badgeRegistry.ts", "src/resources/artworkFiles.ts"].map((filename, index) => [filename, { sourceSha256: `${index + 1}`.repeat(64), archiveSha256: `${index + 1}`.repeat(64) }]));
    const adapterFiles = ["index.ts", "settings.ts", "assets.ts"].map((filename, index) => ({ path: `src/adapters/equicord/${filename}`, sha256: `${index + 3}`.repeat(64), stagedSha256: `${index + 3}`.repeat(64) }));
    const staging = {
        schemaVersion: 1, runId: RUN, workspaceIdentity: { path: "C:\\fixture\\workspace", owner: "BadgeStyler E3.3" }, sourceRevisions: SOURCE,
        package: { name: "badge-styler", version: "1.0.0", private: true, archive: "badge-styler-1.0.0.tgz", archiveSha256: "11".repeat(32), sourceFiles, members: ["LICENSE", "README.md", "package.json", "src/core/badgeRegistry.ts", "src/resources/artworkFiles.ts"] },
        toolchain: TOOLCHAIN, adapter: { sourceAndStagedHashes: adapterFiles }, assets: { count: 80, manifest: assets.map(asset => asset.record), excludedSourceEntries: [] },
        userplugins: { allowedDirectories: ["badgeStyler"], actualDirectories: ["badgeStyler"], badgeStylerRBExcluded: true, validation: "passed" },
        dependency: { name: "badge-styler", kind: "devDependency", specifier: "file:../badge-styler-1.0.0.tgz", lockfileSha256: "22".repeat(32), lockfileValidation: { validated: true, dependency: "badge-styler", specifier: "file:../badge-styler-1.0.0.tgz", packageKey: "badge-styler@1.0.0" } }
    };
    const rendererHash = "33".repeat(32);
    const pluginPaths = ["src/userplugins/badgeStyler/index.ts", "src/userplugins/badgeStyler/settings.ts", "src/userplugins/badgeStyler/assets.ts"];
    const build = {
        schemaVersion: 1, runId: RUN, validationId: VALIDATION, workspaceIdentity: { path: staging.workspaceIdentity.path, owner: "BadgeStyler E3.3", filesystem: { dev: "1", ino: "2" } }, sourceRevisions: SOURCE,
        originalSourceHashes: { "scripts/build/build.mjs": "44".repeat(32), "scripts/build/common.mjs": "55".repeat(32) },
        restorationHashes: { "scripts/build/build.mjs": "44".repeat(32), "scripts/build/common.mjs": "55".repeat(32) }, toolchain: TOOLCHAIN,
        scanner: { kind: "discordDesktop", entries: [{ name: "badgeStyler", type: "directory", targetSuffix: null, decision: "included", generatedImport: { variable: "badgeStyler", specifier: "./userplugins/badgeStyler" }, generatedMapEntry: "[badgeStyler.name]:badgeStyler", metadata: { folderName: "src/userplugins/badgeStyler", userPlugin: true } }] },
        assets: { count: 80, records: assets.map(asset => ({ filename: asset.filename, importUri: `file://./assets/${asset.filename}?base64`, resolvedPath: `C:\\fixture\\workspace\\equicord\\src\\userplugins\\badgeStyler\\assets\\${asset.filename}`, sourceByteLength: 1, decodedByteLength: 1, sourceSha256: asset.assetHash, decodedSha256: asset.assetHash, decodedMatchesSource: true, emittedBase64Length: 4, emittedBase64Sha256: "12".repeat(32), metafileInput: `file-uri:file://./assets/${asset.filename}?base64`, bytesInOutput: 1, bundleLiteralPresent: true })) },
        renderer: { entryPoint: "src/Vencord.ts", output: "dist/desktop/renderer.js", byteLength: 100, sha256: rendererHash, inputContributions: Object.fromEntries(pluginPaths.map(filename => [filename, 1])), assetInputs: assets.map(asset => ({ filename: asset.filename, input: `file-uri:file://./assets/${asset.filename}?base64`, bytesInOutput: 1 })), metafile: {} },
        desktopAsar: { path: "dist/desktop.asar", byteLength: 200, sha256: "66".repeat(32), rendererEntry: "renderer.js", rendererByteLength: 100, rendererSha256: rendererHash, rendererMatchesBuild: true },
        build: { command: ["pnpm", "build", "--standalone"], exitStatus: 0, launchError: null, stdout: { byteLength: 0, sha256: "77".repeat(32) }, stderr: { byteLength: 0, sha256: "88".repeat(32) } },
        validation: { passed: true, failures: [] }
    };
    const packaging = {
        schemaVersion: 1, runId: PACKAGE_RUN, status: "succeeded", exitStatus: 0, sourceRevisions: SOURCE,
        sourceEvidence: { stagingRunId: RUN, buildValidationId: VALIDATION }, tool: { name: "fixture-packager", version: "1.2.3" },
        output: { path: "Fixture-Installer.exe", fileName: "Fixture-Installer.exe", byteLength: installerSize, sha256: installerHash },
        embeddedPayloadManifestSha256: embeddedHash
    };
    const bytes = { staging: json(staging), buildValidation: json(build), installerPackaging: json(packaging) };
    return {
        bytes,
        identities: {
            staging: { sha256: hash(bytes.staging) },
            buildValidation: { sha256: hash(bytes.buildValidation), validationId: VALIDATION },
            installerPackaging: { sha256: hash(bytes.installerPackaging) }
        }
    };
}

async function fixture(t) {
    const directory = await mkdtemp(path.join(os.tmpdir(), "badgestyler-release-manifest-create-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const artifactRoot = path.join(directory, "artifacts"); await mkdir(artifactRoot);
    const evidence = makeEvidence("00".repeat(32), hash(INSTALLER), INSTALLER.length);
    const embeddedBytes = json(payloadManifest(hash(evidence.bytes.staging), hash(evidence.bytes.buildValidation)));
    const installerBytes = Buffer.concat([INSTALLER, embeddedBytes]);
    const packaging = JSON.parse(evidence.bytes.installerPackaging.toString("utf8"));
    packaging.embeddedPayloadManifestSha256 = hash(embeddedBytes);
    packaging.output.byteLength = installerBytes.length;
    packaging.output.sha256 = hash(installerBytes);
    evidence.bytes.installerPackaging = json(packaging);
    evidence.identities.installerPackaging.sha256 = hash(evidence.bytes.installerPackaging);
    const installerPath = path.join(artifactRoot, "Fixture-Installer.exe"); await writeFile(installerPath, installerBytes);
    const input = {
        artifactRoot, installerPath,
        artifactAllowlist: [{ filename: "Fixture-Installer.exe", type: "windows-installer-executable", maximumByteLength: 1024 * 1024 }],
        compatibilityPolicy: compatibilityPolicy(), releaseIdentity: { releaseVersion: "1.0.0", releaseCandidateId: "fixture-rc.1" },
        expectedEvidenceIdentities: evidence.identities, evidenceBytes: evidence.bytes,
        embeddedManifestExtractor: async artifact => artifact.readAt(INSTALLER.length, embeddedBytes.length)
    };
    return { ...input, directory, embeddedBytes, installerBytes };
}

test("creates a deterministic final manifest from validated evidence and measured installer bytes", async t => {
    const value = await fixture(t);
    const first = await createFinalReleaseManifest(value);
    const second = await createFinalReleaseManifest(value);
    assert.deepEqual(first.manifestBytes, second.manifestBytes);
    assert.equal(first.manifest.schemaVersion, 1);
    assert.equal(first.manifest.product, "badge-styler");
    assert.deepEqual(Object.keys(first.manifest), ["schemaVersion", "product", "releaseVersion", "releaseCandidateId", "targetPlatform", "windowsCompatibility", "sourceRevisions", "embeddedPayloadManifest", "artifacts", "provenance"]);
    assert.equal(first.manifest.releaseVersion, "1.0.0");
    assert.equal(first.manifest.releaseCandidateId, "fixture-rc.1");
    assert.equal(first.manifest.targetPlatform, "windows-x64");
    assert.equal(first.manifest.artifacts.length, 1);
    assert.equal(first.manifest.artifacts[0].path, "Fixture-Installer.exe");
    assert.equal(first.manifest.artifacts[0].sha256, hash(value.installerBytes));
    assert.equal(first.manifest.embeddedPayloadManifest.sha256, hash(value.embeddedBytes));
    assert.equal(Object.hasOwn(first.manifest, "sha256"), false);
    assert.equal(first.manifest.windowsCompatibility.testedConfigurations[0].method, "user-observed");
    assert.equal(first.manifest.windowsCompatibility.testedConfigurations[0].scope, "component-handoff");
    assert.equal(first.manifest.windowsCompatibility.testedConfigurations[0].environment.edition, "IoT Enterprise LTSC");
});

test("creator requires independently supplied evidence identities", async t => {
    const value = await fixture(t);
    const identities = structuredClone(value.expectedEvidenceIdentities);
    identities.staging.sha256 = "00".repeat(32);
    await assert.rejects(createFinalReleaseManifest({ ...value, expectedEvidenceIdentities: identities }), /independent expected identity/);
});

test("creator rejects failed, malformed or incomplete packaging evidence", async t => {
    const cases = [
        evidence => ({ ...evidence, status: "failed" }),
        evidence => ({ ...evidence, output: { ...evidence.output, sha256: "00".repeat(32) } }),
        evidence => { const clone = { ...evidence }; delete clone.sourceEvidence; return clone; }
    ];
    for (const mutate of cases) {
        const value = await fixture(t);
        const parsed = JSON.parse(value.evidenceBytes.installerPackaging.toString("utf8"));
        const alteredBytes = json(mutate(parsed));
        const bytes = { ...value.evidenceBytes, installerPackaging: alteredBytes };
        const identities = { ...value.expectedEvidenceIdentities, installerPackaging: { sha256: hash(alteredBytes) } };
        await assert.rejects(createFinalReleaseManifest({ ...value, evidenceBytes: bytes, expectedEvidenceIdentities: identities }), /Installer-packaging evidence|Packaging evidence|exactly/);
    }
});

test("creator rejects evidence that identifies a different installer output", async t => {
    const value = await fixture(t);
    const parsed = JSON.parse(value.evidenceBytes.installerPackaging.toString("utf8"));
    parsed.output.fileName = "Other.exe"; parsed.output.path = "Other.exe";
    const bytes = { ...value.evidenceBytes, installerPackaging: json(parsed) };
    const identities = { ...value.expectedEvidenceIdentities, installerPackaging: { sha256: hash(bytes.installerPackaging) } };
    await assert.rejects(createFinalReleaseManifest({ ...value, evidenceBytes: bytes, expectedEvidenceIdentities: identities }), /actual allowlisted installer output/);
});

test("creator requires the embedded-manifest adapter and leaves installer bytes unchanged", async t => {
    const value = await fixture(t);
    await assert.rejects(createFinalReleaseManifest({ ...value, embeddedManifestExtractor: undefined }), /adapter is required/);
    assert.deepEqual(await readFile(value.installerPath), value.installerBytes);
});
