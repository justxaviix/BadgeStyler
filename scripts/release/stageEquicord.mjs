#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { readFile, readdir, realpath, writeFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

import {
    ADAPTER_FILES,
    ARTWORK_COUNT,
    PACKAGE_NAME,
    PACKAGE_SOURCE_FILES,
    PACKAGE_VERSION,
    PNPM_VERSION,
    assertEmptyUserpluginsDirectory,
    assertExactEntries,
    assertNoPackageDependency,
    assertPathsDisjoint,
    assertRegularFile,
    assertUserpluginAllowList,
    cleanupOwnedWorkspace,
    createAssetEvidence,
    createOwnedWorkspace,
    createPluginDestination,
    deriveAssetManifest,
    derivePackageAllowList,
    packageJsonWithBadgeStyler,
    sha256,
    sha256File,
    sha512Integrity,
    stageVerifiedFiles,
    validateLockfileDelta,
    validatePackageArchive,
    validateTarballSpecifier,
    validatePackageManifest,
    validatePackageLock,
    writeExclusiveJson
} from "./staging.mjs";

const SCRIPT_DIRECTORY = path.dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = await realpath(path.resolve(SCRIPT_DIRECTORY, "../.."));
const BADGESTYLER_REPOSITORY = "https://github.com/justxaviix/BadgeStyler.git";
const EQUICORD_REPOSITORY = "https://github.com/Equicord/Equicord.git";

function usage() {
    return [
        "Stage a pinned BadgeStyler adapter into a fresh temporary Equicord checkout.",
        "",
        "  node scripts/release/stageEquicord.mjs --badge-sha <40-hex> --equicord-sha <40-hex>",
        "    --temp-root <existing-absolute-directory> --protected-equicord-checkout <existing-path>",
        "    --node-version <exact-x.y.z> --npm-version <exact-x.y.z>",
        "",
        "Cleanup an owned workspace after E3.4:",
        "  node scripts/release/stageEquicord.mjs --cleanup-run-id <uuid>",
        "    --temp-root <existing-absolute-directory> --protected-equicord-checkout <existing-path>"
    ].join("\n");
}

export function parseArgs(argv) {
    const values = new Map();
    for (let index = 0; index < argv.length; index++) {
        const key = argv[index];
        if (!key.startsWith("--") || index + 1 >= argv.length || argv[index + 1].startsWith("--")) {
            throw new Error(`Invalid argument near ${key}\n${usage()}`);
        }
        if (values.has(key)) throw new Error(`Duplicate argument ${key}`);
        values.set(key, argv[++index]);
    }
    return values;
}

const STAGE_ARGUMENTS = new Set(["--badge-sha", "--equicord-sha", "--temp-root", "--protected-equicord-checkout", "--node-version", "--npm-version"]);

export function assertKnownStageArguments(args) {
    for (const key of args.keys()) if (!STAGE_ARGUMENTS.has(key)) throw new Error(`Unknown option ${key}\n${usage()}`);
}

function required(values, key) {
    const value = values.get(key);
    if (!value) throw new Error(`Missing required option ${key}\n${usage()}`);
    return value;
}

export function parseExactVersion(value, name) {
    if (!/^\d+\.\d+\.\d+$/.test(value)) throw new Error(`${name} must be an exact x.y.z version; received ${JSON.stringify(value)}`);
    return value.split(".").map(Number);
}

function atLeastVersion(actual, minimum) {
    const left = parseExactVersion(actual, "Node version");
    const right = parseExactVersion(minimum, "minimum Node version");
    for (let index = 0; index < 3; index++) {
        if (left[index] > right[index]) return true;
        if (left[index] < right[index]) return false;
    }
    return true;
}

export function satisfiesSimpleNodeEngine(engine, actual) {
    const match = /^>=\s*(0|[1-9]\d*)(?:\.(0|[1-9]\d*))?(?:\.(0|[1-9]\d*))?$/.exec(engine ?? "");
    if (!match) return false;
    const minimum = [Number(match[1]), Number(match[2] ?? 0), Number(match[3] ?? 0)];
    return atLeastVersion(actual, minimum.join("."));
}

export function execute(command, args, options = {}, spawn = spawnSync) {
    const result = spawn(command, args, {
        cwd: options.cwd,
        env: options.replaceEnvironment ? options.env : { ...process.env, ...options.env },
        encoding: "utf8",
        shell: false,
        windowsHide: true,
        maxBuffer: 16 * 1024 * 1024
    });
    if (result.error) throw new Error(`Could not run ${command}: ${result.error.message}`);
    if (result.status !== 0) {
        const details = [result.stdout?.trim(), result.stderr?.trim()].filter(Boolean).join("\n");
        throw new Error(`${command} ${args.join(" ")} failed with exit code ${result.status}${details ? `:\n${details}` : ""}`);
    }
    return options.preserveOutput ? result.stdout : result.stdout.trim();
}

