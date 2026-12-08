import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

import {
    applySourceEdits,
    assertBuildSucceeded,
    buildInstrumentationEdits,
    buildEnvironment,
    PINNED_EQUICORD_SHA,
    parseTaggedBuildOutput,
    prepareInstrumentation,
    replaceExactAnchors,
    runDesktopBuild,
    runWithInstrumentation,
    safeWriteSameFile,
    validateAssetManifestRecords,
    validateRendererEvidence,
    validateScannerEvidence,
    verifyBadgeStylerCheckout
} from "../../scripts/release/validateEquicordBuild.mjs";

function sha256(bytes) {
    return createHash("sha256").update(bytes).digest("hex");
}

test("E3.7 keeps the independently selected Equicord source revision pinned", () => {
    assert.equal(PINNED_EQUICORD_SHA, "d4e64e006cc0c6172ff1069b598ddb76d9a94441");
});

async function createBadgeSourceCheckout(t) {
    const checkoutPath = await mkdtemp(path.join(os.tmpdir(), "badgestyler-source-revision-"));
    t.after(() => rm(checkoutPath, { recursive: true, force: true }));
    const git = args => execFileSync("git", args, { cwd: checkoutPath, stdio: "ignore" });
    git(["init", "--quiet"]);
    git(["config", "user.name", "BadgeStyler test fixture"]);
    git(["config", "user.email", "badge-styler-test@example.invalid"]);
    await writeFile(path.join(checkoutPath, "fixture.txt"), "isolated revision fixture\n");
    git(["add", "fixture.txt"]);
    git(["commit", "--quiet", "-m", "test fixture"]);
    const revision = execFileSync("git", ["rev-parse", "--verify", "HEAD"], { cwd: checkoutPath, encoding: "utf8" }).trim();
    return { checkoutPath, revision };
}

test("E3.7 accepts any full BadgeStyler SHA when the staged checkout HEAD agrees", async t => {
    const fixture = await createBadgeSourceCheckout(t);
    assert.match(fixture.revision, /^[0-9a-f]{40}$/);
    assert.equal(await verifyBadgeStylerCheckout(fixture.checkoutPath, fixture.revision), fixture.revision);
});

test("E3.7 rejects untracked files in a BadgeStyler checkout even when HEAD matches the staged SHA", async t => {
    const fixture = await createBadgeSourceCheckout(t);
    const head = execFileSync("git", ["rev-parse", "--verify", "HEAD"], {
        cwd: fixture.checkoutPath,
        encoding: "utf8"
    }).trim();
    assert.equal(head, fixture.revision);
    await writeFile(path.join(fixture.checkoutPath, "untracked.txt"), "untracked source change\n");

    await assert.rejects(
        verifyBadgeStylerCheckout(fixture.checkoutPath, fixture.revision),
        /BadgeStyler source checkout is not clean/
    );
});

test("E3.7 rejects a BadgeStyler manifest SHA that differs from checkout HEAD", async t => {
    const fixture = await createBadgeSourceCheckout(t);
    const differentRevision = fixture.revision[0] === "0" ? `1${fixture.revision.slice(1)}` : `0${fixture.revision.slice(1)}`;
    await assert.rejects(verifyBadgeStylerCheckout(fixture.checkoutPath, differentRevision), /BadgeStyler HEAD mismatch/);
});

test("E3.7 rejects missing or malformed BadgeStyler manifest SHAs", async t => {
    const fixture = await createBadgeSourceCheckout(t);
    await assert.rejects(verifyBadgeStylerCheckout(fixture.checkoutPath, undefined), /full 40-character Git commit SHA/);
    await assert.rejects(verifyBadgeStylerCheckout(fixture.checkoutPath, "316ff0b"), /full 40-character Git commit SHA/);
});

