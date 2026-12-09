import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { verifyFinalReleaseManifest } from "../../scripts/release/verifyReleaseManifest.mjs";

const RUN = "a1b2c3d4-e5f6-4789-8abc-0123456789ab";
const VALIDATION = "b1b2c3d4-e5f6-4789-8abc-0123456789ab";
const PACK_RUN = "c1b2c3d4-e5f6-4789-8abc-0123456789ab";
const SOURCE = { badgeStyler: "a1".repeat(20), equicord: "b2".repeat(20) };
const TOOLCHAIN = { node: "26.14.0", npm: "11.21.3", pnpm: "12.18.0" };
const FILENAME = "Fixture-Installer.exe";

function hash(bytes) { return createHash("sha256").update(bytes).digest("hex"); }
function bytes(value) { return Buffer.from(JSON.stringify(value)); }

function compatibility() {
    return {
        supportedConfigurations: [{ family: "Windows 11", edition: "Fixture Edition", release: "Fixture Release", buildRange: { minimum: { build: 1, updateRevision: 0 }, maximum: { build: 10, updateRevision: 9 } } }],
        testedConfigurations: [{ environment: { family: "Windows 10", edition: "IoT Enterprise LTSC", release: "2021", build: { build: 19044, updateRevision: 7725 } }, method: "user-observed", scope: "component-handoff", result: "passed", evidenceId: "M1 Canary Strategy A handoff" }]
    };
}