function isolatedPackageManagerEnvironment(overrides, inheritedEnvironment = process.env) {
    const env = { ...inheritedEnvironment };
    for (const key of Object.keys(env)) {
        if (/^npm_config_/i.test(key)) delete env[key];
    }
    return { ...env, ...overrides };
}

function assertExpectedFile(filePath, label, pathApi) {
    let stats;
    try {
        stats = lstatSync(filePath);
    } catch (error) {
        if (error.code === "ENOENT") throw new Error(`Unsupported Windows ${label} layout: expected file is missing at ${filePath}`);
        throw error;
    }
    if (!stats.isFile() || stats.isSymbolicLink() || Boolean(stats.attributes & 0x400)) {
        throw new Error(`Unsupported Windows ${label} layout: expected a regular file at ${filePath}`);
    }
    return pathApi.resolve(filePath);
}

function findWindowsCommandShim(command, environment = process.env, pathApi = path.win32) {
    if (command !== "npm" && command !== "pnpm") throw new Error(`Unsupported package manager: ${command}`);
    const pathValue = Object.entries(environment).find(([key]) => key.toLowerCase() === "path")?.[1] ?? "";
    for (const rawDirectory of pathValue.split(pathApi.delimiter)) {
        const directory = rawDirectory.trim().replace(/^"(.*)"$/, "$1");
        if (!directory) continue;
        const candidate = pathApi.join(directory, `${command}.cmd`);
        try {
            lstatSync(candidate);
        } catch (error) {
            if (error.code === "ENOENT") continue;
            throw error;
        }
        return assertExpectedFile(candidate, `${command}.cmd shim`, pathApi);
    }
    throw new Error(`Could not find ${command}.cmd in PATH`);
}

const NPM_SHIM_LINES = [
    ":: Created by npm, please don't edit manually.",
    "@ECHO OFF",
    "",
    "SETLOCAL",
    "",
    String.raw`SET "NODE_EXE=%~dp0\node.exe"`,
    'IF NOT EXIST "%NODE_EXE%" (',
    '  SET "NODE_EXE=node"',
    ")",
    "",
    String.raw`SET "NPM_PREFIX_JS=%~dp0\node_modules\npm\bin\npm-prefix.js"`,
    String.raw`SET "NPM_CLI_JS=%~dp0\node_modules\npm\bin\npm-cli.js"`,
    'FOR /F "delims=" %%F IN (\'CALL "%NODE_EXE%" "%NPM_PREFIX_JS%"\') DO (',
    String.raw`  SET "NPM_PREFIX_NPM_CLI_JS=%%F\node_modules\npm\bin\npm-cli.js"`,
    ")",
    'IF EXIST "%NPM_PREFIX_NPM_CLI_JS%" (',
    '  SET "NPM_CLI_JS=%NPM_PREFIX_NPM_CLI_JS%"',
    ")",
    "",
    '"%NODE_EXE%" "%NPM_CLI_JS%" %*'
];

const PNPM_SHIM_LINES = [
    "@ECHO off",
    "GOTO start",
    ":find_dp0",
    "SET dp0=%~dp0",
    "EXIT /b",
    ":start",
    "SETLOCAL",
    "CALL :find_dp0",
    String.raw`"%dp0%\node_modules\pnpm\pnpm.exe"   %*`
];

function assertSupportedShim(command, shimContents) {
    const normalized = shimContents.replace(/\r\n/g, "\n").replace(/\n$/, "");
    const expected = (command === "npm" ? NPM_SHIM_LINES : PNPM_SHIM_LINES).join("\n");
    if (normalized !== expected) {
        throw new Error(`Unsupported Windows ${command}.cmd shim: invocation structure differs from the validated ${command} layout`);
    }
    const lines = normalized.split("\n");
    const invocation = lines.at(-1);
    if (command === "npm") {
        const nodePath = /^SET "NODE_EXE=(%~dp0\\node\.exe)"$/i.exec(lines[5])?.[1];
        const prefixPath = /^SET "NPM_PREFIX_JS=(%~dp0\\node_modules\\npm\\bin\\npm-prefix\.js)"$/i.exec(lines[10])?.[1];
        const defaultCliPath = /^SET "NPM_CLI_JS=(%~dp0\\node_modules\\npm\\bin\\npm-cli\.js)"$/i.exec(lines[11])?.[1];
        const fallbackSuffix = /^  SET "NPM_PREFIX_NPM_CLI_JS=%%F(\\node_modules\\npm\\bin\\npm-cli\.js)"$/i.exec(lines[13])?.[1];
        if (!nodePath || !prefixPath || !defaultCliPath || !fallbackSuffix || !/^"%NODE_EXE%" "%NPM_CLI_JS%" %\*$/i.test(invocation)) {
            throw new Error("Unsupported Windows npm.cmd shim: executable invocation is not recognized");
        }
        return { nodePath, prefixPath, defaultCliPath, fallbackSuffix, targetVariable: "NPM_CLI_JS" };
    }

    const target = /^"(%dp0%\\node_modules\\pnpm\\pnpm\.exe)" {3}%\*$/i.exec(invocation)?.[1];
    if (!target) throw new Error("Unsupported Windows pnpm.cmd shim: executable invocation is not recognized");
    return { targetPath: target, baseVariable: "dp0" };
}

