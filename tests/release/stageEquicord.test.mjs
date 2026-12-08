import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { link, mkdtemp, mkdir, readFile, readdir, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
    PACKAGE_NAME,
    PACKAGE_SOURCE_FILES,
    PACKAGE_VERSION,
    assertEmptyUserpluginsDirectory,
    assertExactEntries,
    assertNoPackageDependency,
    assertSha256,
    cleanupOwnedWorkspace,
    createAssetEvidence,
    createOwnedWorkspace,
    createPluginDestination,
    assertUserpluginAllowList,
    deriveAssetManifest,
    derivePackageAllowList,
    inspectTarGzip,
    sha256File,
    sha256,
    sha512Integrity,
    stageVerifiedFile,
    stageVerifiedFiles,
    validateLockfileDelta,
    validatePackageArchive,
    validatePackageManifest,
    validateTarballSpecifier
} from "../../scripts/release/staging.mjs";
import {
    createIsolatedNpmConfigFiles as createManagerConfigFiles,
    executePackageManager as executeManager,
    execute,
    npmPackEnvironment,
    parseGitPorcelainStatus,
    pnpmInstallEnvironment,
    resolvePackageManagerInvocation as resolveManagerInvocation,
    resolveWindowsPackageManager,
    satisfiesSimpleNodeEngine,
    validateFullCommitSha as validateSourceSha,
    parseExactVersion as parseVersion,
    parseArgs as parseStageArgs,
    assertKnownStageArguments as assertKnownArgs,
    validateEquicordWorkspaceStatus
} from "../../scripts/release/stageEquicord.mjs";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function makeResourceAndAdapter({ duplicateResource = false, spread = false } = {}) {
    const categories = ["game_time", "account_age", "game_variety", "streaming"];
    const resourceLines = ["export const BADGE_ARTWORK_FILES = {"];
    const importLines = [];
    let index = 0;
    for (const [categoryIndex, category] of categories.entries()) {
        resourceLines.push(`  ${category}: {`);
        for (let tierIndex = 0; tierIndex < 10; tierIndex++) {
            const tier = `tier_${tierIndex}`;
            const mini = duplicateResource && categoryIndex === 0 && tierIndex === 1 ? "game_time-tier_0-mini.png" : `${category}-tier_${tierIndex}-mini.png`;
            const tooltip = `${category}-tier_${tierIndex}-tooltip.svg`;
            resourceLines.push(`    ${tier}: { mini: "${mini}", tooltip: "${tooltip}" }${tierIndex === 9 && !spread ? "" : ","}`);
            importLines.push(`import asset${index++} from "file://./assets/${mini}?base64";`);
            importLines.push(`import tooltip${index++} from "file://./assets/${tooltip}?base64";`);
        }
        if (spread && categoryIndex === 0) resourceLines.push("    ...otherTiers,");
        resourceLines.push(`  }${categoryIndex === categories.length - 1 ? "" : ","}`);
    }
    resourceLines.push("} as const;");
    return { resource: resourceLines.join("\n"), adapter: importLines.join("\n") };
}

function npmManifest() {
    return {
        name: PACKAGE_NAME,
        version: PACKAGE_VERSION,
        private: true,
        files: ["src/core/badgeRegistry.ts", "src/resources/artworkFiles.ts"],
        exports: {
            "./core": "./src/core/badgeRegistry.ts",
            "./resources": "./src/resources/artworkFiles.ts"
        }
    };
}

function tarOctal(value, width) {
    return `${value.toString(8).padStart(width - 1, "0")}\0`;
}

function makeTarEntry(name, contents, type = "0") {
    const body = Buffer.isBuffer(contents) ? contents : Buffer.from(contents);
    const header = Buffer.alloc(512);
    header.write(name, 0, 100, "utf8");
    header.write(tarOctal(0o644, 8), 100, 8, "ascii");
    header.write(tarOctal(0, 8), 108, 8, "ascii");
    header.write(tarOctal(0, 8), 116, 8, "ascii");
    header.write(tarOctal(type === "5" ? 0 : body.length, 12), 124, 12, "ascii");
    header.write(tarOctal(0, 12), 136, 12, "ascii");
    header.fill(0x20, 148, 156);
    header[156] = type.charCodeAt(0);
    header.write("ustar\0", 257, 6, "ascii");
    header.write("00", 263, 2, "ascii");
    const checksum = header.reduce((sum, byte) => sum + byte, 0);
    header.write(`${checksum.toString(8).padStart(6, "0")}\0 `, 148, 8, "ascii");
    const paddedBody = Buffer.alloc(Math.ceil(body.length / 512) * 512);
    body.copy(paddedBody);
    return Buffer.concat([header, paddedBody]);
}

function makePackageArchive({ omit = [], extra = [], core = "export {};", resources = "export {};", directories = [] } = {}) {
    const manifest = npmManifest();
    const members = {
        "package/package.json": JSON.stringify(manifest),
        "package/README.md": "readme",
        "package/LICENSE": "license",
        "package/src/core/badgeRegistry.ts": core,
        "package/src/resources/artworkFiles.ts": resources
    };
    const entries = [];
    for (const [name, contents] of Object.entries(members)) {
        if (!omit.includes(name)) entries.push(makeTarEntry(name, contents));
    }
    for (const name of extra) entries.push(makeTarEntry(name, "unexpected"));
    for (const name of directories) entries.push(makeTarEntry(name, "", "5"));
    entries.push(Buffer.alloc(1024));
    return { archive: gzipSync(Buffer.concat(entries)), manifest, members: Object.keys(members).map(name => name.slice("package/".length)) };
}

function expectedPackageSourceHashes(core = "export {};", resources = "export {};") {
    return {
        [PACKAGE_SOURCE_FILES[0]]: sha256(Buffer.from(core)),
        [PACKAGE_SOURCE_FILES[1]]: sha256(Buffer.from(resources))
    };
}

function makeNpmPackResult(members) {
    return {
        name: PACKAGE_NAME,
        version: PACKAGE_VERSION,
        filename: `${PACKAGE_NAME}-${PACKAGE_VERSION}.tgz`,
        files: members.map(filePath => ({ path: filePath, size: 1 }))
    };
}

function lockfile({ addBadgeStyler = false, unrelated = false } = {}) {
    const badgeImporter = addBadgeStyler
        ? `      badge-styler:\n        specifier: file:../badge-styler-1.0.0.tgz\n        version: file:../badge-styler-1.0.0.tgz\n`
        : "";
    const packageBlocks = addBadgeStyler
        ? `  badge-styler@file:../badge-styler-1.0.0.tgz:\n    resolution: {integrity: sha512-example, tarball: file:../badge-styler-1.0.0.tgz}\n    version: 1.0.0\n    engines: {node: '>=22.18.0'}\n`
        : "";
    const snapshot = addBadgeStyler ? "  badge-styler@file:../badge-styler-1.0.0.tgz: {}\n" : "";
    const changed = unrelated ? "    version: 2.0.0\n" : "    version: 1.0.0\n";
    return `lockfileVersion: '9.0'\n\nsettings:\n  autoInstallPeers: true\n\nimporters:\n  .:\n    devDependencies:\n${badgeImporter}      sample:\n        specifier: catalog:\n${changed}\n\npackages:\n  sample@1.0.0:\n    resolution: {integrity: sha512-sample}\n${packageBlocks}\nsnapshots:\n  sample@1.0.0: {}\n${snapshot}`;
}