test("build environment preserves inherited values and adds isolated E3.7 settings", () => {
    const configs = {
        userConfig: "C:\\staging workspace\\release.user.npmrc",
        globalConfig: "C:\\staging workspace\\release.global.npmrc"
    };
    const inherited = {
        PATH: "C:\\toolchain path;C:\\Windows\\System32",
        SystemRoot: "C:\\Windows",
        TEMP: "C:\\temp path",
        npm_config_registry: "https://host.invalid/",
        NPM_CONFIG_USERCONFIG: "host-user.npmrc",
        npm_config_globalconfig: "host-global.npmrc",
        COREPACK_ENABLE_NETWORK: "1",
        NODE_ENV: "production"
    };
    const environment = buildEnvironment(
        { configs },
        "C:\\staging workspace\\equicord\\src\\userplugins\\badgeStyler\\assets",
        ["tier-mini.png", "tier-tooltip.svg"],
        "C:\\staging workspace\\metafile.json",
        inherited
    );

    assert.equal(environment.PATH, inherited.PATH);
    assert.equal(environment.SystemRoot, inherited.SystemRoot);
    assert.equal(environment.TEMP, inherited.TEMP);
    assert.equal(environment.BADGESTYLER_E37_SCAN_MARKER, "__BADGESTYLER_E37_PLUGIN_SCAN__");
    assert.equal(environment.BADGESTYLER_E37_ASSET_MARKER, "__BADGESTYLER_E37_ASSET__");
    assert.equal(environment.BADGESTYLER_E37_ASSET_ROOT, "C:\\staging workspace\\equicord\\src\\userplugins\\badgeStyler\\assets");
    assert.equal(environment.BADGESTYLER_E37_ASSET_NAMES, JSON.stringify(["tier-mini.png", "tier-tooltip.svg"]));
    assert.equal(environment.BADGESTYLER_E37_METAFILE_OUTFILE, "dist/desktop/renderer.js");
    assert.equal(environment.BADGESTYLER_E37_METAFILE_PATH, "C:\\staging workspace\\metafile.json");
    assert.equal(environment.npm_config_userconfig, configs.userConfig);
    assert.equal(environment.npm_config_globalconfig, configs.globalConfig);
    assert.equal(environment.COREPACK_ENABLE_NETWORK, "0");
    assert.equal(environment.NODE_ENV, "development");
    assert.equal(Object.keys(environment).some(key => /^npm_config_(registry|userconfig|globalconfig)$/i.test(key) &&
        !["npm_config_userconfig", "npm_config_globalconfig"].includes(key)), false);
});

test("runDesktopBuild resolves pnpm from its preserved PATH without launching a real build", async t => {
    if (process.platform !== "win32") {
        t.skip("Windows shim resolution is only exercised on Windows");
        return;
    }
    const temp = await mkdtemp(path.join(os.tmpdir(), "BadgeStyler pnpm resolver "));
    t.after(() => rm(temp, { recursive: true, force: true }));
    const shimDirectory = path.join(temp, "pnpm toolchain with spaces");
    const packageRoot = path.join(shimDirectory, "node_modules", "pnpm");
    await mkdir(packageRoot, { recursive: true });
    const shimPath = path.join(shimDirectory, "pnpm.cmd");
    const executablePath = path.join(packageRoot, "pnpm.exe");
    await writeFile(shimPath, [
        "@ECHO off",
        "GOTO start",
        ":find_dp0",
        "SET dp0=%~dp0",
        "EXIT /b",
        ":start",
        "SETLOCAL",
        "CALL :find_dp0",
        String.raw`"%dp0%\node_modules\pnpm\pnpm.exe"   %*`,
        ""
    ].join("\r\n"));
    await writeFile(path.join(packageRoot, "package.json"), JSON.stringify({ name: "pnpm", version: "12.18.0" }));
    await writeFile(executablePath, "mock executable placeholder");

    const configs = {
        userConfig: path.join(temp, "release.user.npmrc"),
        globalConfig: path.join(temp, "release.global.npmrc")
    };
    const environment = buildEnvironment({ configs }, temp, [], path.join(temp, "metafile.json"), {
        PATH: shimDirectory,
        SystemRoot: process.env.SystemRoot ?? "C:\\Windows"
    });
    let captured;
    const result = runDesktopBuild(temp, environment, (command, args, options) => {
        captured = { command, args, options };
        return { status: 0, stdout: "mocked", stderr: "" };
    });

    assert.equal(captured.command, executablePath);
    assert.deepEqual(captured.args, ["build", "--standalone"]);
    assert.equal(captured.options.env.PATH, shimDirectory);
    assert.equal(captured.options.shell, false);
    assert.equal(result.exitStatus, 0);
});