function expandShimRelativePath(template, shimDirectory, pathApi) {
    const relative = template.replace(/^%~dp0\\/i, "").replace(/^%dp0%\\/i, "");
    if (relative === template || pathApi.isAbsolute(relative) || relative.split(/[\\/]/).some(part => part === ".." || !part)) {
        throw new Error(`Unsupported Windows shim target path: ${template}`);
    }
    return pathApi.join(shimDirectory, ...relative.split(/[\\/]/));
}

function findWindowsNode(environment, pathApi) {
    const pathValue = Object.entries(environment).find(([key]) => key.toLowerCase() === "path")?.[1] ?? "";
    for (const rawDirectory of pathValue.split(pathApi.delimiter)) {
        const directory = rawDirectory.trim().replace(/^"(.*)"$/, "$1");
        if (!directory) continue;
        const candidate = pathApi.join(directory, "node.exe");
        try {
            return assertExpectedFile(candidate, "Node executable", pathApi);
        } catch (error) {
            if (!/expected file is missing/.test(error.message)) throw error;
        }
    }
    throw new Error("Could not find node.exe in PATH for the validated npm shim");
}

function assertSameWindowsPath(actual, expected, pathApi, label) {
    const actualCanonical = realpathSync(actual);
    const expectedCanonical = realpathSync(expected);
    if (pathApi.resolve(actualCanonical).toLowerCase() !== pathApi.resolve(expectedCanonical).toLowerCase()) {
        throw new Error(`Unsupported Windows npm shim: ${label} differs from the active Node executable`);
    }
}

function resolveNpmPrefix(nodeExecutable, npmPrefixScript, cwd, environment, spawn, pathApi) {
    const result = spawn(nodeExecutable, [npmPrefixScript], {
        cwd,
        env: environment,
        encoding: "utf8",
        shell: false,
        windowsHide: true,
        maxBuffer: 16 * 1024 * 1024
    });
    if (result.error) throw new Error(`Could not resolve npm shim prefix: ${result.error.message}`);
    if (result.status !== 0) throw new Error(`Could not resolve npm shim prefix (exit ${result.status}): ${result.stderr?.trim() ?? ""}`);
    const output = result.stdout ?? "";
    const prefixLines = output.replace(/\r\n/g, "\n").split("\n").filter(Boolean);
    if (prefixLines.length !== 1 || !pathApi.isAbsolute(prefixLines[0])) {
        throw new Error("Unsupported Windows npm shim: npm-prefix.js did not return one absolute prefix");
    }
    return prefixLines[0];
}

export function resolveWindowsPackageManager(command, shimPath, {
    nodeExecutable = process.execPath,
    pathApi = path.win32,
    cwd,
    environment = process.env,
    spawn = spawnSync
} = {}) {
    if (command !== "npm" && command !== "pnpm") throw new Error(`Unsupported package manager: ${command}`);
    const resolvedShim = assertExpectedFile(shimPath, `${command}.cmd shim`, pathApi);
    if (pathApi.basename(resolvedShim).toLowerCase() !== `${command}.cmd`) {
        throw new Error(`Unsupported Windows ${command} shim: expected ${command}.cmd, received ${resolvedShim}`);
    }
    const shimContents = readFileSync(resolvedShim, "utf8");
    const shimInvocation = assertSupportedShim(command, shimContents);
    const packageRoot = pathApi.join(pathApi.dirname(resolvedShim), "node_modules", command);
    const packageManifestPath = pathApi.join(packageRoot, "package.json");
    assertExpectedFile(packageManifestPath, `${command} package metadata`, pathApi);
    let packageManifest;
    try {
        packageManifest = JSON.parse(readFileSync(packageManifestPath, "utf8"));
    } catch (error) {
        throw new Error(`Could not read installed Windows ${command} package metadata: ${error.message}`);
    }
    if (packageManifest.name !== command) throw new Error(`Unsupported Windows ${command} layout: package identity is ${packageManifest.name ?? "<missing>"}`);
    if (command === "pnpm" && packageManifest.version !== PNPM_VERSION) {
        throw new Error(`Unsupported Windows pnpm layout: expected version ${PNPM_VERSION}, received ${packageManifest.version ?? "<missing>"}`);
    }

    if (command === "npm") {
        const shimDirectory = pathApi.dirname(resolvedShim);
        const adjacentNode = expandShimRelativePath(shimInvocation.nodePath, shimDirectory, pathApi);
        const shimNode = existsSync(adjacentNode)
            ? assertExpectedFile(adjacentNode, "Node executable", pathApi)
            : findWindowsNode(environment, pathApi);
        assertSameWindowsPath(shimNode, nodeExecutable, pathApi, "NODE_EXE");
        const prefixScript = assertExpectedFile(expandShimRelativePath(shimInvocation.prefixPath, shimDirectory, pathApi), "npm prefix helper", pathApi);
        const localCliPath = assertExpectedFile(expandShimRelativePath(shimInvocation.defaultCliPath, shimDirectory, pathApi), "npm CLI", pathApi);
        const globalPrefix = resolveNpmPrefix(shimNode, prefixScript, cwd, environment, spawn, pathApi);
        const globalCliPath = pathApi.join(globalPrefix, ...shimInvocation.fallbackSuffix.slice(1).split("\\"));
        let cliPath = localCliPath;
        if (existsSync(globalCliPath)) cliPath = assertExpectedFile(globalCliPath, "npm CLI selected by shim", pathApi);
        const selectedPackageRoot = pathApi.dirname(pathApi.dirname(cliPath));
        const selectedManifest = JSON.parse(readFileSync(assertExpectedFile(pathApi.join(selectedPackageRoot, "package.json"), "selected npm package metadata", pathApi), "utf8"));
        if (selectedManifest.name !== "npm") throw new Error(`Unsupported Windows npm shim: selected package identity is ${selectedManifest.name ?? "<missing>"}`);
        return { command: nodeExecutable, argsPrefix: [cliPath], shell: false };
    }

    const executablePath = assertExpectedFile(expandShimRelativePath(shimInvocation.targetPath, pathApi.dirname(resolvedShim), pathApi), "pnpm executable", pathApi);
    return { command: executablePath, argsPrefix: [], shell: false };
}