async function temporaryDirectory(prefix = "badgestyler-e3.3-test-") {
    return mkdtemp(path.join(tmpdir(), prefix));
}

async function packageManagerFixture(root, command) {
    const shimDirectory = path.join(root, `${command} tools with spaces`);
    const packageRoot = path.join(shimDirectory, "node_modules", command);
    await mkdir(path.join(packageRoot, "bin"), { recursive: true });
    const shimPath = path.join(shimDirectory, `${command}.cmd`);
    const target = command === "npm"
        ? path.join(packageRoot, "bin", "npm-cli.js")
        : path.join(packageRoot, "pnpm.exe");
    const shimContents = command === "npm"
        ? String.raw`:: Created by npm, please don't edit manually.
@ECHO OFF

SETLOCAL

SET "NODE_EXE=%~dp0\node.exe"
IF NOT EXIST "%NODE_EXE%" (
  SET "NODE_EXE=node"
)

SET "NPM_PREFIX_JS=%~dp0\node_modules\npm\bin\npm-prefix.js"
SET "NPM_CLI_JS=%~dp0\node_modules\npm\bin\npm-cli.js"
FOR /F "delims=" %%F IN ('CALL "%NODE_EXE%" "%NPM_PREFIX_JS%"') DO (
  SET "NPM_PREFIX_NPM_CLI_JS=%%F\node_modules\npm\bin\npm-cli.js"
)
IF EXIST "%NPM_PREFIX_NPM_CLI_JS%" (
  SET "NPM_CLI_JS=%NPM_PREFIX_NPM_CLI_JS%"
)

"%NODE_EXE%" "%NPM_CLI_JS%" %*
`
        : String.raw`@ECHO off
GOTO start
:find_dp0
SET dp0=%~dp0
EXIT /b
:start
SETLOCAL
CALL :find_dp0
"%dp0%\node_modules\pnpm\pnpm.exe"   %*
`;
    await writeFile(shimPath, shimContents.replace(/\n/g, "\r\n"));
    await writeFile(path.join(packageRoot, "package.json"), JSON.stringify({ name: command, version: command === "pnpm" ? "12.18.0" : "11.21.3" }));
    await writeFile(target, "fixture entry point");
    const nodeExecutable = path.join(shimDirectory, "node.exe");
    const prefixScript = path.join(packageRoot, "bin", "npm-prefix.js");
    if (command === "npm") {
        await writeFile(nodeExecutable, "fixture node executable");
        await writeFile(prefixScript, "fixture prefix helper");
    }
    return { shimPath, target, nodeExecutable, prefixScript };
}

function mockedNpmPrefixSpawn(prefix) {
    return (_command, args) => {
        assert.equal(args.length, 1);
        return { status: 0, stdout: `${prefix}\r\n`, stderr: "" };
    };
}

test("creates distinct empty npm config files and isolates both package-manager environments", async () => {
    const temp = await temporaryDirectory("BadgeStyler config space ");
    try {
        const owned = await createOwnedWorkspace(temp);
        const configPaths = await createManagerConfigFiles(owned.workspacePath);
        assert.notEqual(configPaths.userConfig, configPaths.globalConfig);
        for (const configPath of Object.values(configPaths)) {
            assert.equal(path.dirname(await realpath(configPath)), owned.workspacePath);
            assert.equal(await readFile(configPath, "utf8"), "");
        }

        const inherited = {
            PATH: process.env.PATH,
            npm_config_registry: "https://host.invalid/",
            NPM_CONFIG_USERCONFIG: "host-user-config",
            npm_config_globalconfig: "host-global-config",
            npm_config_proxy: "host-proxy"
        };
        const packDestination = path.join(owned.workspacePath, "package output with spaces");
        const packEnvironment = npmPackEnvironment(packDestination, configPaths, inherited);
        const pnpmEnvironment = pnpmInstallEnvironment(configPaths, inherited);
        for (const environment of [packEnvironment, pnpmEnvironment]) {
            assert.equal(environment.npm_config_userconfig, configPaths.userConfig);
            assert.equal(environment.npm_config_globalconfig, configPaths.globalConfig);
            assert.equal(Object.keys(environment).some(key => /^npm_config_(registry|proxy)$/i.test(key)), false);
        }
        assert.equal(packEnvironment.npm_config_pack_destination, packDestination);
        assert.equal(pnpmEnvironment.NODE_ENV, "development");
        for (const [manager, environment] of [["npm", packEnvironment], ["pnpm", pnpmEnvironment]]) {
            let capturedEnvironment;
            executeManager(manager, ["--version"], { env: environment }, { platform: "linux" }, (_command, _args, options) => {
                capturedEnvironment = options.env;
                return { status: 0, stdout: "ok", stderr: "" };
            });
            assert.equal(capturedEnvironment.npm_config_userconfig, configPaths.userConfig);
            assert.equal(capturedEnvironment.npm_config_globalconfig, configPaths.globalConfig);
            assert.equal(Object.keys(capturedEnvironment).some(key => /^npm_config_(registry|proxy)$/i.test(key)), false);
        }
        await cleanupOwnedWorkspace(temp, owned.runId);
    } finally {
        await rm(temp, { recursive: true, force: true });
    }
});

test("fails closed rather than overwriting an existing isolated npm config file", async () => {
    const temp = await temporaryDirectory();
    try {
        const owned = await createOwnedWorkspace(temp);
        const globalConfig = path.join(owned.workspacePath, "release.global.npmrc");
        await writeFile(globalConfig, "preserve existing file");
        await assert.rejects(createManagerConfigFiles(owned.workspacePath), { code: "EEXIST" });
        assert.equal(await readFile(globalConfig, "utf8"), "preserve existing file");
        await cleanupOwnedWorkspace(temp, owned.runId);
    } finally {
        await rm(temp, { recursive: true, force: true });
    }
});