function makeEvidence(embeddedSha, installerBytes) {
    const assets = Array.from({ length: 80 }, (_, index) => {
        const filename = `asset-${String(index).padStart(2, "0")}.png`;
        const sha256 = hash(Buffer.from(filename));
        return { filename, sha256, staged: { path: `assets/${filename}`, sha256, stagedSha256: sha256 } };
    });
    const sourceFiles = Object.fromEntries(["src/core/badgeRegistry.ts", "src/resources/artworkFiles.ts"].map((filename, index) => [filename, { sourceSha256: `${index + 1}`.repeat(64), archiveSha256: `${index + 1}`.repeat(64) }]));
    const adapterFiles = ["index.ts", "settings.ts", "assets.ts"].map((filename, index) => ({ path: `src/adapters/equicord/${filename}`, sha256: `${index + 3}`.repeat(64), stagedSha256: `${index + 3}`.repeat(64) }));
    const staging = {
        schemaVersion: 1, runId: RUN, workspaceIdentity: { path: "C:\\fixture\\workspace", owner: "BadgeStyler E3.3" }, sourceRevisions: SOURCE,
        package: { name: "badge-styler", version: "1.0.0", private: true, archive: "badge-styler-1.0.0.tgz", archiveSha256: "11".repeat(32), sourceFiles, members: ["LICENSE", "README.md", "package.json", "src/core/badgeRegistry.ts", "src/resources/artworkFiles.ts"] },
        toolchain: TOOLCHAIN, adapter: { sourceAndStagedHashes: adapterFiles }, assets: { count: 80, manifest: assets.map(asset => asset.staged), excludedSourceEntries: [] },
        userplugins: { allowedDirectories: ["badgeStyler"], actualDirectories: ["badgeStyler"], badgeStylerRBExcluded: true, validation: "passed" },
        dependency: { name: "badge-styler", kind: "devDependency", specifier: "file:../badge-styler-1.0.0.tgz", lockfileSha256: "22".repeat(32), lockfileValidation: { validated: true, dependency: "badge-styler", specifier: "file:../badge-styler-1.0.0.tgz", packageKey: "badge-styler@1.0.0" } }
    };
    const rendererSha = "33".repeat(32);
    const build = {
        schemaVersion: 1, runId: RUN, validationId: VALIDATION, workspaceIdentity: { path: staging.workspaceIdentity.path, owner: "BadgeStyler E3.3", filesystem: { dev: "1", ino: "2" } }, sourceRevisions: SOURCE,
        originalSourceHashes: { "scripts/build/build.mjs": "44".repeat(32), "scripts/build/common.mjs": "55".repeat(32) }, restorationHashes: { "scripts/build/build.mjs": "44".repeat(32), "scripts/build/common.mjs": "55".repeat(32) }, toolchain: TOOLCHAIN,
        scanner: { kind: "discordDesktop", entries: [{ name: "badgeStyler", type: "directory", targetSuffix: null, decision: "included", generatedImport: { variable: "badgeStyler", specifier: "./userplugins/badgeStyler" }, generatedMapEntry: "[badgeStyler.name]:badgeStyler", metadata: { folderName: "src/userplugins/badgeStyler", userPlugin: true } }] },
        assets: { count: 80, records: assets.map(asset => ({ filename: asset.filename, importUri: `file://./assets/${asset.filename}?base64`, resolvedPath: `C:\\fixture\\workspace\\equicord\\src\\userplugins\\badgeStyler\\assets\\${asset.filename}`, sourceByteLength: 1, decodedByteLength: 1, sourceSha256: asset.sha256, decodedSha256: asset.sha256, decodedMatchesSource: true, emittedBase64Length: 4, emittedBase64Sha256: "12".repeat(32), metafileInput: `file-uri:file://./assets/${asset.filename}?base64`, bytesInOutput: 1, bundleLiteralPresent: true })) },
        renderer: { entryPoint: "src/Vencord.ts", output: "dist/desktop/renderer.js", byteLength: 100, sha256: rendererSha, inputContributions: Object.fromEntries(["src/userplugins/badgeStyler/index.ts", "src/userplugins/badgeStyler/settings.ts", "src/userplugins/badgeStyler/assets.ts"].map(filename => [filename, 1])), assetInputs: assets.map(asset => ({ filename: asset.filename, input: `file-uri:file://./assets/${asset.filename}?base64`, bytesInOutput: 1 })), metafile: {} },
        desktopAsar: { path: "dist/desktop.asar", byteLength: 200, sha256: "66".repeat(32), rendererEntry: "renderer.js", rendererByteLength: 100, rendererSha256: rendererSha, rendererMatchesBuild: true },
        build: { command: ["pnpm", "build", "--standalone"], exitStatus: 0, launchError: null, stdout: { byteLength: 0, sha256: "77".repeat(32) }, stderr: { byteLength: 0, sha256: "88".repeat(32) } },
        validation: { passed: true, failures: [] }
    };
    const stageBytes = bytes(staging); const buildBytes = bytes(build);
    const packaging = {
        schemaVersion: 1, runId: PACK_RUN, status: "succeeded", exitStatus: 0, sourceRevisions: SOURCE,
        sourceEvidence: { stagingRunId: RUN, buildValidationId: VALIDATION }, tool: { name: "fixture-packager", version: "1.2.3" },
        output: { path: FILENAME, fileName: FILENAME, byteLength: installerBytes.length, sha256: hash(installerBytes) }, embeddedPayloadManifestSha256: embeddedSha
    };
    const packagingBytes = bytes(packaging);
    return {
        evidenceBytes: { staging: stageBytes, buildValidation: buildBytes, installerPackaging: packagingBytes },
        expectedEvidenceIdentities: {
            staging: { sha256: hash(stageBytes) }, buildValidation: { sha256: hash(buildBytes), validationId: VALIDATION }, installerPackaging: { sha256: hash(packagingBytes) }
        },
        payloadEvidence: { staging: hash(stageBytes), buildValidation: hash(buildBytes) }
    };
}