function executeGeneratedBuildLoop(loopEdit, configs, { environment, build, writeFile = async () => {}, exit = () => {} }) {
    const source = `(async function runBuildConfigs(buildConfigs) {\n` +
        `for (const cfg of buildConfigs) {\n${loopEdit.replacement}\n}\n` +
        `})(buildConfigs)`;
    return vm.runInNewContext(source, {
        buildConfigs: configs,
        build,
        process: { env: environment, exit },
        console: { error() {} },
        writeFile
    });
}

test("generated build loop captures desktop assets only and restores capture state after each configuration", async () => {
    const commonEdits = buildInstrumentationEdits()["scripts/build/common.mjs"];
    const captureEdit = commonEdits.find(edit => edit.label === "asset loader evidence");
    const loopEdit = commonEdits.find(edit => edit.label === "capture asset evidence and desktop esbuild result");
    assert.ok(loopEdit);
    assert.match(captureEdit.replacement, /BADGESTYLER_E37_CAPTURE_ASSETS === "1"/);

    const environment = {
        BADGESTYLER_E37_CAPTURE_ASSETS: "preexisting-value",
        BADGESTYLER_E37_METAFILE_OUTFILE: "dist/desktop/renderer.js",
        BADGESTYLER_E37_METAFILE_PATH: "fixture-metafile.json"
    };
    const events = [];
    const writes = [];
    await executeGeneratedBuildLoop(loopEdit, [
        { outfile: "dist/desktop/renderer.js" },
        { outfile: "dist/equibop/renderer.js" }
    ], {
        environment,
        build: async cfg => {
            const captured = environment.BADGESTYLER_E37_CAPTURE_ASSETS === "1";
            events.push({ outfile: cfg.outfile, captured });
            if (captured) events.push({ type: "asset", outfile: cfg.outfile });
            return { metafile: { output: cfg.outfile } };
        },
        writeFile: async (...args) => writes.push({ args, captureAfterBuild: environment.BADGESTYLER_E37_CAPTURE_ASSETS })
    });

    assert.deepEqual(events, [
        { outfile: "dist/desktop/renderer.js", captured: true },
        { type: "asset", outfile: "dist/desktop/renderer.js" },
        { outfile: "dist/equibop/renderer.js", captured: false }
    ]);
    assert.equal(environment.BADGESTYLER_E37_CAPTURE_ASSETS, "preexisting-value");
    assert.equal(writes.length, 1);
    assert.equal(writes[0].captureAfterBuild, "preexisting-value");
});

test("failed renderer build restores asset capture state before exiting", async () => {
    const loopEdit = buildInstrumentationEdits()["scripts/build/common.mjs"].find(
        edit => edit.label === "capture asset evidence and desktop esbuild result"
    );
    const environment = {
        BADGESTYLER_E37_CAPTURE_ASSETS: "preexisting-value",
        BADGESTYLER_E37_METAFILE_OUTFILE: "dist/desktop/renderer.js",
        BADGESTYLER_E37_METAFILE_PATH: "fixture-metafile.json"
    };
    const events = [];
    await assert.rejects(executeGeneratedBuildLoop(loopEdit, [
        { outfile: "dist/desktop/renderer.js" },
        { outfile: "dist/equibop/renderer.js" }
    ], {
        environment,
        build: async cfg => {
            events.push({ outfile: cfg.outfile, captured: environment.BADGESTYLER_E37_CAPTURE_ASSETS === "1" });
            throw new Error("injected renderer failure");
        },
        exit: code => {
            assert.equal(code, 1);
            assert.equal(environment.BADGESTYLER_E37_CAPTURE_ASSETS, "preexisting-value");
            throw new Error("mock process exit");
        }
    }), /mock process exit/);
    assert.deepEqual(events, [{ outfile: "dist/desktop/renderer.js", captured: true }]);
    assert.equal(environment.BADGESTYLER_E37_CAPTURE_ASSETS, "preexisting-value");
});