test("builds shell-free Windows npm and pnpm invocations with intact spaced arguments", async () => {
    const temp = await temporaryDirectory("BadgeStyler package manager paths ");
    try {
        const npm = await packageManagerFixture(temp, "npm");
        const pnpm = await packageManagerFixture(temp, "pnpm");
        const pathWithSpaces = path.join(temp, "path with spaces", "output.tgz");
        for (const [command, fixture, args, expectedCommand, expectedArgs] of [
            ["npm", npm, ["pack", "--json", pathWithSpaces], process.execPath, [npm.target, "pack", "--json", pathWithSpaces]],
            ["pnpm", pnpm, ["install", "--lockfile-only", pathWithSpaces], pnpm.target, ["install", "--lockfile-only", pathWithSpaces]]
        ]) {
            const invocation = resolveManagerInvocation(command, args, {
                platform: "win32",
                pathApi: path,
                nodeExecutable: fixture.nodeExecutable ?? process.execPath,
                shimPathResolver: () => fixture.shimPath,
                spawn: command === "npm" ? mockedNpmPrefixSpawn(path.join(temp, "missing npm prefix")) : undefined
            });
            const resolvedCommand = command === "npm" ? fixture.nodeExecutable : expectedCommand;
            assert.equal(invocation.command, resolvedCommand);
            assert.deepEqual(invocation.args, expectedArgs);
            assert.equal(invocation.shell, false);
        }

        for (const [command, fixture] of [["npm", npm], ["pnpm", pnpm]]) {
            let call;
            const output = executeManager(command, ["--version", pathWithSpaces], {}, {
                platform: "win32",
                pathApi: path,
                nodeExecutable: fixture.nodeExecutable ?? process.execPath,
                shimPathResolver: () => fixture.shimPath
            }, (executable, args, options) => {
                if (command === "npm" && args[0] === fixture.prefixScript) {
                    return { status: 0, stdout: `${path.join(temp, "missing npm prefix")}\r\n`, stderr: "" };
                }
                call = { executable, args, options };
                return { status: 0, stdout: "ok\n", stderr: "" };
            });
            assert.equal(output, "ok");
            assert.equal(call.options.shell, false);
            assert.equal(call.args.at(-1), pathWithSpaces);
        }
    } finally {
        await rm(temp, { recursive: true, force: true });
    }
});

test("accepts single-backslash shim paths and rejects doubled-backslash variants", async () => {
    const temp = await temporaryDirectory("BadgeStyler shim separators ");
    try {
        const npm = await packageManagerFixture(temp, "npm");
        const pnpm = await packageManagerFixture(temp, "pnpm");
        const resolverOptions = fixture => ({
            platform: "win32",
            pathApi: path,
            nodeExecutable: fixture.nodeExecutable ?? process.execPath,
            shimPathResolver: () => fixture.shimPath,
            spawn: mockedNpmPrefixSpawn(path.join(temp, "missing npm prefix"))
        });

        assert.equal(resolveManagerInvocation("npm", ["--version"], resolverOptions(npm)).shell, false);
        assert.equal(resolveManagerInvocation("pnpm", ["--version"], resolverOptions(pnpm)).shell, false);

        const npmContents = await readFile(npm.shimPath, "utf8");
        const npmSingleSeparator = String.raw`%~dp0\node.exe`;
        const npmDoubledSeparators = String.raw`%~dp0\\node.exe`;
        assert.ok(npmContents.includes(npmSingleSeparator));
        await writeFile(npm.shimPath, npmContents.replace(npmSingleSeparator, npmDoubledSeparators));
        assert.throws(() => resolveManagerInvocation("npm", ["--version"], resolverOptions(npm)), /invocation structure differs/);

        const pnpmContents = await readFile(pnpm.shimPath, "utf8");
        const pnpmSingleSeparator = String.raw`"%dp0%\node_modules\pnpm\pnpm.exe"`;
        const pnpmDoubledSeparators = String.raw`"%dp0%\\node_modules\\pnpm\\pnpm.exe"`;
        assert.ok(pnpmContents.includes(pnpmSingleSeparator));
        await writeFile(pnpm.shimPath, pnpmContents.replace(pnpmSingleSeparator, pnpmDoubledSeparators));
        assert.throws(() => resolveManagerInvocation("pnpm", ["--version"], resolverOptions(pnpm)), /invocation structure differs/);
    } finally {
        await rm(temp, { recursive: true, force: true });
    }
});

test("resolves the npm CLI target selected by the shim's prefix fallback", async () => {
    const temp = await temporaryDirectory("BadgeStyler npm prefix fallback ");
    try {
        const npm = await packageManagerFixture(temp, "npm");
        const prefix = path.join(temp, "global npm prefix with spaces");
        const selectedPackage = path.join(prefix, "node_modules", "npm");
        const selectedCli = path.join(selectedPackage, "bin", "npm-cli.js");
        await mkdir(path.dirname(selectedCli), { recursive: true });
        await writeFile(path.join(selectedPackage, "package.json"), JSON.stringify({ name: "npm", version: "11.21.3" }));
        await writeFile(selectedCli, "selected global npm CLI");

        const invocation = resolveManagerInvocation("npm", ["pack", "--json"], {
            platform: "win32",
            pathApi: path,
            nodeExecutable: npm.nodeExecutable,
            shimPathResolver: () => npm.shimPath,
            spawn: mockedNpmPrefixSpawn(prefix)
        });
        assert.equal(invocation.command, npm.nodeExecutable);
        assert.deepEqual(invocation.args, [selectedCli, "pack", "--json"]);
        assert.equal(invocation.shell, false);
    } finally {
        await rm(temp, { recursive: true, force: true });
    }
});

test("rejects missing, unexpected, and unsupported Windows package-manager layouts", async () => {
    const temp = await temporaryDirectory("BadgeStyler unsupported tools ");
    try {
        const npm = await packageManagerFixture(temp, "npm");
        const pnpm = await packageManagerFixture(temp, "pnpm");
        const wrongShim = path.join(temp, "wrong.cmd");
        await writeFile(wrongShim, "unsupported shim");
        assert.throws(() => resolveWindowsPackageManager("npm", wrongShim, { pathApi: path }), /expected npm\.cmd/);
        await rm(npm.target);
        assert.throws(() => resolveManagerInvocation("npm", ["--version"], {
            platform: "win32", pathApi: path, nodeExecutable: npm.nodeExecutable,
            shimPathResolver: () => npm.shimPath,
            spawn: mockedNpmPrefixSpawn(path.join(temp, "missing npm prefix"))
        }), /expected file is missing/);
        await writeFile(npm.target, "fixture entry point");
        await rm(pnpm.target);
        assert.throws(() => resolveManagerInvocation("pnpm", ["--version"], {
            platform: "win32", pathApi: path, shimPathResolver: () => pnpm.shimPath
        }), /expected file is missing/);
    } finally {
        await rm(temp, { recursive: true, force: true });
    }
});

