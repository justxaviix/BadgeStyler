import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";

import { createOwnedWorkspace, sha256 } from "../../scripts/release/staging.mjs";
import {
    assemblePayload,
    EQUILOTL_FILENAME,
    EQUILOTL_PLATFORM,
    EQUILOTL_SHA256,
    EQUILOTL_VERSION,
    parseAssemblyArgs
} from "../../scripts/release/assemblePayload.mjs";

const BADGE_SHA = "a1".repeat(20);
const EQUICORD_SHA = "b2".repeat(20);
const ROOT_HASHES = {
    "scripts/build/build.mjs": "c3".repeat(32),
    "scripts/build/common.mjs": "d4".repeat(32)
};
const PACKAGE_VERSION = "1.0.0";
const PACKAGE_NAME = "badge-styler";

function digest(bytes) {
    return createHash("sha256").update(bytes).digest("hex");
}

function asBytes(value) {
    return Buffer.from(value, "utf8");
}

function tarEntry(name, contents) {
    const body = Buffer.from(contents);
    const header = Buffer.alloc(512);
    header.write(name, 0, 100, "utf8");
    header.write(`${0o644 .toString(8).padStart(7, "0")}\0`, 100, 8, "ascii");
    header.write(`${(0).toString(8).padStart(7, "0")}\0`, 108, 8, "ascii");
    header.write(`${(0).toString(8).padStart(7, "0")}\0`, 116, 8, "ascii");
    header.write(`${body.length.toString(8).padStart(11, "0")}\0`, 124, 12, "ascii");
    header.write(`${(0).toString(8).padStart(11, "0")}\0`, 136, 12, "ascii");
    header.fill(0x20, 148, 156);
    header[156] = "0".charCodeAt(0);
    header.write("ustar\0", 257, 6, "ascii");
    header.write("00", 263, 2, "ascii");
    const checksum = header.reduce((sum, byte) => sum + byte, 0);
    header.write(`${checksum.toString(8).padStart(6, "0")}\0 `, 148, 8, "ascii");
    const paddedBody = Buffer.alloc(Math.ceil(body.length / 512) * 512);
    body.copy(paddedBody);
    return Buffer.concat([header, paddedBody]);
}

function packageArchive(entries) {
    return gzipSync(Buffer.concat([
        ...Object.entries(entries).map(([filename, contents]) => tarEntry(`package/${filename}`, contents)),
        Buffer.alloc(1024)
    ]));
}

function makeArtworkSource() {
    const categories = [];
    const imports = [];
    for (let category = 0; category < 4; category++) {
        const tiers = [];
        for (let tier = 0; tier < 10; tier++) {
            const mini = `category-${category}-tier-${tier}-mini.png`;
            const tooltip = `category-${category}-tier-${tier}-tooltip.svg`;
            tiers.push(`tier${tier}: { mini: "${mini}", tooltip: "${tooltip}" }`);
            imports.push(`import image${category}_${tier} from "file://./assets/${mini}?base64";`);
            imports.push(`import tooltip${category}_${tier} from "file://./assets/${tooltip}?base64";`);
        }
        categories.push(`category${category}: { ${tiers.join(", ")} }`);
    }
    return {
        resourceSource: `export const BADGE_ARTWORK_FILES = { ${categories.join(", ")} } as const;\n`,
        adapterSource: `${imports.join("\n")}\nexport const BADGE_ARTWORK_REFERENCES = {};\n`
    };
}