test("instrumentation edits require every source anchor exactly once", () => {
    const edits = buildInstrumentationEdits();
    assert.deepEqual(Object.keys(edits).sort(), ["scripts/build/build.mjs", "scripts/build/common.mjs"]);

    for (const [file, fileEdits] of Object.entries(edits)) {
        const fixture = fileEdits.map(({ anchor }) => anchor).join("");
        const patched = applySourceEdits(fixture, fileEdits);
        assert.notEqual(patched, fixture, file);
        assert.throws(() => applySourceEdits(fixture.slice(0, -1), fileEdits), /exactly one instrumentation anchor/);
        assert.throws(() => applySourceEdits(`${fixture}${fileEdits[0].anchor}`, fileEdits), /exactly one instrumentation anchor/);
    }
});

test("source instrumentation preserves CRLF line endings", () => {
    const edits = [{ anchor: "anchor\n", replacement: "replacement\n", label: "fixture" }];
    assert.equal(applySourceEdits("before\r\nanchor\r\nafter\r\n", edits), "before\r\nreplacement\r\nafter\r\n");
});

test("desktop scanner evidence records actual BadgeStyler discovery and generated metadata", () => {
    const records = parseTaggedBuildOutput(
        "prefix __BADGESTYLER_E37_PLUGIN_SCAN__{\"kind\":\"discordDesktop\",\"entries\":[{\"name\":\"badgeStyler\",\"type\":\"directory\",\"targetSuffix\":null,\"decision\":\"included\",\"generatedImport\":{\"variable\":\"p4\",\"specifier\":\"./userplugins/badgeStyler\"},\"generatedMapEntry\":\"[p4.name]:p4\",\"metadata\":{\"folderName\":\"src/userplugins/badgeStyler\",\"userPlugin\":true}}]}\n".replace("prefix ", "")
    );
    assert.equal(records.scanner.length, 1);
    const validated = validateScannerEvidence(records.scanner);
    assert.equal(validated.entries[0].generatedImport.specifier, "./userplugins/badgeStyler");
    assert.equal(validated.entries[0].metadata.userPlugin, true);
    assert.throws(() => validateScannerEvidence([{ ...records.scanner[0], entries: [{ ...records.scanner[0].entries[0], name: "badgeStylerRB" }] }]), /did not discover and include/);
});

test("tagged build output preserves scanner and asset JSON records", () => {
    const result = parseTaggedBuildOutput(
        '__BADGESTYLER_E37_PLUGIN_SCAN__{"kind":"discordDesktop","entries":[]}\n',
        '__BADGESTYLER_E37_ASSET__{"filename":"one.png"}\n'
    );
    assert.equal(result.scanner[0].kind, "discordDesktop");
    assert.equal(result.assets[0].filename, "one.png");
    assert.throws(() => parseTaggedBuildOutput('__BADGESTYLER_E37_ASSET__{"unterminated":\n'), SyntaxError);
});

function rendererFixture() {
    const requiredPluginInputs = [
        "src/userplugins/badgeStyler/index.ts",
        "src/userplugins/badgeStyler/settings.ts",
        "src/userplugins/badgeStyler/assets.ts"
    ];
    const outputInputs = Object.fromEntries(requiredPluginInputs.map(input => [input, { bytesInOutput: 24 }]));
    const assetRecords = [];
    const literals = [];
    for (let index = 0; index < 80; index++) {
        const filename = `asset-${String(index).padStart(2, "0")}.png`;
        const sourceBytes = Buffer.from(`fixture asset bytes ${index}`);
        const emittedBase64 = sourceBytes.toString("base64");
        const importUri = `file://./assets/${filename}?base64`;
        const inputKey = `file-uri:${importUri}`;
        outputInputs[inputKey] = { bytesInOutput: emittedBase64.length };
        literals.push(JSON.stringify(emittedBase64));
        assetRecords.push({
            importUri: `file://./assets/${filename}?base64`,
            resolvedPath: `C:\\fixture\\badgeStyler\\assets\\${filename}`,
            filename,
            sourceByteLength: sourceBytes.length,
            sourceSha256: sha256(sourceBytes),
            emittedBase64Length: Buffer.byteLength(emittedBase64),
            emittedBase64Sha256: sha256(Buffer.from(emittedBase64, "utf8")),
            decodedByteLength: sourceBytes.length,
            decodedSha256: sha256(sourceBytes),
            decodedMatchesSource: true,
            emittedBase64
        });
    }
    const rendererBytes = Buffer.from(`(()=>{${literals.join(";")}})();`, "utf8");
    const metafile = {
        inputs: {},
        outputs: {
            "dist/desktop/renderer.js": {
                entryPoint: "src/Vencord.ts",
                inputs: outputInputs
            }
        }
    };
    const pluginFileInputs = requiredPluginInputs.map(input => ({ path: input, bytesInOutput: outputInputs[input].bytesInOutput }));
    return { metafile, pluginFileInputs, assetRecords, rendererBytes };
}