export function resolvePackageManagerInvocation(command, args, {
    platform = process.platform,
    environment = process.env,
    nodeExecutable = process.execPath,
    shimPathResolver = name => findWindowsCommandShim(name, environment),
    pathApi = path.win32,
    cwd,
    spawn = spawnSync
} = {}) {
    if (command !== "npm" && command !== "pnpm") throw new Error(`Unsupported package manager: ${command}`);
    if (!Array.isArray(args) || args.some(argument => typeof argument !== "string")) throw new Error("Package manager arguments must be an array of strings");
    const resolved = platform === "win32"
        ? resolveWindowsPackageManager(command, shimPathResolver(command), { nodeExecutable, pathApi, cwd, environment, spawn })
        : { command, argsPrefix: [], shell: false };
    return { command: resolved.command, args: [...resolved.argsPrefix, ...args], shell: false };
}

export function executePackageManager(command, args, options = {}, resolverOptions = {}, spawn = spawnSync) {
    const environment = options.env ?? isolatedPackageManagerEnvironment({});
    const invocation = resolvePackageManagerInvocation(command, args, {
        ...resolverOptions,
        environment,
        cwd: options.cwd,
        spawn
    });
    return execute(invocation.command, invocation.args, { ...options, env: environment, replaceEnvironment: true }, spawn);
}

function versionCommand(command, args, configPaths) {
    return executePackageManager(command, args, {
        env: packageManagerEnvironment(configPaths, { COREPACK_ENABLE_NETWORK: "0" })
    });
}

export async function createIsolatedNpmConfigFiles(workspacePath) {
    const canonicalWorkspace = await realpath(workspacePath);
    const paths = {
        userConfig: path.join(canonicalWorkspace, "release.user.npmrc"),
        globalConfig: path.join(canonicalWorkspace, "release.global.npmrc")
    };
    for (const [scope, filePath] of Object.entries(paths)) {
        await writeFile(filePath, "", { flag: "wx" });
        const stats = await assertRegularFile(filePath);
        const canonicalFile = await realpath(filePath);
        if (path.dirname(canonicalFile) !== canonicalWorkspace || stats.size !== 0 || (await readFile(canonicalFile)).length !== 0) {
            throw new Error(`Isolated npm ${scope} configuration is invalid: ${filePath}`);
        }
    }
    return paths;
}

export function packageManagerEnvironment(configPaths, overrides = {}, inheritedEnvironment = process.env) {
    if (!configPaths?.userConfig || !configPaths?.globalConfig || configPaths.userConfig === configPaths.globalConfig) {
        throw new Error("Isolated npm user and global config paths must be present and distinct");
    }
    return isolatedPackageManagerEnvironment({
        ...overrides,
        npm_config_userconfig: configPaths.userConfig,
        npm_config_globalconfig: configPaths.globalConfig
    }, inheritedEnvironment);
}

export function npmPackEnvironment(workspacePath, configPaths, inheritedEnvironment = process.env) {
    return packageManagerEnvironment(configPaths, { npm_config_pack_destination: workspacePath }, inheritedEnvironment);
}

export function pnpmInstallEnvironment(configPaths, inheritedEnvironment = process.env) {
    return packageManagerEnvironment(configPaths, {
        COREPACK_ENABLE_NETWORK: "0",
        NODE_ENV: "development"
    }, inheritedEnvironment);
}