test("rejects npm shims whose target is only mentioned or whose invocation is altered", async () => {
    const temp = await temporaryDirectory("BadgeStyler invalid npm shim ");
    try {
        const npm = await packageManagerFixture(temp, "npm");
        const canonical = await readFile(npm.shimPath, "utf8");
        const cases = [
            ["target in comment", `@ECHO OFF\r\n:: ${npm.target}\r\n`],
            ["target in unused variable", canonical.replace('"%NODE_EXE%" "%NPM_CLI_JS%" %*', '"%NODE_EXE%" "%~dp0\\node_modules\\npm\\bin\\other.js" %*')],
            ["different executable", canonical.replace('"%NODE_EXE%" "%NPM_CLI_JS%" %*', '"%~dp0\\other.exe" "%NPM_CLI_JS%" %*')],
            ["additional command", canonical.replace('"%NODE_EXE%" "%NPM_CLI_JS%" %*', 'CALL extra.exe\r\n"%NODE_EXE%" "%NPM_CLI_JS%" %*')]
        ];
        for (const [label, contents] of cases) {
            await writeFile(npm.shimPath, contents);
            assert.throws(() => resolveManagerInvocation("npm", ["--version"], {
                platform: "win32",
                pathApi: path,
                nodeExecutable: npm.nodeExecutable,
                shimPathResolver: () => npm.shimPath,
                spawn: mockedNpmPrefixSpawn(path.join(temp, "missing npm prefix"))
            }), /invocation structure differs/ , label);
        }
    } finally {
        await rm(temp, { recursive: true, force: true });
    }
});

test("rejects incorrect npm identity and pnpm version metadata", async () => {
    const temp = await temporaryDirectory("BadgeStyler incorrect manager metadata ");
    try {
        const npm = await packageManagerFixture(temp, "npm");
        const pnpm = await packageManagerFixture(temp, "pnpm");
        const npmMetadata = path.join(path.dirname(npm.shimPath), "node_modules", "npm", "package.json");
        const pnpmMetadata = path.join(path.dirname(pnpm.shimPath), "node_modules", "pnpm", "package.json");
        await writeFile(npmMetadata, JSON.stringify({ name: "not-npm", version: "11.21.3" }));
        assert.throws(() => resolveManagerInvocation("npm", ["--version"], {
            platform: "win32", pathApi: path, nodeExecutable: npm.nodeExecutable,
            shimPathResolver: () => npm.shimPath,
            spawn: mockedNpmPrefixSpawn(path.join(temp, "missing npm prefix"))
        }), /package identity is not-npm/);

        await writeFile(pnpmMetadata, JSON.stringify({ name: "pnpm", version: "12.17.0" }));
        assert.throws(() => resolveManagerInvocation("pnpm", ["--version"], {
            platform: "win32", pathApi: path, shimPathResolver: () => pnpm.shimPath
        }), /expected version 12\.18\.0/);
    } finally {
        await rm(temp, { recursive: true, force: true });
    }
});

test("retains staging argument, source SHA, and exact version validation", () => {
    assert.equal(validateSourceSha("a".repeat(40), "BadgeStyler SHA"), "a".repeat(40));
    assert.throws(() => validateSourceSha("a".repeat(39), "BadgeStyler SHA"), /40-character/);
    assert.deepEqual(parseVersion("26.14.0", "Node version"), [26, 14, 0]);
    assert.throws(() => parseVersion("26.14", "Node version"), /exact x\.y\.z/);
    assert.throws(() => parseStageArgs(["--badge-sha", "one", "--badge-sha", "two"]), /Duplicate argument/);
    assert.throws(() => assertKnownArgs(new Map([["--unknown", "value"]])), /Unknown option/);
    assert.doesNotThrow(() => assertKnownArgs(new Map([["--badge-sha", "a".repeat(40)]])));
});

test("accepts major-only Node engine minima and compares normalized versions", () => {
    assert.equal(satisfiesSimpleNodeEngine(">=22", "26.14.0"), true);
    assert.equal(satisfiesSimpleNodeEngine(">=22", "22.0.0"), true);
    assert.equal(satisfiesSimpleNodeEngine(">=22", "21.99.99"), false);
    assert.equal(satisfiesSimpleNodeEngine(">=0", "0.0.0"), true);
    assert.equal(satisfiesSimpleNodeEngine(">=22.0", "22.0.0"), true);
    assert.equal(satisfiesSimpleNodeEngine(">=22.0.0", "22.0.0"), true);
    assert.equal(satisfiesSimpleNodeEngine(">=22.0.1", "22.0.1"), true);
    assert.equal(satisfiesSimpleNodeEngine(">= 22.1", "22.1.0"), true);
});

test("rejects unsupported Node engine ranges and invalid runtime versions", () => {
    for (const expression of ["^22", ">=22 <24", "22", ">=22.0.0.1", "~22.0", ">=022", ">=22.01", ">=22.0.01"]) {
        assert.equal(satisfiesSimpleNodeEngine(expression, "26.14.0"), false, expression);
    }
    for (const version of ["26.14", "v26.14.0", "26.x.0", ""]) {
        assert.throws(() => satisfiesSimpleNodeEngine(">=22", version), /exact x\.y\.z version/);
    }
});

test("preserves and validates Git porcelain status characters and paths", () => {
    const output = " M package.json\r\n M pnpm-lock.yaml\r\n?? src/userplugins/badgeStyler/index.ts\r\n";
    const mockedSpawn = () => ({ status: 0, stdout: output, stderr: "" });

    assert.equal(execute("git", ["status"], { preserveOutput: true }, mockedSpawn), output);
    assert.equal(execute("git", ["status"], {}, mockedSpawn), output.trim());
    assert.deepEqual(parseGitPorcelainStatus(output), [
        " M package.json",
        " M pnpm-lock.yaml",
        "?? src/userplugins/badgeStyler/index.ts"
    ]);
    assert.doesNotThrow(() => validateEquicordWorkspaceStatus(output));
    assert.throws(() => validateEquicordWorkspaceStatus(" M README.md\n"), /Unexpected Equicord workspace change/);
    assert.throws(() => validateEquicordWorkspaceStatus("?? unexpected.txt\n"), /Unexpected Equicord workspace change/);
});

test("derives the current canonical 80 filenames and confirms adapter import equality", async () => {
    const resource = await readFile(path.join(projectRoot, "src/resources/artworkFiles.ts"), "utf8");
    const adapter = await readFile(path.join(projectRoot, "src/adapters/equicord/assets.ts"), "utf8");
    const names = deriveAssetManifest(resource, adapter);
    assert.equal(names.length, 80);
    assert.equal(new Set(names).size, 80);
    const evidence = await createAssetEvidence(path.join(projectRoot, "assets"), names);
    assert.equal(evidence.length, 80);
    assert.ok(evidence.every(item => /^[a-f0-9]{64}$/.test(item.sha256)));
});

test("rejects a missing adapter source file", async () => {
    const temp = await temporaryDirectory();
    try {
        await assert.rejects(stageVerifiedFile(path.join(temp, "missing.ts"), path.join(temp, "staged.ts"), "0".repeat(64)), /ENOENT/);
    } finally {
        await rm(temp, { recursive: true, force: true });
    }
});