test("renderer evidence proves all plugin modules and 80 loaded asset values contributed", () => {
    const fixture = rendererFixture();
    const evidence = validateRendererEvidence(fixture);
    assert.equal(evidence.outputPath, "dist/desktop/renderer.js");
    assert.equal(evidence.assetRecords.length, 80);
    assert.equal(evidence.assetRecords.every(record => record.bundleLiteralPresent && record.bytesInOutput > 0), true);
});

test("renderer evidence fails closed for missing module or asset bundle contributions", () => {
    const noPluginInput = rendererFixture();
    noPluginInput.metafile.outputs["dist/desktop/renderer.js"].inputs["src/userplugins/badgeStyler/index.ts"].bytesInOutput = 0;
    assert.throws(() => validateRendererEvidence(noPluginInput), /did not contribute bytes/);

    const noAsset = rendererFixture();
    delete noAsset.metafile.outputs["dist/desktop/renderer.js"].inputs[`file-uri:${noAsset.assetRecords[0].importUri}`];
    assert.throws(() => validateRendererEvidence(noAsset), /asset input did not contribute/);
});

test("renderer evidence requires distinct inputs for each BadgeStyler module", () => {
    const fixture = rendererFixture();
    fixture.pluginFileInputs[2] = { ...fixture.pluginFileInputs[1] };
    assert.throws(() => validateRendererEvidence(fixture), /Incomplete BadgeStyler plugin input/);
});

test("renderer evidence rejects import URI and filename mismatches", () => {
    const fixture = rendererFixture();
    fixture.assetRecords[0].importUri = "file://./assets/other.png?base64";
    assert.throws(() => validateRendererEvidence(fixture), /URI does not match its filename/);

    const unexpectedForm = rendererFixture();
    unexpectedForm.assetRecords[0].importUri = "file:///assets/asset-00.png?base64";
    assert.throws(() => validateRendererEvidence(unexpectedForm), /URI does not match its filename/);
});

test("renderer evidence rejects duplicate asset mappings", () => {
    const fixture = rendererFixture();
    fixture.assetRecords[1].filename = fixture.assetRecords[0].filename;
    fixture.assetRecords[1].importUri = fixture.assetRecords[0].importUri;
    assert.throws(() => validateRendererEvidence(fixture), /duplicate BadgeStyler asset/);
});

test("renderer evidence rejects source and decoded asset hash mismatches", () => {
    const fixture = rendererFixture();
    fixture.assetRecords[0].decodedSha256 = "0".repeat(64);
    assert.throws(() => validateRendererEvidence(fixture), /Decoded BadgeStyler asset bytes differ from source/);
});