function validateToolchain(nodeVersion, npmVersion, npmConfigPaths) {
    parseExactVersion(nodeVersion, "Configured Node version");
    parseExactVersion(npmVersion, "Configured npm version");
    const actualNode = process.versions.node;
    if (actualNode !== nodeVersion) throw new Error(`Node toolchain mismatch: expected ${nodeVersion}, running ${actualNode}`);
    if (!atLeastVersion(actualNode, "22.18.0")) throw new Error(`BadgeStyler requires Node >=22.18.0; running ${actualNode}`);
    const actualNpm = versionCommand("npm", ["--version"], npmConfigPaths);
    if (actualNpm !== npmVersion) throw new Error(`npm toolchain mismatch: expected ${npmVersion}, found ${actualNpm}`);
    const actualPnpm = versionCommand("pnpm", ["--version"], npmConfigPaths);
    if (actualPnpm !== PNPM_VERSION) throw new Error(`pnpm toolchain mismatch: expected ${PNPM_VERSION}, found ${actualPnpm}`);
    return { node: actualNode, npm: actualNpm, pnpm: actualPnpm };
}

function runGit(args, cwd, options = {}) {
    return execute("git", args, { cwd, ...options });
}

export function validateFullCommitSha(value, name) {
    if (!/^[0-9a-f]{40}$/i.test(value)) throw new Error(`${name} must be an explicit full 40-character commit SHA`);
    return value.toLowerCase();
}

async function validateBadgeStylerSource(sourceDirectory, expectedSha) {
    const gitRoot = await realpath(runGit(["rev-parse", "--show-toplevel"], sourceDirectory));
    if (gitRoot !== sourceDirectory) throw new Error(`BadgeStyler package root is not the Git checkout root: ${gitRoot}`);
    const actualSha = runGit(["rev-parse", "--verify", "HEAD"], sourceDirectory).toLowerCase();
    if (actualSha !== expectedSha) throw new Error(`BadgeStyler source SHA mismatch: expected ${expectedSha}, found ${actualSha}`);
    const status = runGit(["status", "--porcelain=v1", "--untracked-files=all"], sourceDirectory, { preserveOutput: true });
    if (status) throw new Error(`BadgeStyler checkout is not clean at ${actualSha}; refusing to package uncommitted source:\n${status}`);
    const manifest = JSON.parse((await readFile(path.join(sourceDirectory, "package.json"), "utf8")).replace(/^\uFEFF/, ""));
    validatePackageManifest(manifest);
    try {
        await assertRegularFile(path.join(sourceDirectory, ".npmrc"));
        throw new Error("BadgeStyler release source must not contain a project .npmrc");
    } catch (error) {
        if (error.code !== "ENOENT") throw error;
    }
    await validatePackageLock(sourceDirectory, manifest);
    const packageAllowList = await derivePackageAllowList(sourceDirectory, manifest);
    for (const file of ADAPTER_FILES) await assertRegularFile(path.join(sourceDirectory, "src", "adapters", "equicord", file));
    await assertRegularFile(path.join(sourceDirectory, "src", "core", "badgeRegistry.ts"));
    await assertRegularFile(path.join(sourceDirectory, "src", "resources", "artworkFiles.ts"));
    return { manifest, packageAllowList };
}

async function validateProtectedEquicordCheckout(checkoutPath) {
    const checkout = await realpath(checkoutPath);
    const manifest = JSON.parse((await readFile(path.join(checkout, "package.json"), "utf8")).replace(/^\uFEFF/, ""));
    if (manifest.name !== "equicord") throw new Error(`Protected Equicord checkout must have package name equicord: ${checkout}`);
    const gitRoot = await realpath(runGit(["rev-parse", "--show-toplevel"], checkout));
    if (gitRoot !== checkout) throw new Error(`Protected Equicord path is not the checkout root: ${gitRoot}`);
    return checkout;
}

async function runNpmPack(workspacePath, packageSourceDirectory, packageAllowList, packageManifest, npmConfigPaths, packageSourceHashes) {
    const expectedArchive = path.join(workspacePath, `${PACKAGE_NAME}-${PACKAGE_VERSION}.tgz`);
    const accidentalArchive = path.join(packageSourceDirectory, `${PACKAGE_NAME}-${PACKAGE_VERSION}.tgz`);
    try {
        await assertRegularFile(expectedArchive);
        throw new Error(`Refusing to overwrite an existing package archive: ${expectedArchive}`);
    } catch (error) {
        if (error.code !== "ENOENT") throw error;
    }
    const stdout = executePackageManager("npm", ["pack", "--json", "--ignore-scripts"], {
        cwd: packageSourceDirectory,
        env: npmPackEnvironment(workspacePath, npmConfigPaths)
    });
    let output;
    try {
        output = JSON.parse(stdout);
    } catch (error) {
        throw new Error(`npm pack --json returned invalid JSON: ${error.message}`);
    }
    const result = Array.isArray(output) ? output[0] : output;
    if (!result || typeof result !== "object") throw new Error("npm pack --json returned no package result");
    const archivePath = expectedArchive;
    try {
        await assertRegularFile(accidentalArchive);
        throw new Error(`npm pack wrote into its source checkout instead of the isolated workspace: ${accidentalArchive}`);
    } catch (error) {
        if (error.code !== "ENOENT") throw error;
    }
    await assertRegularFile(archivePath);
    const archive = await readFile(archivePath);
    const archiveValidation = validatePackageArchive(archive, packageAllowList, result, packageSourceHashes);
    if (result.name !== packageManifest.name || result.version !== packageManifest.version) throw new Error("Generated archive identity differs from package.json");
    return {
        path: archivePath,
        filename: path.basename(archivePath),
        sha256: sha256(archive),
        members: packageAllowList,
        sourceHashes: archiveValidation.sourceHashes
    };
}