function payloadManifest(evidence) {
    return {
        schemaVersion: 2, product: "badge-styler", releaseVersion: "1.0.0", targetPlatform: "windows-x64", sourceRevisions: SOURCE,
        equilotl: { version: "2.3.1", payloadFile: "EquilotlCli.exe" },
        payloadFiles: [
            { path: "EquilotlCli.exe", type: "regular-file", byteLength: 1, sha256: "99".repeat(32) },
            { path: "desktop.asar", type: "regular-file", byteLength: 200, sha256: "66".repeat(32) }
        ],
        build: { command: ["pnpm", "build", "--standalone"], exitStatus: 0, toolchain: TOOLCHAIN, artworkCount: 80, renderer: { path: "dist/desktop/renderer.js", byteLength: 100, sha256: "33".repeat(32) } },
        evidence: { staging: { runId: RUN, manifestSha256: evidence.staging }, buildValidation: { runId: RUN, validationId: VALIDATION, evidenceSha256: evidence.buildValidation } }
    };
}

async function fixture(t) {
    const temp = await mkdtemp(path.join(os.tmpdir(), "badgestyler-release-manifest-verify-"));
    t.after(() => rm(temp, { recursive: true, force: true }));
    const artifactRoot = path.join(temp, "artifact-root"); await mkdir(artifactRoot);
    const payloadBytes = bytes(payloadManifest({ staging: "00".repeat(32), buildValidation: "00".repeat(32) }));
    const installerBytes = Buffer.concat([Buffer.from("fixture exe bytes:"), payloadBytes]);
    const installerPath = path.join(artifactRoot, FILENAME); await writeFile(installerPath, installerBytes);
    const evidence = makeEvidence(hash(payloadBytes), installerBytes);
    const embeddedBytes = bytes(payloadManifest(evidence.payloadEvidence));
    const correctedInstaller = Buffer.concat([Buffer.from("fixture exe bytes:"), embeddedBytes]);
    await writeFile(installerPath, correctedInstaller);
    const pack = JSON.parse(evidence.evidenceBytes.installerPackaging.toString("utf8"));
    pack.output.byteLength = correctedInstaller.length; pack.output.sha256 = hash(correctedInstaller); pack.embeddedPayloadManifestSha256 = hash(embeddedBytes);
    evidence.evidenceBytes.installerPackaging = bytes(pack);
    evidence.expectedEvidenceIdentities.installerPackaging.sha256 = hash(evidence.evidenceBytes.installerPackaging);
    const adapterOffset = Buffer.byteLength("fixture exe bytes:");
    const manifest = {
        schemaVersion: 1, product: "badge-styler", releaseVersion: "1.0.0", releaseCandidateId: "fixture-rc.1", targetPlatform: "windows-x64",
        windowsCompatibility: compatibility(), sourceRevisions: SOURCE,
        embeddedPayloadManifest: { schemaVersion: 2, sha256: hash(embeddedBytes) },
        artifacts: [{ path: FILENAME, type: "windows-installer-executable", byteLength: correctedInstaller.length, sha256: hash(correctedInstaller) }],
        provenance: {
            build: { command: ["pnpm", "build", "--standalone"], toolchain: TOOLCHAIN },
            packaging: { runId: PACK_RUN, evidenceSha256: evidence.expectedEvidenceIdentities.installerPackaging.sha256, tool: { name: "fixture-packager", version: "1.2.3" } },
            evidence: {
                staging: { runId: RUN, sha256: evidence.expectedEvidenceIdentities.staging.sha256 },
                buildValidation: { runId: RUN, validationId: VALIDATION, sha256: evidence.expectedEvidenceIdentities.buildValidation.sha256 }
            }
        }
    };
    const params = {
        artifactRoot, manifestBytes: bytes(manifest), artifactAllowlist: [{ filename: FILENAME, type: "windows-installer-executable", maximumByteLength: 1024 * 1024 }],
        compatibilityPolicy: compatibility(), releaseIdentity: { releaseVersion: "1.0.0", releaseCandidateId: "fixture-rc.1" },
        expectedEvidenceIdentities: evidence.expectedEvidenceIdentities, evidenceBytes: evidence.evidenceBytes,
        embeddedManifestExtractor: async artifact => artifact.readAt(adapterOffset, embeddedBytes.length)
    };
    return { ...params, temp, installerPath, installerBytes: correctedInstaller, embeddedBytes, manifest };
}