test("rejects a missing artwork file", async () => {
    const temp = await temporaryDirectory();
    try {
        await assert.rejects(createAssetEvidence(temp, ["missing.png"]), /ENOENT/);
    } finally {
        await rm(temp, { recursive: true, force: true });
    }
});

test("rejects an asset whose hash changes after manifest creation", async () => {
    const temp = await temporaryDirectory();
    try {
        const source = path.join(temp, "source.png");
        await writeFile(source, "original content");
        const manifestHash = await sha256File(source);
        await writeFile(source, "changed after manifest creation");
        await assert.rejects(stageVerifiedFile(source, path.join(temp, "staged.png"), manifestHash), /SHA-256 mismatch/);
    } finally {
        await rm(temp, { recursive: true, force: true });
    }
});

test("rejects duplicate resource filenames", () => {
    const fixture = makeResourceAndAdapter({ duplicateResource: true });
    assert.throws(() => deriveAssetManifest(fixture.resource, fixture.adapter), /Resource map contains duplicate filename/);
});

test("rejects duplicate adapter imports", () => {
    const fixture = makeResourceAndAdapter();
    const firstImport = fixture.adapter.split("\n")[0];
    assert.throws(() => deriveAssetManifest(fixture.resource, `${fixture.adapter}\n${firstImport}`), /Adapter imports contains duplicate filename/);
});

test("rejects unsupported resource-map syntax", () => {
    const fixture = makeResourceAndAdapter({ spread: true });
    assert.throws(() => deriveAssetManifest(fixture.resource, fixture.adapter), /unsupported syntax/);
});

test("excludes unreferenced artwork from the staged asset set", async () => {
    const temp = await temporaryDirectory();
    try {
        const source = path.join(temp, "source");
        const destination = path.join(temp, "staged");
        await mkdir(source);
        await mkdir(destination);
        const selected = ["a-mini.png", "a-tooltip.svg"];
        await writeFile(path.join(source, selected[0]), "mini");
        await writeFile(path.join(source, selected[1]), "tooltip");
        await writeFile(path.join(source, "unused.png"), "not staged");
        const hashes = await createAssetEvidence(source, selected);
        const copied = await stageVerifiedFiles(source, destination, hashes.map(item => ({ source: path.basename(item.path), destination: path.basename(item.path), sha256: item.sha256 })));
        assert.equal(copied.length, 2);
        assert.deepEqual((await readdir(destination)).sort(), selected.sort());
    } finally {
        await rm(temp, { recursive: true, force: true });
    }
});

test("rejects unexpected userplugin directories and explicitly rejects badgeStylerRB", async () => {
    const temp = await temporaryDirectory();
    try {
        const userplugins = path.join(temp, "userplugins");
        await mkdir(userplugins);
        await mkdir(path.join(userplugins, "badgeStyler"));
        await assert.doesNotReject(() => assertExactEntries(userplugins, { badgeStyler: "directory" }));
        await mkdir(path.join(userplugins, "badgeStylerRB"));
        await assert.rejects(assertUserpluginAllowList(userplugins), /badgeStylerRB is explicitly forbidden/);
    } finally {
        await rm(temp, { recursive: true, force: true });
    }
});

test("rejects unexpected root and nested files", async () => {
    const temp = await temporaryDirectory();
    try {
        const userplugins = path.join(temp, "userplugins");
        await mkdir(userplugins);
        await writeFile(path.join(userplugins, "unexpected.txt"), "no");
        await assert.rejects(assertExactEntries(userplugins, { badgeStyler: "directory" }), /unexpected: unexpected.txt/);
        const plugin = path.join(temp, "badgeStyler");
        await mkdir(plugin);
        await writeFile(path.join(plugin, "index.ts"), "");
        await writeFile(path.join(plugin, "extra.ts"), "");
        await assert.rejects(assertExactEntries(plugin, { "index.ts": "file" }), /unexpected: extra.ts/);
    } finally {
        await rm(temp, { recursive: true, force: true });
    }
});

test("refuses a pre-existing plugin staging destination", async () => {
    const temp = await temporaryDirectory();
    try {
        const userplugins = path.join(temp, "userplugins");
        await mkdir(userplugins);
        await mkdir(path.join(userplugins, "badgeStyler"));
        await assert.rejects(createPluginDestination(userplugins), /must be empty/);
        assert.deepEqual(await readdir(userplugins), ["badgeStyler"]);
    } finally {
        await rm(temp, { recursive: true, force: true });
    }
});

test("creates an absent userplugins directory inside Equicord and preserves the BadgeStyler allow-list", async () => {
    const temp = await temporaryDirectory("BadgeStyler absent userplugins ");
    try {
        const equicordRoot = path.join(temp, "equicord");
        await mkdir(path.join(equicordRoot, "src"), { recursive: true });
        const userplugins = path.join(equicordRoot, "src", "userplugins");
        await assertEmptyUserpluginsDirectory(userplugins, equicordRoot);
        assert.deepEqual(await readdir(userplugins), []);

        const { pluginDirectory } = await createPluginDestination(userplugins);
        await assertUserpluginAllowList(userplugins);
        await assertExactEntries(pluginDirectory, { assets: "directory" });
        assert.equal(await realpath(userplugins), userplugins);
    } finally {
        await rm(temp, { recursive: true, force: true });
    }
});

test("accepts an existing empty userplugins directory", async () => {
    const temp = await temporaryDirectory("BadgeStyler empty userplugins ");
    try {
        const equicordRoot = path.join(temp, "equicord");
        const userplugins = path.join(equicordRoot, "src", "userplugins");
        await mkdir(userplugins, { recursive: true });
        await assertEmptyUserpluginsDirectory(userplugins, equicordRoot);
        assert.deepEqual(await readdir(userplugins), []);
    } finally {
        await rm(temp, { recursive: true, force: true });
    }
});

test("rejects non-empty userplugins and preserves unexpected content", async () => {
    const temp = await temporaryDirectory("BadgeStyler non-empty userplugins ");
    try {
        const equicordRoot = path.join(temp, "equicord");
        const userplugins = path.join(equicordRoot, "src", "userplugins");
        await mkdir(userplugins, { recursive: true });
        const sentinel = path.join(userplugins, "unexpected.txt");
        await writeFile(sentinel, "preserve this file");
        await assert.rejects(assertEmptyUserpluginsDirectory(userplugins, equicordRoot), /must be empty/);
        assert.equal(await readFile(sentinel, "utf8"), "preserve this file");
    } finally {
        await rm(temp, { recursive: true, force: true });
    }
});