function parseUserpluginState(userpluginsDirectory) {
    return readdir(userpluginsDirectory, { withFileTypes: true });
}

async function clonePinnedRepository(repository, expectedSha, checkoutDirectory, label) {
    execute("git", ["clone", "--no-checkout", "--filter=blob:none", "--no-tags", repository, checkoutDirectory]);
    runGit(["fetch", "--no-tags", "origin", expectedSha], checkoutDirectory);
    runGit(["checkout", "--detach", expectedSha], checkoutDirectory);
    const actualSha = runGit(["rev-parse", "--verify", "HEAD"], checkoutDirectory).toLowerCase();
    if (actualSha !== expectedSha) throw new Error(`${label} checkout SHA mismatch: expected ${expectedSha}, found ${actualSha}`);
    const status = runGit(["status", "--porcelain=v1", "--untracked-files=all"], checkoutDirectory, { preserveOutput: true });
    if (status) throw new Error(`Fresh ${label} checkout is not clean:\n${status}`);
    return checkoutDirectory;
}

async function prepareEquicordDependency(equicordDirectory, archivePath, npmConfigPaths) {
    const packagePath = path.join(equicordDirectory, "package.json");
    const lockPath = path.join(equicordDirectory, "pnpm-lock.yaml");
    const equicordManifest = JSON.parse((await readFile(packagePath, "utf8")).replace(/^\uFEFF/, ""));
    if (equicordManifest.name !== "equicord") throw new Error(`Expected Equicord package, found ${equicordManifest.name ?? "<missing>"}`);
    if (equicordManifest.packageManager !== `pnpm@${PNPM_VERSION}`) throw new Error(`Equicord must pin pnpm@${PNPM_VERSION}`);
    if (!satisfiesSimpleNodeEngine(equicordManifest.engines?.node, process.versions.node)) throw new Error(`Equicord Node engine is unsupported by the running Node version: ${equicordManifest.engines?.node ?? "<missing>"}`);
    try {
        await assertRegularFile(path.join(equicordDirectory, ".npmrc"));
        throw new Error("Pinned Equicord source contains an unsupported root .npmrc");
    } catch (error) {
        if (error.code !== "ENOENT") throw error;
    }
    const originalLock = await readFile(lockPath, "utf8");
    await assertNoPackageDependency(equicordManifest, originalLock);
    const specifier = `file:${path.relative(equicordDirectory, archivePath).split(path.sep).join("/")}`;
    await validateTarballSpecifier(specifier, equicordDirectory, archivePath);
    const updatedManifest = packageJsonWithBadgeStyler(equicordManifest, specifier);
    const manifestBytes = `${JSON.stringify(updatedManifest, null, 4)}\n`;
    await writeFile(packagePath, manifestBytes);

    executePackageManager("pnpm", ["install", "--lockfile-only", "--ignore-scripts", "--no-frozen-lockfile"], {
        cwd: equicordDirectory,
        env: pnpmInstallEnvironment(npmConfigPaths)
    });

    const afterManifest = JSON.parse((await readFile(packagePath, "utf8")).replace(/^\uFEFF/, ""));
    if (JSON.stringify(afterManifest) !== JSON.stringify(updatedManifest)) throw new Error("pnpm changed Equicord package.json beyond the intended BadgeStyler devDependency");
    const updatedLock = await readFile(lockPath, "utf8");
    const archiveHash = await sha256File(archivePath);
    const lockValidation = validateLockfileDelta(originalLock, updatedLock, specifier, sha512Integrity(await readFile(archivePath)));
    return {
        specifier,
        lockValidation,
        lockfileSha256: sha256(updatedLock),
        archiveSha256AfterLock: archiveHash
    };
}

export function parseGitPorcelainStatus(output) {
    return output.split(/\r?\n/).filter(line => line.length > 0);
}

export function validateEquicordWorkspaceStatus(output) {
    const lines = parseGitPorcelainStatus(output);
    for (const line of lines) {
        if (line.length < 4) throw new Error(`Unexpected Equicord workspace change after staging: ${line}`);
        const filePath = line.slice(3).replaceAll("\\", "/");
        if (filePath === "package.json" || filePath === "pnpm-lock.yaml" || filePath.startsWith("src/userplugins/badgeStyler/")) continue;
        throw new Error(`Unexpected Equicord workspace change after staging: ${line}`);
    }
}