async function replaceEmbeddedManifest(value, mutate) {
    const alteredPayload = JSON.parse(value.embeddedBytes.toString("utf8"));
    mutate(alteredPayload);
    const embeddedBytes = bytes(alteredPayload);
    const installerBytes = Buffer.concat([Buffer.from("fixture exe bytes:"), embeddedBytes]);
    await writeFile(value.installerPath, installerBytes);

    const evidenceBytes = { ...value.evidenceBytes };
    const packaging = JSON.parse(evidenceBytes.installerPackaging.toString("utf8"));
    packaging.output.byteLength = installerBytes.length;
    packaging.output.sha256 = hash(installerBytes);
    packaging.embeddedPayloadManifestSha256 = hash(embeddedBytes);
    evidenceBytes.installerPackaging = bytes(packaging);
    const expectedEvidenceIdentities = structuredClone(value.expectedEvidenceIdentities);
    expectedEvidenceIdentities.installerPackaging.sha256 = hash(evidenceBytes.installerPackaging);

    const manifest = structuredClone(value.manifest);
    manifest.embeddedPayloadManifest.sha256 = hash(embeddedBytes);
    manifest.artifacts[0].byteLength = installerBytes.length;
    manifest.artifacts[0].sha256 = hash(installerBytes);
    manifest.provenance.packaging.evidenceSha256 = expectedEvidenceIdentities.installerPackaging.sha256;
    return {
        ...value,
        installerBytes,
        embeddedBytes,
        evidenceBytes,
        expectedEvidenceIdentities,
        manifest,
        manifestBytes: bytes(manifest),
        embeddedManifestExtractor: async artifact => artifact.readAt(Buffer.byteLength("fixture exe bytes:"), embeddedBytes.length)
    };
}

test("verifies a valid final manifest and reports structural integrity only", async t => {
    const value = await fixture(t);
    const result = await verifyFinalReleaseManifest(value);
    assert.equal(result.verification.structure, "passed");
    assert.equal(result.verification.authenticated, false);
    assert.equal(result.verification.installationReady, false);
    assert.equal(result.embeddedPayloadManifest.sha256, hash(value.embeddedBytes));
});

test("rejects duplicate and escaped-equivalent final manifest keys", async t => {
    const value = await fixture(t);
    const raw = value.manifestBytes.toString("utf8");
    for (const altered of [
        raw.replace('{"schemaVersion":1,', '{"schemaVersion":1,"schemaVersion":1,'),
        raw.replace('{"schemaVersion":1,', '{"schemaVersion":1,"schema\\u0056ersion":1,')
    ]) await assert.rejects(verifyFinalReleaseManifest({ ...value, manifestBytes: Buffer.from(altered) }), /duplicate object key/);
});

test("rejects unsupported schema, unknown fields and invalid artifact paths", async t => {
    const value = await fixture(t);
    const cases = [
        manifest => ({ ...manifest, schemaVersion: 2 }),
        manifest => ({ ...manifest, extra: true }),
        manifest => ({ ...manifest, artifacts: [{ ...manifest.artifacts[0], path: "../Fixture-Installer.exe" }] })
    ];
    for (const mutate of cases) await assert.rejects(verifyFinalReleaseManifest({ ...value, manifestBytes: bytes(mutate(value.manifest)) }));
});

test("rejects independently expected evidence digest mismatch and failed packaging evidence", async t => {
    const value = await fixture(t);
    const identities = structuredClone(value.expectedEvidenceIdentities);
    identities.staging.sha256 = "00".repeat(32);
    await assert.rejects(verifyFinalReleaseManifest({ ...value, expectedEvidenceIdentities: identities }), /independent expected identity/);
    const badPack = JSON.parse(value.evidenceBytes.installerPackaging.toString("utf8")); badPack.status = "failed";
    const packBytes = bytes(badPack);
    const nextIds = { ...value.expectedEvidenceIdentities, installerPackaging: { sha256: hash(packBytes) } };
    await assert.rejects(verifyFinalReleaseManifest({ ...value, evidenceBytes: { ...value.evidenceBytes, installerPackaging: packBytes }, expectedEvidenceIdentities: nextIds }), /failed or unsupported/);
});