test("staged asset manifest check rejects missing, duplicate, unexpected, and hash-mismatched records", () => {
    const valid = rendererFixture();
    const assetHashes = valid.assetRecords.map(record => ({ filename: record.filename, sha256: record.sourceSha256 }));
    const assetDirectory = "C:\\fixture\\badgeStyler\\assets";
    assert.equal(validateAssetManifestRecords(valid.assetRecords, assetHashes, assetDirectory).length, 80);

    assert.throws(() => validateAssetManifestRecords(valid.assetRecords.slice(1), assetHashes, assetDirectory), /80 distinct/);

    const duplicate = valid.assetRecords.map(record => ({ ...record }));
    duplicate[1] = { ...duplicate[0] };
    assert.throws(() => validateAssetManifestRecords(duplicate, assetHashes, assetDirectory), /does not match the staged asset manifest/);

    const unexpected = valid.assetRecords.map(record => ({ ...record }));
    unexpected[0].filename = "unexpected.png";
    assert.throws(() => validateAssetManifestRecords(unexpected, assetHashes, assetDirectory), /does not match the staged asset manifest/);

    const hashMismatch = valid.assetRecords.map(record => ({ ...record }));
    hashMismatch[0].sourceSha256 = "f".repeat(64);
    assert.throws(() => validateAssetManifestRecords(hashMismatch, assetHashes, assetDirectory), /does not match the staged asset manifest/);

    const pathMismatch = valid.assetRecords.map(record => ({ ...record }));
    pathMismatch[0].resolvedPath = path.join(path.dirname(assetDirectory), "outside", pathMismatch[0].filename);
    assert.throws(() => validateAssetManifestRecords(pathMismatch, assetHashes, assetDirectory), /does not match the staged asset manifest/);
});

test("exact-anchor replacement rejects missing and duplicate source structures", () => {
    const edit = [{ anchor: "one", replacement: "two", label: "test" }];
    assert.equal(replaceExactAnchors("one", edit), "two");
    assert.throws(() => replaceExactAnchors("", edit), /found 0/);
    assert.throws(() => replaceExactAnchors("one one", edit), /found 2/);
});

async function createLifecycleFixture(t) {
    const tempRoot = await mkdtemp(path.join(os.tmpdir(), "badgestyler-e37-lifecycle-"));
    t.after(() => rm(tempRoot, { recursive: true, force: true }));
    const workspacePath = path.join(tempRoot, `badgestyler-e3.3-${randomUUID()}`);
    const equicordDirectory = path.join(workspacePath, "equicord");
    const buildDirectory = path.join(equicordDirectory, "scripts", "build");
    await mkdir(buildDirectory, { recursive: true });
    const workspaceStats = await lstat(workspacePath);
    const runId = path.basename(workspacePath).slice("badgestyler-e3.3-".length);
    const owner = {
        schemaVersion: 2,
        owner: "BadgeStyler E3.3",
        runId,
        workspacePath,
        workspaceIdentity: {
            dev: String(workspaceStats.dev),
            ino: String(workspaceStats.ino)
        }
    };
    const markerPath = path.join(workspacePath, "workspace-owner.json");
    await writeFile(markerPath, JSON.stringify(owner), { flag: "wx" });
    const markerStats = await lstat(markerPath);
    const equicordStats = await lstat(equicordDirectory);
    const workspaceIdentity = {
        workspacePath,
        runId,
        filesystemIdentity: { dev: workspaceStats.dev, ino: workspaceStats.ino },
        ownershipMarker: owner,
        markerFilesystemIdentity: { dev: markerStats.dev, ino: markerStats.ino },
        equicordFilesystemIdentity: { dev: equicordStats.dev, ino: equicordStats.ino }
    };
    const fixtures = [
        { relativePath: "scripts/build/common.mjs", name: "common.mjs", original: "original common source\n", patched: "instrumented common source\n" },
        { relativePath: "scripts/build/build.mjs", name: "build.mjs", original: "original build source\n", patched: "instrumented build source\n" }
    ];
    const files = [];
    for (const item of fixtures) {
        const filePath = path.join(buildDirectory, item.name);
        const originalBytes = Buffer.from(item.original);
        await writeFile(filePath, originalBytes, { flag: "wx" });
        files.push({
            relativePath: item.relativePath,
            filePath,
            expectedSha256: sha256(originalBytes),
            patchedBytes: Buffer.from(item.patched)
        });
    }
    return { workspaceIdentity, equicordDirectory, files };
}

async function prepareFixture(fixture, options) {
    return prepareInstrumentation(
        fixture.workspaceIdentity,
        fixture.equicordDirectory,
        fixture.workspaceIdentity.runId,
        { files: fixture.files, ...options }
    );
}

async function readFixtureBytes(fixture) {
    return Promise.all(fixture.files.map(item => readFile(item.filePath)));
}

async function restoreFailedPreparation(error) {
    assert.ok(error.instrumentationState, "failed preparation must expose its recovery state");
    return runWithInstrumentation(error.instrumentationState, async () => undefined);
}