function validateEquicordWorkspaceChanges(equicordDirectory) {
    const output = runGit(["status", "--porcelain=v1", "--untracked-files=all"], equicordDirectory, { preserveOutput: true });
    validateEquicordWorkspaceStatus(output);
}

async function listUnreferencedAssetEntries(assetDirectory, referencedNames) {
    const entries = await readdir(assetDirectory, { withFileTypes: true });
    for (const entry of entries) {
        if (entry.isSymbolicLink() || !entry.isFile()) throw new Error(`Unsupported asset source entry: ${entry.name}`);
    }
    return entries.filter(entry => !referencedNames.includes(entry.name)).map(entry => entry.name).sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
}

async function stageRelease(args) {
    const badgeSha = validateFullCommitSha(required(args, "--badge-sha"), "BadgeStyler SHA");
    const equicordSha = validateFullCommitSha(required(args, "--equicord-sha"), "Equicord SHA");
    const tempRootInput = required(args, "--temp-root");
    const protectedEquicordInput = required(args, "--protected-equicord-checkout");
    const nodeExpected = required(args, "--node-version");
    const npmExpected = required(args, "--npm-version");

    if (!path.isAbsolute(tempRootInput)) throw new Error("--temp-root must be an absolute path");
    const protectedEquicord = await validateProtectedEquicordCheckout(protectedEquicordInput);
    const badgeRoot = await realpath(PACKAGE_ROOT);
    const tempRoot = await realpath(tempRootInput);
    assertPathsDisjoint(tempRoot, badgeRoot, "Temporary root");
    assertPathsDisjoint(tempRoot, protectedEquicord, "Temporary root");

    await validateBadgeStylerSource(PACKAGE_ROOT, badgeSha);

    const owner = await createOwnedWorkspace(tempRoot, [badgeRoot, protectedEquicord]);
    let success = false;
    let stagingError;
    try {
        const npmConfigPaths = await createIsolatedNpmConfigFiles(owner.workspacePath);
        const toolchain = validateToolchain(nodeExpected, npmExpected, npmConfigPaths);
        const badgeSourceDirectory = path.join(owner.workspacePath, "badge-styler-source");
        await clonePinnedRepository(BADGESTYLER_REPOSITORY, badgeSha, badgeSourceDirectory, "BadgeStyler");
        const { manifest: badgePackage, packageAllowList } = await validateBadgeStylerSource(badgeSourceDirectory, badgeSha);
        const resourceText = await readFile(path.join(badgeSourceDirectory, "src/resources/artworkFiles.ts"), "utf8");
        const adapterText = await readFile(path.join(badgeSourceDirectory, "src/adapters/equicord/assets.ts"), "utf8");
        const assetNames = deriveAssetManifest(resourceText, adapterText, ARTWORK_COUNT);
        const assetDirectory = path.join(badgeSourceDirectory, "assets");
        const assetEvidence = await createAssetEvidence(assetDirectory, assetNames);
        const excludedAssets = await listUnreferencedAssetEntries(assetDirectory, assetNames);
        const adapterEvidence = [];
        for (const filename of ADAPTER_FILES) {
            const filePath = path.join(badgeSourceDirectory, "src/adapters/equicord", filename);
            adapterEvidence.push({ path: `src/adapters/equicord/${filename}`, sha256: await sha256File(filePath) });
        }
        const packageSourceHashes = Object.fromEntries(await Promise.all(PACKAGE_SOURCE_FILES.map(async file => [file, await sha256File(path.join(badgeSourceDirectory, file))])));

        const packageArchive = await runNpmPack(owner.workspacePath, badgeSourceDirectory, packageAllowList, badgePackage, npmConfigPaths, packageSourceHashes);
        await validateBadgeStylerSource(badgeSourceDirectory, badgeSha);
        const equicordDirectory = await clonePinnedRepository(EQUICORD_REPOSITORY, equicordSha, path.join(owner.workspacePath, "equicord"), "Equicord");
        const userpluginsDirectory = path.join(equicordDirectory, "src/userplugins");
        await assertEmptyUserpluginsDirectory(userpluginsDirectory, equicordDirectory);
        const { pluginDirectory, assetDirectory: stagedAssetDirectory } = await createPluginDestination(userpluginsDirectory);

        const stagedAdapter = await stageVerifiedFiles(path.join(badgeSourceDirectory, "src/adapters/equicord"), pluginDirectory,
            adapterEvidence.map(item => ({ source: path.basename(item.path), destination: path.basename(item.path), sha256: item.sha256 })));
        const stagedAssets = await stageVerifiedFiles(assetDirectory, stagedAssetDirectory,
            assetEvidence.map(item => ({ source: path.basename(item.path), destination: path.basename(item.path), sha256: item.sha256 })));

        await assertUserpluginAllowList(userpluginsDirectory);
        await assertExactEntries(pluginDirectory, { "index.ts": "file", "settings.ts": "file", "assets.ts": "file", assets: "directory" }, "BadgeStyler plugin directory");
        await assertExactEntries(stagedAssetDirectory, Object.fromEntries(assetNames.map(filename => [filename, "file"])), "BadgeStyler assets directory");

        const dependency = await prepareEquicordDependency(equicordDirectory, packageArchive.path, npmConfigPaths);
        if (dependency.archiveSha256AfterLock !== packageArchive.sha256) throw new Error("BadgeStyler package archive changed while the dependency lock was being prepared");
        validateEquicordWorkspaceChanges(equicordDirectory);
        await assertUserpluginAllowList(userpluginsDirectory);
        await assertExactEntries(pluginDirectory, { "index.ts": "file", "settings.ts": "file", "assets.ts": "file", assets: "directory" }, "BadgeStyler plugin handoff contents");
        await assertExactEntries(stagedAssetDirectory, Object.fromEntries(assetNames.map(filename => [filename, "file"])), "BadgeStyler assets handoff contents");

        const actualUserplugins = (await parseUserpluginState(userpluginsDirectory)).map(entry => entry.name).sort();
        if (actualUserplugins.includes("badgeStylerRB")) throw new Error("badgeStylerRB is forbidden in the release workspace");
        const evidence = {
            schemaVersion: 1,
            runId: owner.runId,
            workspaceIdentity: { path: owner.workspacePath, owner: owner.marker.owner },
            sourceRevisions: { badgeStyler: badgeSha, equicord: equicordSha },
            package: {
                name: badgePackage.name,
                version: badgePackage.version,
                private: badgePackage.private,
                archive: packageArchive.filename,
                archiveSha256: packageArchive.sha256,
                sourceFiles: packageArchive.sourceHashes,
                members: packageArchive.members
            },
            toolchain,
            adapter: { sourceAndStagedHashes: adapterEvidence.map((item, index) => ({ ...item, stagedSha256: stagedAdapter[index].sha256 })) },
            assets: {
                count: assetNames.length,
                manifest: assetEvidence.map((item, index) => ({ ...item, stagedSha256: stagedAssets[index].sha256 })),
                excludedSourceEntries: excludedAssets
            },
            userplugins: {
                allowedDirectories: ["badgeStyler"],
                actualDirectories: actualUserplugins,
                badgeStylerRBExcluded: !actualUserplugins.includes("badgeStylerRB"),
                validation: "passed"
            },
            dependency: {
                name: PACKAGE_NAME,
                kind: "devDependency",
                specifier: dependency.specifier,
                lockfileSha256: dependency.lockfileSha256,
                lockfileValidation: dependency.lockValidation
            }
        };
        await writeExclusiveJson(path.join(owner.workspacePath, "staging-manifest.json"), evidence);
        success = true;
        return { runId: owner.runId, workspacePath: owner.workspacePath, manifestPath: path.join(owner.workspacePath, "staging-manifest.json"), evidence };
    } catch (error) {
        stagingError = error;
        throw error;
    } finally {
        if (!success) {
            try {
                await cleanupOwnedWorkspace(tempRoot, owner.runId, [badgeRoot, protectedEquicord]);
            } catch (cleanupError) {
                throw new AggregateError([stagingError, cleanupError], `Staging failed; workspace was left intact at ${owner.workspacePath}. Cleanup failed: ${cleanupError.message}`);
            }
        }
    }
}