test("rejects duplicate-key, incomplete and source-mismatched evidence bytes", async t => {
    const value = await fixture(t);
    const duplicateStage = Buffer.from(value.evidenceBytes.staging.toString("utf8").replace('{"schemaVersion":1,', '{"schemaVersion":1,"schemaVersion":1,'));
    const duplicateIds = structuredClone(value.expectedEvidenceIdentities);
    duplicateIds.staging.sha256 = hash(duplicateStage);
    await assert.rejects(verifyFinalReleaseManifest({ ...value, evidenceBytes: { ...value.evidenceBytes, staging: duplicateStage }, expectedEvidenceIdentities: duplicateIds }), /duplicate object key/);

    const incompleteStageObject = JSON.parse(value.evidenceBytes.staging.toString("utf8"));
    delete incompleteStageObject.adapter;
    const incompleteStage = bytes(incompleteStageObject);
    const incompleteIds = structuredClone(value.expectedEvidenceIdentities);
    incompleteIds.staging.sha256 = hash(incompleteStage);
    await assert.rejects(verifyFinalReleaseManifest({ ...value, evidenceBytes: { ...value.evidenceBytes, staging: incompleteStage }, expectedEvidenceIdentities: incompleteIds }), /Staging evidence must contain exactly/);

    const differentBuildObject = JSON.parse(value.evidenceBytes.buildValidation.toString("utf8"));
    differentBuildObject.sourceRevisions.badgeStyler = "c3".repeat(20);
    const differentBuild = bytes(differentBuildObject);
    const differentIds = structuredClone(value.expectedEvidenceIdentities);
    differentIds.buildValidation.sha256 = hash(differentBuild);
    await assert.rejects(verifyFinalReleaseManifest({ ...value, evidenceBytes: { ...value.evidenceBytes, buildValidation: differentBuild }, expectedEvidenceIdentities: differentIds }), /source revisions differ/);
});

test("binds the expected validation ID to the build-validation evidence bytes", async t => {
    const value = await fixture(t);
    const valid = await verifyFinalReleaseManifest(value);
    assert.equal(valid.evidence.buildValidationSha256, value.expectedEvidenceIdentities.buildValidation.sha256);

    const missingId = JSON.parse(value.evidenceBytes.buildValidation.toString("utf8"));
    delete missingId.validationId;
    const missingBytes = bytes(missingId);
    const missingIdentities = structuredClone(value.expectedEvidenceIdentities);
    missingIdentities.buildValidation.sha256 = hash(missingBytes);
    await assert.rejects(verifyFinalReleaseManifest({ ...value, evidenceBytes: { ...value.evidenceBytes, buildValidation: missingBytes }, expectedEvidenceIdentities: missingIdentities }), /Build-validation evidence must contain exactly/);

    const mismatchedId = JSON.parse(value.evidenceBytes.buildValidation.toString("utf8"));
    mismatchedId.validationId = "d1b2c3d4-e5f6-4789-8abc-0123456789ab";
    const mismatchedBytes = bytes(mismatchedId);
    const mismatchedIdentities = structuredClone(value.expectedEvidenceIdentities);
    mismatchedIdentities.buildValidation.sha256 = hash(mismatchedBytes);
    await assert.rejects(verifyFinalReleaseManifest({ ...value, evidenceBytes: { ...value.evidenceBytes, buildValidation: mismatchedBytes }, expectedEvidenceIdentities: mismatchedIdentities }), /differs from the independently expected validation ID/);

    const malformedId = JSON.parse(value.evidenceBytes.buildValidation.toString("utf8"));
    malformedId.validationId = "not-a-uuid";
    const malformedBytes = bytes(malformedId);
    const malformedIdentities = structuredClone(value.expectedEvidenceIdentities);
    malformedIdentities.buildValidation.sha256 = hash(malformedBytes);
    await assert.rejects(verifyFinalReleaseManifest({ ...value, evidenceBytes: { ...value.evidenceBytes, buildValidation: malformedBytes }, expectedEvidenceIdentities: malformedIdentities }), /validationId must be a UUID/);
});