test("rejects unexpected nested userplugin content without modifying it", async () => {
    const temp = await temporaryDirectory("BadgeStyler nested userplugins ");
    try {
        const equicordRoot = path.join(temp, "equicord");
        const userplugins = path.join(equicordRoot, "src", "userplugins");
        const nested = path.join(userplugins, "unexpected", "keep.txt");
        await mkdir(path.dirname(nested), { recursive: true });
        await writeFile(nested, "nested content");
        await assert.rejects(assertEmptyUserpluginsDirectory(userplugins, equicordRoot), /must be empty/);
        assert.equal(await readFile(nested, "utf8"), "nested content");
    } finally {
        await rm(temp, { recursive: true, force: true });
    }
});

test("rejects userplugins symlinks and preserves their external target", async t => {
    const temp = await temporaryDirectory("BadgeStyler unsafe userplugins ");
    try {
        const equicordRoot = path.join(temp, "equicord");
        const userplugins = path.join(equicordRoot, "src", "userplugins");
        const outside = path.join(temp, "outside");
        await mkdir(path.join(equicordRoot, "src"), { recursive: true });
        await mkdir(outside);
        const sentinel = path.join(outside, "keep.txt");
        await writeFile(sentinel, "outside content");
        try {
            await symlink(outside, userplugins, process.platform === "win32" ? "junction" : "dir");
        } catch (error) {
            if (["EPERM", "EACCES", "ENOTSUP", "EINVAL"].includes(error.code)) {
                t.skip(`directory symlinks are unavailable: ${error.code}`);
                return;
            }
            throw error;
        }
        await assert.rejects(assertEmptyUserpluginsDirectory(userplugins, equicordRoot), /real directory/);
        assert.equal(await readFile(sentinel, "utf8"), "outside content");
    } finally {
        await rm(temp, { recursive: true, force: true });
    }
});

test("rejects a symlinked src directory and leaves its external target unchanged", async t => {
    const temp = await temporaryDirectory("BadgeStyler unsafe src ");
    try {
        const equicordRoot = path.join(temp, "equicord");
        const externalSource = path.join(temp, "external-src");
        await mkdir(equicordRoot);
        await mkdir(externalSource);
        const sentinel = path.join(externalSource, "keep.txt");
        await writeFile(sentinel, "external source content");
        const entriesBefore = await readdir(externalSource);
        try {
            await symlink(externalSource, path.join(equicordRoot, "src"), process.platform === "win32" ? "junction" : "dir");
        } catch (error) {
            if (["EPERM", "EACCES", "ENOTSUP", "EINVAL"].includes(error.code)) {
                t.skip(`directory symlinks are unavailable: ${error.code}`);
                return;
            }
            throw error;
        }

        await assert.rejects(assertEmptyUserpluginsDirectory(path.join(equicordRoot, "src", "userplugins"), equicordRoot), /src must be a real directory/);
        assert.deepEqual(await readdir(externalSource), entriesBefore);
        assert.equal(await readFile(sentinel, "utf8"), "external source content");
        await assert.rejects(readdir(path.join(externalSource, "userplugins")), { code: "ENOENT" });
    } finally {
        await rm(temp, { recursive: true, force: true });
    }
});

test("rejects userplugins paths outside the isolated Equicord workspace without touching them", async () => {
    const temp = await temporaryDirectory("BadgeStyler escaped userplugins ");
    try {
        const equicordRoot = path.join(temp, "equicord");
        const escaped = path.join(temp, "outside-userplugins");
        await mkdir(path.join(equicordRoot, "src"), { recursive: true });
        await mkdir(escaped);
        const sentinel = path.join(escaped, "keep.txt");
        await writeFile(sentinel, "outside content");
        const entriesBefore = await readdir(escaped);
        await assert.rejects(assertEmptyUserpluginsDirectory(escaped, equicordRoot), /inside the isolated Equicord workspace/);
        assert.equal(await readFile(sentinel, "utf8"), "outside content");
        assert.deepEqual(await readdir(escaped), entriesBefore);
        await assert.rejects(readdir(path.join(equicordRoot, "src", "userplugins")), { code: "ENOENT" });
    } finally {
        await rm(temp, { recursive: true, force: true });
    }
});

test("rejects userplugins paired with a different Equicord root without modifying either workspace", async () => {
    const firstWorkspace = await temporaryDirectory("BadgeStyler workspace one ");
    const secondWorkspace = await temporaryDirectory("BadgeStyler workspace two ");
    try {
        const firstEquicordRoot = path.join(firstWorkspace, "equicord");
        const secondEquicordRoot = path.join(secondWorkspace, "equicord");
        const firstUserplugins = path.join(firstEquicordRoot, "src", "userplugins");
        await mkdir(path.dirname(firstUserplugins), { recursive: true });
        await mkdir(path.join(secondEquicordRoot, "src"), { recursive: true });

        await assert.rejects(assertEmptyUserpluginsDirectory(firstUserplugins, secondEquicordRoot), /inside the isolated Equicord workspace/);
        assert.deepEqual(await readdir(path.join(firstEquicordRoot, "src")), []);
        assert.deepEqual(await readdir(path.join(secondEquicordRoot, "src")), []);
        await assert.rejects(readdir(firstUserplugins), { code: "ENOENT" });
        await assert.rejects(readdir(path.join(secondEquicordRoot, "src", "userplugins")), { code: "ENOENT" });
    } finally {
        await rm(firstWorkspace, { recursive: true, force: true });
        await rm(secondWorkspace, { recursive: true, force: true });
    }
});

test("validates package version and package name", () => {
    const manifest = npmManifest();
    assert.equal(validatePackageManifest(manifest), manifest);
    assert.throws(() => validatePackageManifest({ ...manifest, version: "0.1.0" }), /Expected package version 1.0.0/);
    assert.throws(() => validatePackageManifest({ ...manifest, name: "other" }), /Expected package name badge-styler/);
});

test("staging dependency preparation imports and uses the existing package guard", async () => {
    const stagingEntry = await readFile(path.join(projectRoot, "scripts/release/stageEquicord.mjs"), "utf8");
    const stagingImport = /import\s*\{([\s\S]*?)\}\s*from\s*"\.\/staging\.mjs";/.exec(stagingEntry);
    assert.ok(stagingImport, "stageEquicord must import from staging.mjs");
    assert.match(stagingImport[1], /(?:^|\n)\s*assertNoPackageDependency\s*,?/);
    assert.match(stagingEntry, /await assertNoPackageDependency\(equicordManifest, originalLock\);/);
    await assert.rejects(assertNoPackageDependency({ dependencies: { [PACKAGE_NAME]: "*" } }, ""), /refusing to overwrite its dependency/);
});