async function runCli() {
    const args = parseArgs(process.argv.slice(2));
    const tempRoot = required(args, "--temp-root");
    const protectedEquicord = required(args, "--protected-equicord-checkout");
    const cleanupRunId = args.get("--cleanup-run-id");

    if (cleanupRunId) {
        if (args.size !== 3) throw new Error(`Cleanup accepts only --cleanup-run-id, --temp-root, and --protected-equicord-checkout\n${usage()}`);
        if (!path.isAbsolute(tempRoot)) throw new Error("--temp-root must be an absolute path");
        const badgeRoot = await realpath(PACKAGE_ROOT);
        const protectedRoot = await validateProtectedEquicordCheckout(protectedEquicord);
        const workspace = await cleanupOwnedWorkspace(tempRoot, cleanupRunId, [badgeRoot, protectedRoot]);
        process.stdout.write(`${JSON.stringify({ cleaned: workspace, runId: cleanupRunId })}\n`);
        return;
    }

    assertKnownStageArguments(args);
    const result = await stageRelease(args);
    process.stdout.write(`${JSON.stringify({ runId: result.runId, workspacePath: result.workspacePath, manifestPath: result.manifestPath })}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    runCli().catch(error => {
        process.stderr.write(`[BadgeStyler staging] ${error.stack ?? error.message}\n`);
        process.exitCode = 1;
    });
}