test("rejects incomplete or different-output packaging evidence", async t => {
    const value = await fixture(t);
    for (const alter of [
        pack => { delete pack.sourceEvidence; },
        pack => { pack.output.fileName = "Other.exe"; pack.output.path = "Other.exe"; },
        pack => { pack.output.sha256 = "00".repeat(32); },
        pack => { pack.embeddedPayloadManifestSha256 = "00".repeat(32); }
    ]) {
        const pack = JSON.parse(value.evidenceBytes.installerPackaging.toString("utf8")); alter(pack);
        const packBytes = bytes(pack);
        const ids = { ...value.expectedEvidenceIdentities, installerPackaging: { sha256: hash(packBytes) } };
        await assert.rejects(verifyFinalReleaseManifest({ ...value, evidenceBytes: { ...value.evidenceBytes, installerPackaging: packBytes }, expectedEvidenceIdentities: ids }));
    }
});

test("uses external compatibility policy and artifact allowlist rather than manifest declarations", async t => {
    const value = await fixture(t);
    const policy = structuredClone(value.compatibilityPolicy);
    policy.supportedConfigurations[0].edition = "Different Edition";
    await assert.rejects(verifyFinalReleaseManifest({ ...value, compatibilityPolicy: policy }), /independent approved policy/);
    const allow = [{ ...value.artifactAllowlist[0], filename: "Other.exe" }];
    await assert.rejects(verifyFinalReleaseManifest({ ...value, artifactAllowlist: allow }), /external allowlist/);
});

test("keeps the historical M1 Windows 10 observation classified as a handoff test", async t => {
    const value = await fixture(t);
    const policy = structuredClone(value.compatibilityPolicy);
    policy.testedConfigurations = [];
    await assert.rejects(verifyFinalReleaseManifest({ ...value, compatibilityPolicy: policy }), /retain the single M1/);
    policy.testedConfigurations = structuredClone(value.compatibilityPolicy.testedConfigurations);
    policy.testedConfigurations[0].method = "automated";
    await assert.rejects(verifyFinalReleaseManifest({ ...value, compatibilityPolicy: policy }), /M1 Windows 10 IoT LTSC observation/);
    policy.testedConfigurations[0].method = "user-observed";
    policy.testedConfigurations[0].scope = "completed-installer";
    await assert.rejects(verifyFinalReleaseManifest({ ...value, compatibilityPolicy: policy }), /M1 Windows 10 IoT LTSC observation/);
});

test("resolves artifact names against explicit artifactRoot, not the current working directory", async t => {
    const value = await fixture(t);
    const cwd = process.cwd(); const decoyDirectory = path.join(value.temp, "cwd"); await mkdir(decoyDirectory);
    await writeFile(path.join(decoyDirectory, FILENAME), "decoy");
    try {
        process.chdir(decoyDirectory);
        const result = await verifyFinalReleaseManifest(value);
        assert.equal(result.installer.sha256, hash(value.installerBytes));
    } finally { process.chdir(cwd); }
});

test("rejects unexpected files, missing artifacts and mismatched artifact bytes", async t => {
    const value = await fixture(t);
    await writeFile(path.join(value.artifactRoot, "extra.exe"), "extra");
    await assert.rejects(verifyFinalReleaseManifest(value), /exactly the externally allowlisted installer/);
    await rm(path.join(value.artifactRoot, "extra.exe"));
    await rm(value.installerPath);
    await assert.rejects(verifyFinalReleaseManifest(value));
});