test("derives the exact package allow-list from exports and package files", async () => {
    const temp = await temporaryDirectory();
    try {
        const manifest = npmManifest();
        await writeFile(path.join(temp, "package.json"), JSON.stringify(manifest));
        await writeFile(path.join(temp, "README.md"), "readme");
        await writeFile(path.join(temp, "LICENSE"), "license");
        await mkdir(path.join(temp, "src/core"), { recursive: true });
        await mkdir(path.join(temp, "src/resources"), { recursive: true });
        await writeFile(path.join(temp, manifest.files[0]), "core");
        await writeFile(path.join(temp, manifest.files[1]), "resources");
        const allowList = await derivePackageAllowList(temp, manifest);
        assert.deepEqual(allowList, ["LICENSE", "README.md", "package.json", ...manifest.files].sort());
    } finally {
        await rm(temp, { recursive: true, force: true });
    }
});

test("rejects missing and unexpected tarball members", () => {
    const { archive, members } = makePackageArchive({ omit: ["package/src/core/badgeRegistry.ts"] });
    assert.throws(() => validatePackageArchive(archive, members, makeNpmPackResult(members), expectedPackageSourceHashes()), /Package archive members differ/);

    const extra = makePackageArchive({ extra: ["package/assets/unexpected.png"] });
    assert.throws(() => validatePackageArchive(extra.archive, extra.members, makeNpmPackResult(extra.members), expectedPackageSourceHashes()), /Package archive members differ/);
});

test("rejects package archive identity/version mismatch", () => {
    const data = makePackageArchive();
    const entries = [];
    for (const [name, contents] of Object.entries({
        "package/package.json": JSON.stringify({ ...data.manifest, version: "0.1.0" }),
        "package/README.md": "readme",
        "package/LICENSE": "license",
        "package/src/core/badgeRegistry.ts": "export {};",
        "package/src/resources/artworkFiles.ts": "export {};"
    })) entries.push(makeTarEntry(name, contents));
    entries.push(Buffer.alloc(1024));
    const broken = gzipSync(Buffer.concat(entries));
    assert.throws(() => validatePackageArchive(broken, data.members, makeNpmPackResult(data.members), expectedPackageSourceHashes()), /Expected package version 1.0.0/);
});

test("rejects correct package members and metadata when exported source bytes are altered", () => {
    const data = makePackageArchive({ core: "export const altered = true;" });
    assert.throws(() => validatePackageArchive(data.archive, data.members, makeNpmPackResult(data.members), expectedPackageSourceHashes()), /badgeRegistry\.ts SHA-256 mismatch/);
});

test("records matching source and archive hashes for exported package files", () => {
    const data = makePackageArchive();
    const validation = validatePackageArchive(data.archive, data.members, makeNpmPackResult(data.members), expectedPackageSourceHashes());
    for (const file of PACKAGE_SOURCE_FILES) {
        assert.equal(validation.sourceHashes[file].sourceSha256, validation.sourceHashes[file].archiveSha256);
    }
});

test("rejects package archive SHA-256 mismatch", () => {
    assert.throws(() => assertSha256(Buffer.from("archive"), "0".repeat(64), "package archive"), /SHA-256 mismatch/);
});

test("checks that the pnpm lock integrity matches the actual archive bytes", () => {
    const archiveBytes = Buffer.from("verified archive bytes");
    const integrity = sha512Integrity(archiveBytes);
    const before = lockfile();
    const after = lockfile({ addBadgeStyler: true }).replace("sha512-example", integrity);
    assert.equal(validateLockfileDelta(before, after, undefined, integrity).validated, true);
    assert.throws(() => validateLockfileDelta(before, after, undefined, "sha512-incorrect"), /integrity does not match/);
});

test("rejects incorrect and absolute tarball dependency paths", async () => {
    const temp = await temporaryDirectory();
    try {
        const equicord = path.join(temp, "equicord");
        await mkdir(equicord);
        const tarball = path.join(temp, "badge-styler-1.0.0.tgz");
        await writeFile(tarball, "tar");
        await assert.rejects(validateTarballSpecifier("file:../other.tgz", equicord, tarball), /resolves to/);
        await assert.rejects(validateTarballSpecifier(`file:${tarball}`, equicord, tarball), /must be relative/);
        assert.equal(await validateTarballSpecifier("file:../badge-styler-1.0.0.tgz", equicord, tarball), "../badge-styler-1.0.0.tgz");
    } finally {
        await rm(temp, { recursive: true, force: true });
    }
});

test("rejects lockfiles with unrelated changes", () => {
    const before = lockfile();
    const after = lockfile({ addBadgeStyler: true });
    assert.equal(validateLockfileDelta(before, after).validated, true);
    assert.throws(() => validateLockfileDelta(before, lockfile({ addBadgeStyler: true, unrelated: true })), /beyond the BadgeStyler devDependency/);
});

test("rejects cleanup paths outside the owned temporary root", async () => {
    const temp = await temporaryDirectory();
    try {
        await assert.rejects(cleanupOwnedWorkspace(temp, ".."), /valid workspace run ID, not a path/);
    } finally {
        await rm(temp, { recursive: true, force: true });
    }
});

test("cleanup requires a present, valid, matching ownership marker", async () => {
    const temp = await temporaryDirectory();
    const protectedDir = await temporaryDirectory("badgestyler-protected-");
    try {
        const missingMarker = await createOwnedWorkspace(temp, [protectedDir]);
        await rm(path.join(missingMarker.workspacePath, "workspace-owner.json"));
        await assert.rejects(cleanupOwnedWorkspace(temp, missingMarker.runId, [protectedDir]), /ENOENT/);
        await assert.rejects(readFile(path.join(missingMarker.workspacePath, "workspace-owner.json")), { code: "ENOENT" });

        const invalidMarker = await createOwnedWorkspace(temp, [protectedDir]);
        await writeFile(path.join(invalidMarker.workspacePath, "workspace-owner.json"), "not-json");
        await assert.rejects(cleanupOwnedWorkspace(temp, invalidMarker.runId, [protectedDir]), /JSON/);
        assert.equal(await readFile(path.join(invalidMarker.workspacePath, "workspace-owner.json"), "utf8"), "not-json");

        const mismatchedMarker = await createOwnedWorkspace(temp, [protectedDir]);
        await writeFile(path.join(mismatchedMarker.workspacePath, "workspace-owner.json"), JSON.stringify({ ...mismatchedMarker.marker, runId: "00000000-0000-4000-8000-000000000000" }));
        await assert.rejects(cleanupOwnedWorkspace(temp, mismatchedMarker.runId, [protectedDir]), /invalid or mismatched/);
    } finally {
        await rm(temp, { recursive: true, force: true });
        await rm(protectedDir, { recursive: true, force: true });
    }
});