test("failure after the first file is patched restores both sources", async t => {
    const fixture = await createLifecycleFixture(t);
    const first = path.basename(fixture.files[0].filePath);
    let failure;
    try {
        await prepareFixture(fixture, {
            writeFileImpl: async (filePath, bytes, identity, original, options) => {
                await safeWriteSameFile(filePath, bytes, identity, original, options);
                if (path.basename(filePath) === first) throw new Error("injected post-patch failure");
            }
        });
    } catch (error) {
        failure = error;
    }
    assert.match(failure.message, /injected post-patch failure/);
    const outcome = await restoreFailedPreparation(failure);
    assert.equal(outcome.error, null);
    assert.deepEqual(await readFixtureBytes(fixture), fixture.files.map(item => Buffer.from(item.expectedSha256 ? (item.relativePath.endsWith("common.mjs") ? "original common source\n" : "original build source\n") : "")));
    assert.equal(outcome.restoration.restored.length, 2);
});

test("a partial write to the second source recovers both from verified backups", async t => {
    const fixture = await createLifecycleFixture(t);
    let failure;
    try {
        await prepareFixture(fixture, {
            writeFileImpl: async (filePath, bytes, identity, original, options) => {
                if (path.basename(filePath) !== "build.mjs") return safeWriteSameFile(filePath, bytes, identity, original, options);
                return safeWriteSameFile(filePath, bytes, identity, original, {
                    ...options,
                    writeChunk: async (handle, contents) => {
                        const partialLength = Math.max(1, Math.floor(contents.length / 2));
                        await handle.write(contents, 0, partialLength, 0);
                        throw new Error("injected partial second-file write");
                    }
                });
            }
        });
    } catch (error) {
        failure = error;
    }
    assert.match(failure.message, /injected partial second-file write/);
    const outcome = await restoreFailedPreparation(failure);
    assert.equal(outcome.error, null);
    const restored = await readFixtureBytes(fixture);
    assert.equal(restored[0].toString(), "original common source\n");
    assert.equal(restored[1].toString(), "original build source\n");
    assert.equal(outcome.restoration.restored.length, 2);
});

for (const [name, spawnResult, expectedMessage] of [
    ["nonzero exit", { status: 7, stdout: "", stderr: "build failed" }, /build failed \(7\)/],
    ["launch failure", { status: null, error: new Error("mock executable missing") }, /mock executable missing/]
]) {
    test(`build ${name} still restores both instrumentation files`, async t => {
        const fixture = await createLifecycleFixture(t);
        const state = await prepareFixture(fixture);
        let spawnOptions;
        const build = runDesktopBuild(fixture.equicordDirectory, {}, (command, args, options) => {
            spawnOptions = { command, args, options };
            return spawnResult;
        }, (command, args) => ({ command, args: ["mock-pnpm", ...args], shell: false }));
        assert.equal(spawnOptions.options.shell, false);
        assert.throws(() => assertBuildSucceeded(build), expectedMessage);
        const outcome = await runWithInstrumentation(state, async () => assertBuildSucceeded(build));
        assert.match(outcome.error.message, expectedMessage);
        assert.equal(outcome.restoration.failures, undefined);
        assert.equal(outcome.restoration.restored.length, 2);
        assert.deepEqual((await readFixtureBytes(fixture)).map(sha256), fixture.files.map(item => item.expectedSha256));
    });
}

test("successful lifecycle verifies both original hashes before success", async t => {
    const fixture = await createLifecycleFixture(t);
    const state = await prepareFixture(fixture);
    const backupStats = await lstat(state.backupDirectory);
    assert.deepEqual({ dev: backupStats.dev, ino: backupStats.ino }, state.backupDirectoryIdentity);
    const outcome = await runWithInstrumentation(state, async () => "build evidence");
    assert.equal(outcome.error, null);
    assert.equal(outcome.result, "build evidence");
    assert.deepEqual(outcome.restoration.restored, fixture.files.map(item => ({ path: item.relativePath, sha256: item.expectedSha256 })));
    assert.deepEqual((await readFixtureBytes(fixture)).map(sha256), fixture.files.map(item => item.expectedSha256));
    assert.equal(outcome.restoration.backupDirectory, null);
    await assert.rejects(lstat(state.backupDirectory), { code: "ENOENT" });
});