test("rejects an installer that exceeds the external artifact size limit", async t => {
    const value = await fixture(t);
    const allowlist = [{ ...value.artifactAllowlist[0], maximumByteLength: 8 }];
    await assert.rejects(verifyFinalReleaseManifest({ ...value, artifactAllowlist: allowlist }), /exceeds the externally approved size limit/);
});

test("rejects loose manifest substitution and manifest digest mismatch", async t => {
    const value = await fixture(t);
    const loosePath = path.join(value.artifactRoot, "payload-manifest.json");
    await writeFile(loosePath, value.embeddedBytes);
    await assert.rejects(verifyFinalReleaseManifest(value), /exactly the externally allowlisted installer/);
    await rm(loosePath);
    const wrong = Buffer.from("unrelated manifest");
    await assert.rejects(verifyFinalReleaseManifest({ ...value, embeddedManifestExtractor: async () => wrong }), /digest differs/);
});

test("rejects invalid nested embedded payload and build fields with matching digests and evidence references", async t => {
    const mutations = [
        payload => { payload.equilotl.payloadFile = "Other.exe"; },
        payload => { payload.build.unexpected = true; },
        payload => { payload.payloadFiles[0].byteLength = -1; },
        payload => { payload.payloadFiles[1].sha256 = "ab".repeat(32); }
    ];
    for (const mutate of mutations) {
        const value = await fixture(t);
        const corrected = await replaceEmbeddedManifest(value, mutate);
        await assert.rejects(verifyFinalReleaseManifest(corrected), /Embedded/);
    }
});

test("rejects an additional artifact-root file introduced during extraction", async t => {
    const value = await fixture(t);
    const extraPath = path.join(value.artifactRoot, "unexpected.txt");
    await assert.rejects(verifyFinalReleaseManifest({
        ...value,
        embeddedManifestExtractor: async artifact => {
            await writeFile(extraPath, "unexpected");
            return artifact.readAt(Buffer.byteLength("fixture exe bytes:"), value.embeddedBytes.length);
        }
    }), /artifactRoot contents changed during embedded-manifest extraction/);
    assert.equal(await readFile(extraPath, "utf8"), "unexpected");
});

test("adapter receives the measured artifact source and replacement during extraction is rejected", async t => {
    const value = await fixture(t);
    let observed;
    const adapter = async artifact => {
        observed = { path: artifact.path, byteLength: artifact.byteLength, sha256: artifact.sha256, bytes: artifact.readAt(0, artifact.byteLength) };
        return artifact.readAt(Buffer.byteLength("fixture exe bytes:"), value.embeddedBytes.length);
    };
    await verifyFinalReleaseManifest({ ...value, embeddedManifestExtractor: adapter });
    assert.equal(observed.path, FILENAME);
    assert.equal(observed.byteLength, value.installerBytes.length);
    assert.equal(observed.sha256, hash(value.installerBytes));
    assert.deepEqual(observed.bytes, value.installerBytes);

    await assert.rejects(verifyFinalReleaseManifest({
        ...value,
        embeddedManifestExtractor: async artifact => {
            await writeFile(value.installerPath, Buffer.from("replaced"));
            return artifact.readAt(Buffer.byteLength("fixture exe bytes:"), value.embeddedBytes.length);
        }
    }), /changed during embedded-manifest extraction/);
});

test("rejects a symlinked artifact root where supported", async t => {
    const value = await fixture(t);
    const alias = path.join(value.temp, "artifact-alias");
    try { await symlink(value.artifactRoot, alias, "junction"); }
    catch (error) {
        if (process.platform === "win32" && ["EPERM", "EACCES", "ENOTSUP"].includes(error.code)) { t.skip(`Directory link unavailable: ${error.code}`); return; }
        throw error;
    }
    await assert.rejects(verifyFinalReleaseManifest({ ...value, artifactRoot: alias }), /canonical real directory/);
});