test("cleanup removes only the owned workspace and leaves protected and unowned directories intact", async () => {
    const temp = await temporaryDirectory();
    const protectedCheckout = await temporaryDirectory("badgestyler-protected-checkout-");
    try {
        const sentinel = path.join(protectedCheckout, "working-tree-sentinel.txt");
        await writeFile(sentinel, "preserve development checkout");
        const owned = await createOwnedWorkspace(temp, [protectedCheckout]);
        const unownedPath = path.join(temp, "unowned-workspace");
        await mkdir(unownedPath);
        await writeFile(path.join(unownedPath, "keep.txt"), "unowned");

        await cleanupOwnedWorkspace(temp, owned.runId, [protectedCheckout]);
        assert.equal((await readdir(temp)).includes(path.basename(owned.workspacePath)), false);
        assert.equal(await readFile(sentinel, "utf8"), "preserve development checkout");
        assert.equal(await readFile(path.join(unownedPath, "keep.txt"), "utf8"), "unowned");
    } finally {
        await rm(temp, { recursive: true, force: true });
        await rm(protectedCheckout, { recursive: true, force: true });
    }
});

test("failed ownership validation leaves an unowned workspace untouched", async () => {
    const temp = await temporaryDirectory();
    const protectedCheckout = await temporaryDirectory("badgestyler-protected-checkout-");
    const runId = "00000000-0000-4000-8000-000000000001";
    try {
        const unownedPath = path.join(temp, `badgestyler-e3.3-${runId}`);
        await mkdir(unownedPath);
        await writeFile(path.join(unownedPath, "keep.txt"), "unowned workspace");
        const sentinel = path.join(protectedCheckout, "working-tree-sentinel.txt");
        await writeFile(sentinel, "preserve development checkout");

        await assert.rejects(cleanupOwnedWorkspace(temp, runId, [protectedCheckout]), /ENOENT/);
        assert.equal(await readFile(path.join(unownedPath, "keep.txt"), "utf8"), "unowned workspace");
        assert.equal(await readFile(sentinel, "utf8"), "preserve development checkout");
    } finally {
        await rm(temp, { recursive: true, force: true });
        await rm(protectedCheckout, { recursive: true, force: true });
    }
});

test("refuses cleanup after the owned workspace directory is replaced", async () => {
    const temp = await temporaryDirectory();
    const protectedDir = await temporaryDirectory("badgestyler-protected-");
    try {
        const owned = await createOwnedWorkspace(temp, [protectedDir]);
        const backup = `${owned.workspacePath}-original`;
        await rename(owned.workspacePath, backup);
        await mkdir(owned.workspacePath);
        await writeFile(path.join(owned.workspacePath, "workspace-owner.json"), await readFile(path.join(backup, "workspace-owner.json")));
        await writeFile(path.join(owned.workspacePath, "keep.txt"), "replacement");
        await assert.rejects(cleanupOwnedWorkspace(temp, owned.runId, [protectedDir]), /ownership marker is invalid or mismatched/);
        assert.equal(await readFile(path.join(owned.workspacePath, "keep.txt"), "utf8"), "replacement");
    } finally {
        await rm(temp, { recursive: true, force: true });
        await rm(protectedDir, { recursive: true, force: true });
    }
});

test("refuses cleanup when the ownership marker is hard-linked", async () => {
    const temp = await temporaryDirectory();
    const protectedDir = await temporaryDirectory("badgestyler-protected-");
    try {
        const owned = await createOwnedWorkspace(temp, [protectedDir]);
        const markerPath = path.join(owned.workspacePath, "workspace-owner.json");
        const linkedCopy = path.join(temp, "owner-marker-copy.json");
        await link(markerPath, linkedCopy);
        await rm(markerPath);
        await link(linkedCopy, markerPath);
        await assert.rejects(cleanupOwnedWorkspace(temp, owned.runId, [protectedDir]), /must not be hard-linked/);
    } finally {
        await rm(temp, { recursive: true, force: true });
        await rm(protectedDir, { recursive: true, force: true });
    }
});

test("refuses cleanup when marker contents change after initial validation", async () => {
    const temp = await temporaryDirectory();
    const protectedDir = await temporaryDirectory("badgestyler-protected-");
    try {
        const owned = await createOwnedWorkspace(temp, [protectedDir]);
        const markerPath = path.join(owned.workspacePath, "workspace-owner.json");
        let iterations = 0;
        const protectedPaths = {
            [Symbol.iterator]() {
                iterations++;
                if (iterations === 2) {
                    writeFileSync(markerPath, `${JSON.stringify({ ...owned.marker, owner: "changed" }, null, 2)}\n`);
                }
                return [protectedDir][Symbol.iterator]();
            }
        };

        await assert.rejects(cleanupOwnedWorkspace(temp, owned.runId, protectedPaths), /ownership marker changed before cleanup/);
        assert.equal(JSON.parse(await readFile(markerPath, "utf8")).owner, "changed");
        assert.equal(await readdir(owned.workspacePath).then(entries => entries.includes("workspace-owner.json")), true);
    } finally {
        await rm(temp, { recursive: true, force: true });
        await rm(protectedDir, { recursive: true, force: true });
    }
});

test("rejects a tar archive containing an unsafe path", () => {
    const malicious = gzipSync(Buffer.concat([makeTarEntry("package/../../outside", "no"), Buffer.alloc(1024)]));
    assert.throws(() => inspectTarGzip(malicious), /Unsafe tar member path/);
});

test("rejects decompression beyond the configured tar size limit", () => {
    const large = gzipSync(Buffer.alloc(4096));
    assert.throws(() => inspectTarGzip(large, { maxTarBytes: 1024 }), /decompressed package archive exceeds/i);
});

test("rejects non-ustar header formats", () => {
    const entry = makeTarEntry("package/file", "body");
    entry.write("v7\0\0\0", 257, 6, "ascii");
    entry.fill(0x20, 148, 156);
    const checksum = entry.subarray(0, 512).reduce((sum, byte) => sum + byte, 0);
    entry.write(`${checksum.toString(8).padStart(6, "0")}\0 `, 148, 8, "ascii");
    assert.throws(() => inspectTarGzip(gzipSync(Buffer.concat([entry, Buffer.alloc(1024)]))), /ustar version 00/);
});

test("rejects symbolic links and hard links in tar archives", () => {
    for (const type of ["1", "2"]) {
        const archive = gzipSync(Buffer.concat([makeTarEntry("package/link", "", type), Buffer.alloc(1024)]));
        assert.throws(() => inspectTarGzip(archive), /Unsupported tar member type/);
    }
});

test("rejects malformed and unsupported PAX records", () => {
    const record = Buffer.from("12 path=a\n");
    const pax = makeTarEntry("PaxHeader", record, "x");
    assert.throws(() => inspectTarGzip(gzipSync(Buffer.concat([pax, makeTarEntry("package/a", "x"), Buffer.alloc(1024)]))), /PAX/);
});

test("rejects an unexpected explicit tar directory", () => {
    const data = makePackageArchive({ directories: ["package/unexpected/"] });
    assert.throws(() => validatePackageArchive(data.archive, data.members, makeNpmPackResult(data.members), expectedPackageSourceHashes()), /Unexpected package archive directory/);
});