async function writeJson(filePath, value) {
    await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

async function fixture(t) {
    const base = await mkdtemp(path.join(os.tmpdir(), "badgestyler-payload-test-"));
    t.after(async () => rm(base, { recursive: true, force: true }));
    const workspaceOwner = await createOwnedWorkspace(base);
    const workspace = workspaceOwner.workspacePath;
    const badgeSource = path.join(workspace, "badge-styler-source");
    const equicord = path.join(workspace, "equicord");
    const plugin = path.join(equicord, "src", "userplugins", "badgeStyler");
    const stagedAssets = path.join(plugin, "assets");
    const sourceAssets = path.join(badgeSource, "assets");
    for (const directory of [
        path.join(badgeSource, "src", "core"),
        path.join(badgeSource, "src", "resources"),
        path.join(badgeSource, "src", "adapters", "equicord"),
        sourceAssets,
        path.join(equicord, "src", "userplugins"),
        stagedAssets,
        path.join(equicord, "dist", "desktop")
    ]) await mkdir(directory, { recursive: true });

    const packageManifest = {
        name: PACKAGE_NAME,
        version: PACKAGE_VERSION,
        private: true,
        files: ["src/core/badgeRegistry.ts", "src/resources/artworkFiles.ts"],
        exports: {
            "./core": "./src/core/badgeRegistry.ts",
            "./resources": "./src/resources/artworkFiles.ts"
        }
    };
    const packageLock = {
        name: PACKAGE_NAME,
        version: PACKAGE_VERSION,
        lockfileVersion: 3,
        packages: { "": { name: PACKAGE_NAME, version: PACKAGE_VERSION } }
    };
    await writeJson(path.join(badgeSource, "package.json"), packageManifest);
    await writeJson(path.join(badgeSource, "package-lock.json"), packageLock);
    await writeFile(path.join(badgeSource, "LICENSE"), "license fixture\n");
    await writeFile(path.join(badgeSource, "README.md"), "package fixture\n");
    const sourceFiles = {
        "src/core/badgeRegistry.ts": asBytes("export const BADGE_REGISTRY = {};\n"),
        "src/resources/artworkFiles.ts": null
    };
    const { resourceSource, adapterSource } = makeArtworkSource();
    sourceFiles["src/resources/artworkFiles.ts"] = asBytes(resourceSource);
    await writeFile(path.join(badgeSource, "src/core/badgeRegistry.ts"), sourceFiles["src/core/badgeRegistry.ts"]);
    await writeFile(path.join(badgeSource, "src/resources/artworkFiles.ts"), sourceFiles["src/resources/artworkFiles.ts"]);
    const adapterBytes = {
        "index.ts": asBytes("export default {};\n"),
        "settings.ts": asBytes("export const settings = {};\n"),
        "assets.ts": asBytes(adapterSource)
    };
    for (const [filename, contents] of Object.entries(adapterBytes)) {
        await writeFile(path.join(badgeSource, "src", "adapters", "equicord", filename), contents);
        await writeFile(path.join(plugin, filename), contents);
    }

    const equicordLock = "lockfileVersion: '9.0'\nimporters: {}\n";
    const packageSpecifier = `file:../${PACKAGE_NAME}-${PACKAGE_VERSION}.tgz`;
    await writeJson(path.join(equicord, "package.json"), {
        name: "equicord",
        packageManager: "pnpm@12.18.0",
        devDependencies: { [PACKAGE_NAME]: packageSpecifier }
    });
    await writeFile(path.join(equicord, "pnpm-lock.yaml"), equicordLock);
    const assetNames = [];
    for (let category = 0; category < 4; category++) {
        for (let tier = 0; tier < 10; tier++) {
            assetNames.push(`category-${category}-tier-${tier}-mini.png`, `category-${category}-tier-${tier}-tooltip.svg`);
        }
    }
    const stageAssets = [];
    const assetHashes = new Map();
    for (const filename of assetNames) {
        const contents = asBytes(`fixture asset ${filename}\n`);
        const hash = digest(contents);
        assetHashes.set(filename, hash);
        await writeFile(path.join(sourceAssets, filename), contents);
        await writeFile(path.join(stagedAssets, filename), contents);
        stageAssets.push({ path: `assets/${filename}`, sha256: hash, stagedSha256: hash });
    }
    stageAssets.sort((left, right) => left.path.localeCompare(right.path));
    const adapterEvidence = Object.entries(adapterBytes).map(([filename, contents]) => ({
        path: `src/adapters/equicord/${filename}`,
        sha256: digest(contents),
        stagedSha256: digest(contents)
    }));
    const packageSourceHashes = Object.fromEntries(Object.entries(sourceFiles).map(([file, contents]) => [file, {
        sourceSha256: digest(contents),
        archiveSha256: digest(contents)
    }]));
    const archiveBytes = packageArchive({
        "package.json": asBytes(`${JSON.stringify(packageManifest, null, 2)}\n`),
        "LICENSE": asBytes("license fixture\n"),
        "README.md": asBytes("package fixture\n"),
        ...Object.fromEntries(Object.entries(sourceFiles))
    });
    await writeFile(path.join(workspace, `${PACKAGE_NAME}-${PACKAGE_VERSION}.tgz`), archiveBytes);

    const staging = {
        schemaVersion: 1,
        runId: workspaceOwner.runId,
        workspaceIdentity: { path: workspace, owner: workspaceOwner.marker.owner },
        sourceRevisions: { badgeStyler: BADGE_SHA, equicord: EQUICORD_SHA },
        package: {
            name: PACKAGE_NAME,
            version: PACKAGE_VERSION,
            private: true,
            archive: `${PACKAGE_NAME}-${PACKAGE_VERSION}.tgz`,
            archiveSha256: digest(archiveBytes),
            sourceFiles: packageSourceHashes,
            members: ["LICENSE", "README.md", "package.json", ...Object.keys(sourceFiles)]
        },
        toolchain: { node: "26.14.0", npm: "11.21.3", pnpm: "12.18.0" },
        adapter: { sourceAndStagedHashes: adapterEvidence },
        assets: { count: assetNames.length, manifest: stageAssets, excludedSourceEntries: [] },
        userplugins: {
            allowedDirectories: ["badgeStyler"],
            actualDirectories: ["badgeStyler"],
            badgeStylerRBExcluded: true,
            validation: "passed"
        },
        dependency: {
            name: PACKAGE_NAME,
            kind: "devDependency",
            specifier: packageSpecifier,
            lockfileSha256: digest(asBytes(equicordLock)),
            lockfileValidation: { validated: true, dependency: PACKAGE_NAME, specifier: packageSpecifier }
        }
    };
    const stagingEvidencePath = path.join(workspace, "staging-manifest.json");
    await writeJson(stagingEvidencePath, staging);

    const asarBytes = asBytes("prepared desktop asar fixture\n");
    const asarPath = path.join(equicord, "dist", "desktop.asar");
    await writeFile(asarPath, asarBytes);
    const rendererBytes = asBytes("renderer bundle fixture\n");
    const rendererPath = path.join(equicord, "dist", "desktop", "renderer.js");
    await writeFile(rendererPath, rendererBytes);
    const rendererInputs = Object.fromEntries(adapterEvidence.map(item => [
        item.path.replace("src/adapters/equicord/", "src/userplugins/badgeStyler/"),
        { bytesInOutput: 101 }
    ]));
    const assetRecords = [];
    const assetInputs = [];
    for (const filename of assetNames) {
        const contents = await readFile(path.join(stagedAssets, filename));
        const encoded = contents.toString("base64");
        const importUri = `file://./assets/${filename}?base64`;
        const metafileInput = `file-uri:${importUri}`;
        const assetHash = assetHashes.get(filename);
        const emittedBytes = asBytes(encoded);
        assetRecords.push({
            importUri,
            resolvedPath: path.join(stagedAssets, filename),
            filename,
            sourceByteLength: contents.length,
            sourceSha256: assetHash,
            emittedBase64Length: emittedBytes.length,
            emittedBase64Sha256: digest(emittedBytes),
            decodedByteLength: contents.length,
            decodedSha256: assetHash,
            decodedMatchesSource: true,
            metafileInput,
            bytesInOutput: 17,
            bundleLiteralPresent: true
        });
        assetInputs.push({ filename, input: metafileInput, bytesInOutput: 17 });
        rendererInputs[metafileInput] = { bytesInOutput: 17 };
    }
    const rendererEvidence = {
        entryPoint: "src/Vencord.ts",
        output: "dist/desktop/renderer.js",
        byteLength: rendererBytes.length,
        sha256: digest(rendererBytes),
        inputContributions: Object.fromEntries(Object.keys(rendererInputs).map(key => [key, rendererInputs[key].bytesInOutput])),
        assetInputs,
        metafile: {
            inputs: {},
            outputs: {
                "dist/desktop/renderer.js": {
                    entryPoint: "src/Vencord.ts",
                    bytes: rendererBytes.length,
                    inputs: rendererInputs
                }
            }
        }
    };
    const validationId = "e5e5e5e5-e5e5-45e5-a5e5-e5e5e5e5e5e5";
    const buildEvidencePath = path.join(workspace, `build-validation-${workspaceOwner.runId}-${validationId}.json`);
    const build = {
        schemaVersion: 1,
        runId: workspaceOwner.runId,
        workspaceIdentity: {
            path: workspace,
            owner: workspaceOwner.marker.owner,
            filesystem: { dev: Number(workspaceOwner.marker.workspaceIdentity.dev), ino: Number(workspaceOwner.marker.workspaceIdentity.ino) }
        },
        sourceRevisions: { badgeStyler: BADGE_SHA, equicord: EQUICORD_SHA },
        originalSourceHashes: { ...ROOT_HASHES },
        restorationHashes: { ...ROOT_HASHES },
        toolchain: { ...staging.toolchain, configs: { userConfig: "ignored", globalConfig: "ignored" } },
        scanner: {
            kind: "discordDesktop",
            entries: [{
                name: "badgeStyler",
                type: "directory",
                targetSuffix: null,
                decision: "included",
                generatedImport: { specifier: "./userplugins/badgeStyler", variable: "badgeStyler" },
                generatedMapEntry: "[badgeStyler.name]:badgeStyler",
                metadata: { folderName: "src/userplugins/badgeStyler", userPlugin: true }
            }]
        },
        assets: { count: assetRecords.length, records: assetRecords },
        renderer: rendererEvidence,
        desktopAsar: {
            path: "dist/desktop.asar",
            byteLength: asarBytes.length,
            sha256: digest(asarBytes),
            rendererEntry: "renderer.js",
            rendererByteLength: rendererBytes.length,
            rendererSha256: digest(rendererBytes),
            rendererMatchesBuild: true
        },
        build: { command: ["pnpm", "build", "--standalone"], exitStatus: 0, stdout: { byteLength: 0, sha256: "00".repeat(32) }, stderr: { byteLength: 0, sha256: "00".repeat(32) } },
        validation: { passed: true, failures: [] }
    };
    await writeJson(buildEvidencePath, build);

    const equilotlPath = path.join(base, "EquilotlCli.exe");
    const equilotlBytes = asBytes("fixture Equilotl executable bytes\n");
    await writeFile(equilotlPath, equilotlBytes);
    const outputPath = path.join(base, "assembled-payload");
    const gitRead = async (args, cwd) => {
        if (args[0] === "rev-parse" && args[1] === "--show-toplevel") return `${cwd}\n`;
        if (args[0] === "rev-parse" && args[1] === "--verify" && args[2] === "HEAD") return `${cwd === badgeSource ? BADGE_SHA : EQUICORD_SHA}\n`;
        if (args[0] === "status") return cwd === badgeSource ? "" : " M package.json\n M pnpm-lock.yaml\n?? src/userplugins/badgeStyler/index.ts\n";
        throw new Error(`Unexpected mocked Git command: ${args.join(" ")}`);
    };
    return {
        base,
        workspace,
        staging,
        stagingEvidencePath,
        build,
        buildEvidencePath,
        asarPath,
        asarBytes,
        equilotlPath,
        equilotlBytes,
        outputPath,
        gitRead,
        args: { workspacePath: workspace, stagingEvidencePath, buildEvidencePath, desktopAsarPath: asarPath, equilotlPath, outputPath },
        expectedEquilotlSha256: digest(equilotlBytes)
    };
}

async function runAssembly(data, overrides = {}) {
    return assemblePayload(data.args, {
        expectedEquilotlSha256: data.expectedEquilotlSha256,
        gitRead: data.gitRead,
        ...overrides
    });
}

async function rewriteBuild(data, mutate) {
    const build = JSON.parse(await readFile(data.buildEvidencePath, "utf8"));
    mutate(build);
    await writeJson(data.buildEvidencePath, build);
}

async function rewriteStaging(data, mutate) {
    const staging = JSON.parse(await readFile(data.stagingEvidencePath, "utf8"));
    mutate(staging);
    await writeJson(data.stagingEvidencePath, staging);
}

test("assembles a deterministic payload from matching successful evidence", async t => {
    const data = await fixture(t);
    const before = await Promise.all([data.stagingEvidencePath, data.buildEvidencePath, data.asarPath, path.join(data.workspace, `${PACKAGE_NAME}-${PACKAGE_VERSION}.tgz`)].map(file => readFile(file)));
    const result = await runAssembly(data);
    const names = (await readdir(data.outputPath)).sort();
    assert.deepEqual(names, ["EquilotlCli.exe", "desktop.asar", "payload-manifest.json"]);
    const manifestBytes = await readFile(result.manifestPath);
    const manifest = JSON.parse(manifestBytes.toString("utf8"));
    assert.deepEqual(Object.keys(manifest), [
        "schemaVersion", "product", "releaseVersion", "targetPlatform", "sourceRevisions",
        "equilotl", "payloadFiles", "build", "evidence"
    ]);
    assert.equal(manifest.schemaVersion, 2);
    assert.equal(Object.hasOwn(manifest, "version"), false);
    assert.equal(manifest.product, "badge-styler");
    assert.equal(manifest.releaseVersion, "1.0.0");
    assert.equal(manifest.targetPlatform, "windows-x64");
    assert.deepEqual(manifest.sourceRevisions, { badgeStyler: BADGE_SHA, equicord: EQUICORD_SHA });
    assert.deepEqual(Object.keys(manifest["equilotl"]), ["version", "payloadFile"]);
    assert.deepEqual(manifest.equilotl, {
        version: "2.3.1",
        payloadFile: "EquilotlCli.exe"
    });
    assert.deepEqual(manifest.payloadFiles, [
        { path: "EquilotlCli.exe", type: "regular-file", byteLength: data.equilotlBytes.length, sha256: digest(data.equilotlBytes) },
        { path: "desktop.asar", type: "regular-file", byteLength: data.asarBytes.length, sha256: digest(data.asarBytes) }
    ]);
    assert.equal(EQUILOTL_VERSION, "2.3.1");
    assert.equal(EQUILOTL_PLATFORM, "windows-x64");
    assert.equal(EQUILOTL_FILENAME, "EquilotlCli.exe");
    assert.equal(EQUILOTL_SHA256, "c57c6c49fce6bdae351897a570611186c3aca19dcf441bb21c43f76d9f9066f5");
    assert.deepEqual(Object.keys(manifest.build), ["command", "exitStatus", "toolchain", "artworkCount", "renderer"]);
    assert.deepEqual(manifest.build, {
        command: ["pnpm", "build", "--standalone"],
        exitStatus: 0,
        toolchain: { node: "26.14.0", npm: "11.21.3", pnpm: "12.18.0" },
        artworkCount: 80,
        renderer: {
            path: "dist/desktop/renderer.js",
            byteLength: data.build.renderer.byteLength,
            sha256: data.build.renderer.sha256
        }
    });
    assert.deepEqual(Object.keys(manifest.evidence), ["staging", "buildValidation"]);
    assert.deepEqual(manifest.evidence, {
        staging: { runId: data.staging.runId, manifestSha256: digest(before[0]) },
        buildValidation: {
            runId: data.build.runId,
            validationId: "e5e5e5e5-e5e5-45e5-a5e5-e5e5e5e5e5e5",
            evidenceSha256: digest(before[1])
        }
    });
    assert.deepEqual(manifest.payloadFiles.map(file => file.path), ["EquilotlCli.exe", "desktop.asar"]);
    assert.equal(manifest.payloadFiles.every(file => file.type === "regular-file"), true);
    for (const entry of manifest.payloadFiles) {
        const bytes = await readFile(path.join(data.outputPath, entry.path));
        assert.equal(entry.byteLength, bytes.length);
        assert.equal(entry.sha256, digest(bytes));
    }
    assert.equal(manifest.payloadFiles.some(file => file.path === "payload-manifest.json"), false);
    assert.deepEqual(Object.keys(manifest.payloadFiles[0]), ["path", "type", "byteLength", "sha256"]);
    assert.deepEqual(Object.keys(manifest.payloadFiles[1]), ["path", "type", "byteLength", "sha256"]);
    assert.deepEqual(Object.keys(manifest.evidence.staging), ["runId", "manifestSha256"]);
    assert.deepEqual(Object.keys(manifest.evidence.buildValidation), ["runId", "validationId", "evidenceSha256"]);
    assert.equal(Object.hasOwn(manifest, "files"), false);
    assert.equal(Object.hasOwn(manifest["equilotl"], "sha256"), false);
    assert.equal(Object.hasOwn(manifest["equilotl"], "byteLength"), false);
    assert.equal(Object.hasOwn(manifest.build, "desktopAsar"), false);
    assert.equal(JSON.stringify(manifest).includes(data.workspace), false);
    assert.equal(names.includes(`${PACKAGE_NAME}-${PACKAGE_VERSION}.tgz`), false);
    assert.equal(names.some(name => name.toLowerCase().includes("badgestylerrb")), false);
    assert.deepEqual(await Promise.all([data.stagingEvidencePath, data.buildEvidencePath, data.asarPath, path.join(data.workspace, `${PACKAGE_NAME}-${PACKAGE_VERSION}.tgz`)].map(file => readFile(file))), before);
});

test("accepts BOM-prefixed BadgeStyler and Equicord manifests and package lock without rewriting them", async t => {
    const data = await fixture(t);
    const jsonPaths = [
        path.join(data.workspace, "badge-styler-source", "package.json"),
        path.join(data.workspace, "badge-styler-source", "package-lock.json"),
        path.join(data.workspace, "equicord", "package.json")
    ];
    const bom = Buffer.from([0xef, 0xbb, 0xbf]);
    const expectedBytes = [];
    for (const filePath of jsonPaths) {
        const original = await readFile(filePath);
        const prefixed = Buffer.concat([bom, original]);
        await writeFile(filePath, prefixed);
        expectedBytes.push(prefixed);
    }

    const result = await runAssembly(data);
    assert.ok(result);
    assert.deepEqual(await Promise.all(jsonPaths.map(filePath => readFile(filePath))), expectedBytes);
});

test("rejects malformed BadgeStyler and Equicord JSON with file context", async t => {
    const cases = [
        {
            relativePath: path.join("badge-styler-source", "package.json"),
            label: "BadgeStyler package.json"
        },
        {
            relativePath: path.join("badge-styler-source", "package-lock.json"),
            label: "package-lock.json"
        },
        {
            relativePath: path.join("equicord", "package.json"),
            label: "Staged Equicord package.json"
        }
    ];
    for (const item of cases) {
        const data = await fixture(t);
        await writeFile(path.join(data.workspace, item.relativePath), "{ malformed json");
        await assert.rejects(runAssembly(data), error => error.message.includes(`${item.label} is invalid JSON`));
    }
});

test("payload manifest serialization is stable for the same inputs", async t => {
    const data = await fixture(t);
    const first = await runAssembly(data);
    const firstBytes = await readFile(first.manifestPath);
    const secondPath = path.join(data.base, "assembled-payload-2");
    data.args.outputPath = secondPath;
    const second = await runAssembly(data);
    assert.deepEqual(await readFile(second.manifestPath), firstBytes);
});

test("rejects failed or incomplete staging evidence", async t => {
    const data = await fixture(t);
    await rewriteStaging(data, manifest => { manifest.userplugins.validation = "failed"; });
    await assert.rejects(runAssembly(data), /successful userplugin validation/);
    assert.equal(await import("node:fs/promises").then(fs => fs.stat(data.outputPath).then(() => true, () => false)), false);
});

test("rejects failed build-validation evidence", async t => {
    const data = await fixture(t);
    await rewriteBuild(data, evidence => { evidence.validation = { passed: false, failures: ["fixture failure"] }; });
    await assert.rejects(runAssembly(data), /failed or incomplete/);
});

test("accepts the persisted desktop scanner object format", async t => {
    const data = await fixture(t);
    assert.equal(!Array.isArray(data.build.scanner), true);
    const result = await runAssembly(data);
    assert.ok(result);
});

test("rejects missing persisted scanner evidence", async t => {
    const data = await fixture(t);
    await rewriteBuild(data, evidence => { delete evidence.scanner; });
    await assert.rejects(runAssembly(data), /one persisted desktop plugin scanner object/);
});

test("rejects an array in place of the persisted scanner object", async t => {
    const data = await fixture(t);
    await rewriteBuild(data, evidence => { evidence.scanner = [evidence.scanner]; });
    await assert.rejects(runAssembly(data), /one persisted desktop plugin scanner object/);
});

test("persisted scanner objects still pass the strict scanner content checks", async t => {
    const data = await fixture(t);
    await rewriteBuild(data, evidence => { evidence.scanner.entries[0].decision = "excluded"; });
    await assert.rejects(runAssembly(data), /Desktop scanner did not discover and include the expected BadgeStyler/);
});

test("rejects BadgeStyler source revision mismatch", async t => {
    const data = await fixture(t);
    await rewriteBuild(data, evidence => { evidence.sourceRevisions.badgeStyler = "f5".repeat(20); });
    await assert.rejects(runAssembly(data), /BadgeStyler source revision differs/);
});

test("rejects Equicord source revision mismatch", async t => {
    const data = await fixture(t);
    await rewriteBuild(data, evidence => { evidence.sourceRevisions.equicord = "e6".repeat(20); });
    await assert.rejects(runAssembly(data), /Equicord source revision differs/);
});

test("rejects incorrect workspace and run association", async t => {
    const data = await fixture(t);
    await rewriteBuild(data, evidence => { evidence.workspaceIdentity.path = path.join(data.base, "other-workspace"); });
    await assert.rejects(runAssembly(data), /does not belong to the supplied staging run\/workspace/);
});

test("rejects a build run identifier that does not match the staging workspace", async t => {
    const data = await fixture(t);
    const wrongRunId = "f7f7f7f7-f7f7-47f7-a7f7-f7f7f7f7f7f7";
    const wrongPath = path.join(data.workspace, `build-validation-${wrongRunId}-f7f7f7f7-f7f7-47f7-a7f7-f7f7f7f7f7f7.json`);
    await writeFile(wrongPath, await readFile(data.buildEvidencePath));
    data.args.buildEvidencePath = wrongPath;
    await assert.rejects(runAssembly(data), /Build evidence filename does not identify/);
});

test("rejects missing desktop.asar", async t => {
    const data = await fixture(t);
    await rm(data.asarPath);
    await assert.rejects(runAssembly(data), /Prepared desktop\.asar is missing/);
});

test("rejects altered desktop.asar bytes", async t => {
    const data = await fixture(t);
    await writeFile(data.asarPath, asBytes("altered payload"));
    await assert.rejects(runAssembly(data), /size or SHA-256 differs/);
});

test("rejects a recorded desktop.asar size mismatch", async t => {
    const data = await fixture(t);
    await rewriteBuild(data, evidence => { evidence.desktopAsar.byteLength += 1; });
    await assert.rejects(runAssembly(data), /desktop\.asar size or SHA-256 differs/);
});

test("rejects missing and failed artwork validation records", async t => {
    const missing = await fixture(t);
    await rewriteBuild(missing, evidence => { evidence.assets.records.pop(); evidence.assets.count--; });
    await assert.rejects(runAssembly(missing), /exactly 80 validated artwork records/);

    const failed = await fixture(t);
    await rewriteBuild(failed, evidence => { evidence.assets.records[0].decodedMatchesSource = false; });
    await assert.rejects(runAssembly(failed), /successful asset validation/);
});

test("rejects failed source-restoration evidence", async t => {
    const data = await fixture(t);
    await rewriteBuild(data, evidence => { evidence.restorationHashes["scripts/build/common.mjs"] = "ee".repeat(32); });
    await assert.rejects(runAssembly(data), /was not restored/);
});

test("rejects a different Equilotl executable hash", async t => {
    const data = await fixture(t);
    await assert.rejects(runAssembly(data, { expectedEquilotlSha256: "ff".repeat(32) }), /Equilotl SHA-256 mismatch/);
});

test("rejects a missing Equilotl executable", async t => {
    const data = await fixture(t);
    await rm(data.equilotlPath);
    await assert.rejects(runAssembly(data), /ENOENT/);
});

test("refuses an existing output directory and preserves unrelated contents", async t => {
    const data = await fixture(t);
    await mkdir(data.outputPath);
    const sentinel = path.join(data.outputPath, "keep.txt");
    await writeFile(sentinel, "leave this file alone\n");
    await assert.rejects(runAssembly(data), /Refusing to overwrite an existing output/);
    assert.equal(await readFile(sentinel, "utf8"), "leave this file alone\n");
    assert.deepEqual(await readdir(data.outputPath), ["keep.txt"]);
});

test("rejects altered renderer or asset-integrity summary", async t => {
    const data = await fixture(t);
    await rewriteBuild(data, evidence => { evidence.renderer.assetInputs[0].bytesInOutput++; });
    await assert.rejects(runAssembly(data), /invalid asset contribution/);
});

test("parses only the explicit assembler command-line arguments", () => {
    const values = parseAssemblyArgs([
        "--workspace", "C:\\work space\\stage",
        "--staging-evidence", "C:\\work space\\stage\\staging-manifest.json",
        "--build-evidence", "C:\\work space\\stage\\build-validation.json",
        "--desktop-asar", "C:\\work space\\stage\\equicord\\dist\\desktop.asar",
        "--equilotl-exe", "C:\\tools\\EquilotlCli.exe",
        "--output", "C:\\release\\payload"
    ]);
    assert.equal(values.workspacePath, "C:\\work space\\stage");
    assert.throws(() => parseAssemblyArgs(["--workspace", "x", "--unknown", "y"]), /Invalid assembler argument/);
});