test("replaced instrumentation path is not overwritten and its backup is retained", async t => {
    const fixture = await createLifecycleFixture(t);
    const state = await prepareFixture(fixture);
    const target = fixture.files[0].filePath;
    const moved = `${target}.moved`;
    await rename(target, moved);
    await writeFile(target, "replacement that must survive\n", { flag: "wx" });
    const outcome = await runWithInstrumentation(state, async () => undefined);
    assert.match(outcome.error.message, /restoration failed/);
    assert.equal((await readFile(target, "utf8")), "replacement that must survive\n");
    assert.ok(state.backupDirectory);
    assert.equal((await readdir(state.backupDirectory)).length, 2);
});

test("renamed and replaced backup directory is rejected without touching its sentinel", async t => {
    const fixture = await createLifecycleFixture(t);
    const state = await prepareFixture(fixture);
    const movedBackups = `${state.backupDirectory}.saved`;
    await rename(state.backupDirectory, movedBackups);
    await mkdir(state.backupDirectory);
    const sentinelPath = path.join(state.backupDirectory, "external-sentinel.txt");
    await writeFile(sentinelPath, "preserve this sentinel\n", { flag: "wx" });

    const outcome = await runWithInstrumentation(state, async () => undefined);
    assert.match(outcome.error.message, /backup directory was replaced or moved/);
    assert.equal(await readFile(sentinelPath, "utf8"), "preserve this sentinel\n");
    assert.equal((await readdir(movedBackups)).length, 2);
    assert.equal(await readFile(path.join(movedBackups, "common.mjs.original"), "utf8"), "original common source\n");
    assert.equal((await readdir(state.backupDirectory)).join(""), "external-sentinel.txt");
});

test("symlinked backup directory is rejected without touching its target", async t => {
    const fixture = await createLifecycleFixture(t);
    const state = await prepareFixture(fixture);
    const movedBackups = `${state.backupDirectory}.saved`;
    await rename(state.backupDirectory, movedBackups);
    const externalDirectory = path.join(path.dirname(fixture.workspaceIdentity.workspacePath), "external-backup-target");
    await mkdir(externalDirectory);
    const sentinelPath = path.join(externalDirectory, "sentinel.txt");
    await writeFile(sentinelPath, "external target must remain unchanged\n", { flag: "wx" });
    try {
        await symlink(externalDirectory, state.backupDirectory, process.platform === "win32" ? "junction" : "dir");
    } catch (error) {
        if (["EPERM", "EACCES", "ENOTSUP", "UNKNOWN"].includes(error.code)) {
            t.skip(`directory symlink creation unavailable on this platform: ${error.code}`);
            return;
        }
        throw error;
    }

    const outcome = await runWithInstrumentation(state, async () => undefined);
    assert.match(outcome.error.message, /reparse point|backup directory was replaced/);
    assert.equal(await readFile(sentinelPath, "utf8"), "external target must remain unchanged\n");
    assert.equal((await readdir(movedBackups)).length, 2);
});

test("replaced backup file is rejected and retained originals are not deleted", async t => {
    const fixture = await createLifecycleFixture(t);
    const state = await prepareFixture(fixture);
    const originalBackup = path.join(state.backupDirectory, "common.mjs.original");
    const movedBackup = `${originalBackup}.saved`;
    await rename(originalBackup, movedBackup);
    await writeFile(originalBackup, "sentinel replacement must remain\n", { flag: "wx" });

    const outcome = await runWithInstrumentation(state, async () => undefined);
    assert.match(outcome.error.message, /backup file was replaced or linked/);
    assert.equal(await readFile(originalBackup, "utf8"), "sentinel replacement must remain\n");
    assert.equal(await readFile(movedBackup, "utf8"), "original common source\n");
    assert.equal(await readFile(path.join(state.backupDirectory, "build.mjs.original"), "utf8"), "original build source\n");
    assert.equal((await readdir(state.backupDirectory)).length, 3);
});
