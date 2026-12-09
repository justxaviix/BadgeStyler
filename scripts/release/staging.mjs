import { constants as fsConstants } from "node:fs";
import { copyFile, lstat, mkdir, open, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { gunzipSync } from "node:zlib";
import path from "node:path";

import ts from "typescript";

export const PACKAGE_NAME = "badge-styler";
export const PACKAGE_VERSION = "1.0.0";
export const PNPM_VERSION = "12.18.0";
export const EXPECTED_EXPORTS = Object.freeze({
    "./core": "./src/core/badgeRegistry.ts",
    "./resources": "./src/resources/artworkFiles.ts"
});
export const ADAPTER_FILES = Object.freeze(["index.ts", "settings.ts", "assets.ts"]);
export const ARTWORK_COUNT = 80;
export const PACKAGE_SOURCE_FILES = Object.freeze(["src/core/badgeRegistry.ts", "src/resources/artworkFiles.ts"]);
export const CATEGORY_COUNT = 4;
export const TIERS_PER_CATEGORY = 10;
const MAX_ARCHIVE_BYTES = 16 * 1024 * 1024;
const MAX_TAR_BYTES = 32 * 1024 * 1024;
const WORKSPACE_PREFIX = "badgestyler-e3.3-";
const OWNERSHIP_FILE = "workspace-owner.json";

function fail(message) {
    throw new Error(message);
}

function compareStrings(left, right) {
    return left < right ? -1 : left > right ? 1 : 0;
}

function normalizePath(value) {
    return path.resolve(value);
}

export function isPathWithin(parent, candidate) {
    const relative = path.relative(normalizePath(parent), normalizePath(candidate));
    return relative === "" || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`));
}

export function assertPathsDisjoint(left, right, label = "protected path") {
    const a = normalizePath(left);
    const b = normalizePath(right);
    if (isPathWithin(a, b) || isPathWithin(b, a)) fail(`${label} overlaps the staging workspace: ${a} <-> ${b}`);
}

function isReparsePoint(stats) {
    return stats.isSymbolicLink() || Boolean(stats.attributes & 0x400);
}

export async function assertRegularFile(filePath) {
    const stats = await lstat(filePath);
    if (!stats.isFile() || isReparsePoint(stats)) fail(`Expected a regular, non-link file: ${filePath}`);
    return stats;
}

async function readRegularFile(filePath) {
    const before = await assertRegularFile(filePath);
    const noFollow = typeof fsConstants.O_NOFOLLOW === "number" ? fsConstants.O_NOFOLLOW : 0;
    const handle = await open(filePath, fsConstants.O_RDONLY | noFollow);
    let contents;
    try {
        const opened = await handle.stat();
        if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino) fail(`File was replaced while being opened: ${filePath}`);
        contents = await handle.readFile();
    } finally {
        await handle.close();
    }
    const after = await assertRegularFile(filePath);
    if (before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) fail(`File changed while being read: ${filePath}`);
    return contents;
}

export function sha256(contents) {
    return createHash("sha256").update(contents).digest("hex");
}

export function sha512Integrity(contents) {
    return `sha512-${createHash("sha512").update(contents).digest("base64")}`;
}

export function parseJsonText(text, label) {
    try {
        return JSON.parse(text.replace(/^\uFEFF/, ""));
    } catch (error) {
        if (error instanceof SyntaxError) fail(`${label} is invalid JSON: ${error.message}`);
        throw error;
    }
}

export async function sha256File(filePath) {
    return sha256(await readRegularFile(filePath));
}

export function assertSha256(contents, expected, label = "content") {
    const actual = sha256(contents);
    if (actual !== expected) fail(`${label} SHA-256 mismatch: expected ${expected}, received ${actual}`);
    return actual;
}

function parseTypeScript(sourceText, fileName) {
    const source = ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    if (source.parseDiagnostics.length) {
        const diagnostics = source.parseDiagnostics.map(diagnostic => ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")).join("; ");
        fail(`Could not parse ${fileName}: ${diagnostics}`);
    }
    return source;
}

function objectProperties(node, label) {
    if (!ts.isObjectLiteralExpression(node)) fail(`${label} must be an object literal`);
    const result = new Map();
    for (const property of node.properties) {
        if (!ts.isPropertyAssignment(property) || ts.isComputedPropertyName(property.name)) {
            fail(`${label} contains unsupported syntax; only direct properties are allowed`);
        }
        const nameNode = property.name;
        if (!ts.isIdentifier(nameNode) && !ts.isStringLiteral(nameNode)) fail(`${label} contains an unsupported property name`);
        const name = nameNode.text;
        if (result.has(name)) fail(`${label} contains duplicate property ${JSON.stringify(name)}`);
        result.set(name, property.initializer);
    }
    return result;
}

function getResourceObject(source) {
    let initializer;
    for (const statement of source.statements) {
        if (!ts.isVariableStatement(statement)) continue;
        for (const declaration of statement.declarationList.declarations) {
            if (ts.isIdentifier(declaration.name) && declaration.name.text === "BADGE_ARTWORK_FILES") {
                if (initializer) fail("Resource source declares BADGE_ARTWORK_FILES more than once");
                initializer = declaration.initializer;
            }
        }
    }
    if (!initializer) fail("Resource source does not declare BADGE_ARTWORK_FILES");
    while (ts.isAsExpression(initializer) || ts.isSatisfiesExpression(initializer) || ts.isParenthesizedExpression(initializer)) {
        initializer = initializer.expression;
    }
    if (!ts.isObjectLiteralExpression(initializer)) fail("BADGE_ARTWORK_FILES must be a static object literal");
    return initializer;
}

function validateFilename(filename, label) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*\.(?:png|svg)$/.test(filename) || filename === "." || filename === "..") {
        fail(`${label} is not a simple supported artwork filename: ${JSON.stringify(filename)}`);
    }
    if (filename.includes("..") && filename.split(".").includes("..")) fail(`${label} contains a path component`);
}

function deriveResourceFilenames(resourceText) {
    const source = parseTypeScript(resourceText, "artworkFiles.ts");
    const categories = objectProperties(getResourceObject(source), "BADGE_ARTWORK_FILES");
    if (categories.size !== CATEGORY_COUNT) fail(`Expected ${CATEGORY_COUNT} artwork categories, found ${categories.size}`);
    const filenames = [];

    for (const [category, categoryValue] of categories) {
        const tiers = objectProperties(categoryValue, `category ${category}`);
        if (tiers.size !== TIERS_PER_CATEGORY) fail(`Expected ${TIERS_PER_CATEGORY} tiers in ${category}, found ${tiers.size}`);
        for (const [tier, tierValue] of tiers) {
            const fields = objectProperties(tierValue, `${category}.${tier}`);
            if (fields.size !== 2 || !fields.has("mini") || !fields.has("tooltip")) {
                fail(`${category}.${tier} must contain exactly mini and tooltip fields`);
            }
            for (const [kind, expectedExtension] of [["mini", ".png"], ["tooltip", ".svg"]]) {
                const value = fields.get(kind);
                if (!ts.isStringLiteralLike(value)) fail(`${category}.${tier}.${kind} must be a string literal`);
                const filename = value.text;
                validateFilename(filename, `${category}.${tier}.${kind}`);
                if (!filename.endsWith(expectedExtension)) fail(`${category}.${tier}.${kind} must use ${expectedExtension}`);
                filenames.push(filename);
            }
        }
    }
    return filenames;
}

function deriveAdapterImports(adapterText) {
    const source = parseTypeScript(adapterText, "assets.ts");
    const filenames = [];
    for (const statement of source.statements) {
        if (!ts.isImportDeclaration(statement) || !ts.isStringLiteralLike(statement.moduleSpecifier)) continue;
        const specifier = statement.moduleSpecifier.text;
        if (!specifier.startsWith("file://")) continue;
        const match = /^file:\/\/\.\/assets\/([^/?#]+)\?base64$/.exec(specifier);
        if (!match) fail(`Unsupported file URL in adapter: ${specifier}`);
        validateFilename(match[1], "adapter import");
        filenames.push(match[1]);
    }
    return filenames;
}

function assertUniqueFilenames(filenames, label) {
    const seen = new Map();
    for (const filename of filenames) {
        const folded = filename.normalize("NFC").toLowerCase();
        if (seen.has(folded)) fail(`${label} contains duplicate filename ${JSON.stringify(filename)}`);
        seen.set(folded, filename);
    }
}

export function deriveAssetManifest(resourceText, adapterText, expectedCount = ARTWORK_COUNT) {
    const resourceFilenames = deriveResourceFilenames(resourceText);
    const importFilenames = deriveAdapterImports(adapterText);
    assertUniqueFilenames(resourceFilenames, "Resource map");
    assertUniqueFilenames(importFilenames, "Adapter imports");
    if (resourceFilenames.length !== expectedCount) {
        fail(`Expected ${expectedCount} unique resource files, found ${resourceFilenames.length}`);
    }
    if (importFilenames.length !== expectedCount) {
        fail(`Expected ${expectedCount} adapter imports, found ${importFilenames.length}`);
    }
    const resourceSet = new Set(resourceFilenames);
    const importSet = new Set(importFilenames);
    const missingImports = [...resourceSet].filter(filename => !importSet.has(filename));
    const unreferencedImports = [...importSet].filter(filename => !resourceSet.has(filename));
    if (missingImports.length || unreferencedImports.length) {
        fail(`Resource/import mismatch; not imported: ${missingImports.join(", ") || "none"}; not mapped: ${unreferencedImports.join(", ") || "none"}`);
    }
    return [...resourceSet].sort(compareStrings);
}

export async function createAssetEvidence(assetDirectory, filenames) {
    const evidence = [];
    for (const filename of filenames) {
        const filePath = path.join(assetDirectory, filename);
        const content = await readRegularFile(filePath);
        evidence.push({ path: `assets/${filename}`, sha256: sha256(content) });
    }
    return evidence;
}

export async function stageVerifiedFile(sourcePath, destinationPath, expectedHash) {
    const source = await readRegularFile(sourcePath);
    assertSha256(source, expectedHash, sourcePath);
    await copyFile(sourcePath, destinationPath, fsConstants.COPYFILE_EXCL);
    const staged = await readRegularFile(destinationPath);
    assertSha256(staged, expectedHash, destinationPath);
    return expectedHash;
}

export async function stageVerifiedFiles(sourceDirectory, destinationDirectory, items) {
    const staged = [];
    for (const item of items) {
        const sourcePath = path.join(sourceDirectory, item.source);
        const destinationPath = path.join(destinationDirectory, item.destination);
        await stageVerifiedFile(sourcePath, destinationPath, item.sha256);
        staged.push({ path: item.destination.replaceAll(path.sep, "/"), sha256: item.sha256 });
    }
    return staged;
}

export async function assertExactEntries(directory, expectedEntries, label = directory) {
    const entries = await readdir(directory, { withFileTypes: true });
    const actualNames = entries.map(entry => entry.name).sort();
    const expectedNames = Object.keys(expectedEntries).sort();
    const unexpected = actualNames.filter(name => !Object.hasOwn(expectedEntries, name));
    const missing = expectedNames.filter(name => !actualNames.includes(name));
    if (unexpected.length || missing.length) {
        fail(`${label} entries differ; unexpected: ${unexpected.join(", ") || "none"}; missing: ${missing.join(", ") || "none"}`);
    }
    for (const entry of entries) {
        const entryStats = await lstat(path.join(directory, entry.name));
        if (entry.isSymbolicLink() || isReparsePoint(entryStats)) fail(`${label} contains a symbolic link or reparse point: ${entry.name}`);
        const expectedType = expectedEntries[entry.name];
        if ((expectedType === "directory" && !entry.isDirectory()) || (expectedType === "file" && !entry.isFile())) {
            fail(`${label}/${entry.name} has the wrong entry type; expected ${expectedType}`);
        }
    }
}

export async function assertEmptyDirectory(directory, label = directory) {
    const stats = await lstat(directory);
    if (!stats.isDirectory() || isReparsePoint(stats)) fail(`${label} must be a real directory`);
    const entries = await readdir(directory, { withFileTypes: true });
    if (entries.length) fail(`${label} must be empty; found: ${entries.map(entry => entry.name).sort().join(", ")}`);
}

export async function assertEmptyUserpluginsDirectory(directory, equicordDirectory) {
    const equicordRoot = path.resolve(equicordDirectory);
    const expectedDirectory = path.join(equicordRoot, "src", "userplugins");
    if (path.resolve(directory) !== expectedDirectory) fail("Equicord src/userplugins path must be inside the isolated Equicord workspace");

    const rootStats = await lstat(equicordRoot);
    if (!rootStats.isDirectory() || isReparsePoint(rootStats)) fail("Isolated Equicord workspace must be a real directory");
    const canonicalRoot = await realpath(equicordRoot);
    const sourceDirectory = path.join(equicordRoot, "src");
    const sourceStats = await lstat(sourceDirectory);
    if (!sourceStats.isDirectory() || isReparsePoint(sourceStats)) fail("Equicord src must be a real directory");
    const canonicalSource = await realpath(sourceDirectory);
    if (!isPathWithin(canonicalRoot, canonicalSource) || canonicalSource !== path.join(canonicalRoot, "src")) {
        fail("Equicord src resolves outside the isolated Equicord workspace");
    }

    let stats;
    try {
        stats = await lstat(directory);
    } catch (error) {
        if (error.code !== "ENOENT") throw error;
        await mkdir(directory, { recursive: false });
        stats = await lstat(directory);
    }
    if (!stats.isDirectory() || isReparsePoint(stats)) fail("Fresh Equicord src/userplugins must be a real directory");
    const canonicalDirectory = await realpath(directory);
    if (!isPathWithin(canonicalRoot, canonicalDirectory) || canonicalDirectory !== path.join(canonicalSource, "userplugins")) {
        fail("Equicord src/userplugins resolves outside the isolated Equicord workspace");
    }
    const entries = await readdir(directory, { withFileTypes: true });
    if (entries.some(entry => entry.name === "badgeStylerRB")) fail("badgeStylerRB is explicitly forbidden in the release workspace");
    if (entries.length) fail(`Fresh Equicord src/userplugins must be empty; found: ${entries.map(entry => entry.name).sort().join(", ")}`);
}

export async function assertUserpluginAllowList(directory) {
    const stats = await lstat(directory);
    if (!stats.isDirectory() || isReparsePoint(stats)) fail("Equicord src/userplugins must be a real directory");
    const entries = await readdir(directory, { withFileTypes: true });
    if (entries.some(entry => entry.name === "badgeStylerRB")) fail("badgeStylerRB is explicitly forbidden in the release workspace");
    await assertExactEntries(directory, { badgeStyler: "directory" }, "Equicord src/userplugins allow-list");
}

export async function createPluginDestination(userpluginsDirectory) {
    await assertEmptyDirectory(userpluginsDirectory, "Equicord src/userplugins");
    const pluginDirectory = path.join(userpluginsDirectory, "badgeStyler");
    await mkdir(pluginDirectory, { recursive: false });
    const assetDirectory = path.join(pluginDirectory, "assets");
    await mkdir(assetDirectory, { recursive: false });
    return { pluginDirectory, assetDirectory };
}

export function validatePackageManifest(packageManifest) {
    if (packageManifest.name !== PACKAGE_NAME) fail(`Expected package name ${PACKAGE_NAME}, received ${packageManifest.name ?? "<missing>"}`);
    if (packageManifest.version !== PACKAGE_VERSION) fail(`Expected package version ${PACKAGE_VERSION}, received ${packageManifest.version ?? "<missing>"}`);
    if (packageManifest.private !== true) fail('Package must set "private": true');
    const actualExportKeys = Object.keys(packageManifest.exports ?? {}).sort();
    const expectedExportKeys = Object.keys(EXPECTED_EXPORTS).sort();
    if (actualExportKeys.join("\n") !== expectedExportKeys.join("\n") || expectedExportKeys.some(key => packageManifest.exports[key] !== EXPECTED_EXPORTS[key])) {
        fail("Package exports do not match the approved core/resources entry points");
    }
    const exportFiles = Object.values(EXPECTED_EXPORTS).map(value => value.slice(2)).sort();
    if (!Array.isArray(packageManifest.files) || [...packageManifest.files].sort().join("\n") !== exportFiles.join("\n")) {
        fail("Package files must list exactly the exported core/resources entry points");
    }
    return packageManifest;
}

export async function derivePackageAllowList(packageRoot, packageManifest) {
    validatePackageManifest(packageManifest);
    const required = new Set(["package.json", ...packageManifest.files]);
    const rootEntries = await readdir(packageRoot, { withFileTypes: true });
    const readmes = rootEntries.filter(entry => /^readme(?:\..+)?$/i.test(entry.name));
    const licenses = rootEntries.filter(entry => /^licen[cs]e(?:\..+)?$/i.test(entry.name));
    if (readmes.length !== 1 || licenses.length !== 1) fail("Expected exactly one README and one LICENSE file in the package source");
    required.add(readmes[0].name);
    required.add(licenses[0].name);
    const allowList = [...required].sort();
    for (const relativePath of allowList) {
        if (relativePath.includes("/") && (path.posix.isAbsolute(relativePath) || relativePath.split("/").some(part => part === ".." || part === "."))) {
            fail(`Unsafe package path in allow-list: ${relativePath}`);
        }
        await assertRegularFile(path.join(packageRoot, relativePath));
    }
    return allowList;
}

function parseOctal(field, label) {
    const text = field.toString("ascii").replace(/\0.*$/s, "").trim();
    if (!text) return 0;
    if (!/^[0-7]+$/.test(text)) fail(`Invalid tar ${label} field`);
    return Number.parseInt(text, 8);
}

function parsePaxRecords(buffer) {
    const result = Object.create(null);
    let offset = 0;
    while (offset < buffer.length) {
        const space = buffer.indexOf(0x20, offset);
        if (space < 0) fail("Invalid PAX record length");
        const lengthText = buffer.subarray(offset, space).toString("ascii");
        if (!/^\d+$/.test(lengthText)) fail("Invalid PAX record length");
        const recordLength = Number(lengthText);
        const end = offset + recordLength;
        if (!Number.isSafeInteger(recordLength) || recordLength <= space - offset + 2 || end > buffer.length || buffer[end - 1] !== 0x0a) fail("Truncated PAX record");
        const record = buffer.subarray(space + 1, end - 1).toString("utf8");
        const equals = record.indexOf("=");
        if (equals <= 0) fail("Invalid PAX key/value record");
        const key = record.slice(0, equals);
        if (!["path", "size"].includes(key)) fail(`Unsupported PAX key ${JSON.stringify(key)}`);
        if (Object.hasOwn(result, key)) fail(`Duplicate PAX key ${JSON.stringify(key)}`);
        const value = record.slice(equals + 1);
        if (key === "size" && !/^\d+$/.test(value)) fail("Invalid PAX size value");
        if (key === "path" && !value) fail("Invalid empty PAX path");
        result[key] = value;
        offset = end;
    }
    return result;
}

function safeArchivePath(rawPath) {
    if (!rawPath || rawPath.includes("\\") || rawPath.startsWith("/")) fail(`Unsafe tar member path: ${JSON.stringify(rawPath)}`);
    const normalized = rawPath.endsWith("/") ? rawPath.slice(0, -1) : rawPath;
    const segments = normalized.split("/");
    if (segments.some(segment => !segment || segment === "." || segment === "..")) fail(`Unsafe tar member path: ${JSON.stringify(rawPath)}`);
    return normalized;
}

export function inspectTarGzip(archive, { maxArchiveBytes = MAX_ARCHIVE_BYTES, maxTarBytes = MAX_TAR_BYTES } = {}) {
    if (!Buffer.isBuffer(archive) || archive.length > maxArchiveBytes) fail("Compressed package archive exceeds the configured size limit");
    let tar;
    try {
        tar = gunzipSync(archive, { maxOutputLength: maxTarBytes });
    } catch (error) {
        if (/output length|larger than|too large/i.test(error.message)) fail("Decompressed package archive exceeds the configured size limit");
        throw error;
    }
    if (tar.length < 1024 || tar.length % 512 !== 0) fail("Invalid gzip tar length");
    const files = new Map();
    const directories = new Set();
    let pendingPax = {};
    let offset = 0;
    let sawEnd = false;

    while (offset + 512 <= tar.length) {
        const header = tar.subarray(offset, offset + 512);
        if (header.every(byte => byte === 0)) {
            if (offset + 1024 > tar.length || !tar.subarray(offset + 512, offset + 1024).every(byte => byte === 0) || !tar.subarray(offset + 1024).every(byte => byte === 0)) {
                fail("Tar archive is missing a clean end marker");
            }
            sawEnd = true;
            break;
        }
        if (header.subarray(257, 263).toString("ascii") !== "ustar\0" || header.subarray(263, 265).toString("ascii") !== "00") {
            fail("Unsupported tar header format; expected POSIX ustar version 00");
        }
        const expectedChecksum = parseOctal(header.subarray(148, 156), "checksum");
        let actualChecksum = 0;
        for (let index = 0; index < 512; index++) actualChecksum += index >= 148 && index < 156 ? 0x20 : header[index];
        if (actualChecksum !== expectedChecksum) fail("Tar header checksum mismatch");

        const headerSize = parseOctal(header.subarray(124, 136), "size");
        const type = header[156] === 0 ? "0" : String.fromCharCode(header[156]);
        const payloadStart = offset + 512;
        const payloadEnd = payloadStart + headerSize;
        if (payloadEnd > tar.length) fail("Truncated tar member");
        const payload = tar.subarray(payloadStart, payloadEnd);
        const paddedEnd = payloadStart + Math.ceil(headerSize / 512) * 512;
        if (paddedEnd > tar.length) fail("Truncated tar member padding");
        if (!tar.subarray(payloadEnd, paddedEnd).every(byte => byte === 0)) fail("Tar member padding is not zero-filled");

        if (type === "x" || type === "g") {
            const records = parsePaxRecords(payload);
            if (type === "g") fail("Global PAX headers are unsupported");
            if (Object.keys(pendingPax).length) fail("Multiple PAX headers for one tar member are unsupported");
            pendingPax = records;
            offset = paddedEnd;
            continue;
        }
        if (type !== "0" && type !== "5") fail(`Unsupported tar member type ${JSON.stringify(type)}`);

        const name = header.subarray(0, 100).toString("utf8").replace(/\0.*$/s, "");
        const prefix = header.subarray(345, 500).toString("utf8").replace(/\0.*$/s, "");
        const headerPath = prefix ? `${prefix}/${name}` : name;
        const memberPath = safeArchivePath(pendingPax.path ?? headerPath);
        const declaredSize = pendingPax.size;
        const actualSize = declaredSize === undefined ? headerSize : Number(declaredSize);
        if (!Number.isSafeInteger(actualSize) || actualSize < 0 || actualSize !== headerSize) fail(`Invalid tar size for ${memberPath}`);

        if (type === "5") {
            if (actualSize !== 0) fail(`Tar directory has content: ${memberPath}`);
            if (directories.has(memberPath) || files.has(memberPath)) fail(`Duplicate tar member: ${memberPath}`);
            directories.add(memberPath);
        } else {
            if (files.has(memberPath) || directories.has(memberPath)) fail(`Duplicate tar member: ${memberPath}`);
            files.set(memberPath, Buffer.from(payload));
        }
        pendingPax = {};
        offset = paddedEnd;
    }
    if (!sawEnd) fail("Tar archive has no end marker");
    return { files, directories };
}

function assertSameSet(actual, expected, label) {
    const actualSet = new Set(actual);
    const expectedSet = new Set(expected);
    const unexpected = [...actualSet].filter(item => !expectedSet.has(item)).sort();
    const missing = [...expectedSet].filter(item => !actualSet.has(item)).sort();
    if (unexpected.length || missing.length) fail(`${label} differ; unexpected: ${unexpected.join(", ") || "none"}; missing: ${missing.join(", ") || "none"}`);
}

export function validatePackageArchive(archive, allowList, npmPackResult, expectedSourceHashes) {
    const { files, directories } = inspectTarGzip(archive);
    const expectedMembers = allowList.map(member => `package/${member}`);
    assertSameSet([...files.keys()], expectedMembers, "Package archive members");
    const impliedDirectories = new Set(["package"]);
    for (const member of expectedMembers) {
        const segments = member.split("/");
        for (let index = 1; index < segments.length; index++) impliedDirectories.add(segments.slice(0, index).join("/"));
    }
    for (const directory of directories) {
        if (!impliedDirectories.has(directory)) fail(`Unexpected package archive directory: ${directory}`);
    }
    const npmMembers = npmPackResult.files?.map(item => item.path);
    if (!Array.isArray(npmMembers)) fail("npm pack --json did not return a files list");
    if (npmMembers.length !== new Set(npmMembers).size) fail("npm pack --json returned duplicate file members");
    assertSameSet(npmMembers, allowList, "npm pack file list");

    const packageManifestBytes = files.get("package/package.json");
    if (!packageManifestBytes) fail("Package archive is missing package/package.json");
    const packageManifest = JSON.parse(packageManifestBytes.toString("utf8").replace(/^\uFEFF/, ""));
    validatePackageManifest(packageManifest);
    if (npmPackResult.name !== PACKAGE_NAME || npmPackResult.version !== PACKAGE_VERSION) fail("npm pack metadata has the wrong package identity or version");
    if (npmPackResult.filename !== `${PACKAGE_NAME}-${PACKAGE_VERSION}.tgz`) fail(`Unexpected npm pack filename: ${npmPackResult.filename}`);
    if (!expectedSourceHashes || PACKAGE_SOURCE_FILES.some(file => !/^[a-f0-9]{64}$/.test(expectedSourceHashes[file] ?? ""))) {
        fail("Expected SHA-256 hashes for both packaged BadgeStyler source files");
    }
    const sourceHashes = {};
    for (const sourcePath of PACKAGE_SOURCE_FILES) {
        const archivePath = `package/${sourcePath}`;
        sourceHashes[sourcePath] = {
            sourceSha256: expectedSourceHashes[sourcePath],
            archiveSha256: assertSha256(files.get(archivePath), expectedSourceHashes[sourcePath], archivePath)
        };
    }
    return { members: allowList, packageManifest, sourceHashes };
}

export async function validateTarballSpecifier(specifier, equicordDirectory, tarballPath) {
    if (typeof specifier !== "string" || !specifier.startsWith("file:")) fail("BadgeStyler dependency must use a relative file: tarball specifier");
    const relative = specifier.slice("file:".length);
    if (!relative || path.posix.isAbsolute(relative) || path.win32.isAbsolute(relative) || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(relative)) {
        fail("BadgeStyler tarball dependency path must be relative");
    }
    const resolved = path.resolve(equicordDirectory, relative);
    const expected = path.resolve(tarballPath);
    if (resolved !== expected) fail(`BadgeStyler dependency resolves to ${resolved}, expected ${expected}`);
    await assertRegularFile(resolved);
    return relative.replaceAll(path.sep, "/");
}

function parseLockSections(lockText) {
    const lines = lockText.replace(/\r\n/g, "\n").split("\n");
    const sections = new Map();
    const rawSections = new Map();
    let index = 0;
    let preamble;
    while (index < lines.length) {
        const sectionMatch = /^([A-Za-z][\w-]*):\s*$/.exec(lines[index]);
        if (!sectionMatch) { index++; continue; }
        const sectionStart = index;
        if (preamble === undefined) preamble = lines.slice(0, index).join("\n");
        const sectionName = sectionMatch[1];
        index++;
        const blocks = new Map();
        while (index < lines.length && !/^[A-Za-z][\w-]*:\s*$/.test(lines[index])) {
            const entryMatch = /^  (\S.*):(?:[ \t]+.*)?$/.exec(lines[index]);
            if (!entryMatch) { index++; continue; }
            const header = lines[index];
            const key = entryMatch[1].replace(/^(['"])(.*)\1$/, "$2");
            const blockLines = [header];
            index++;
            while (index < lines.length && !/^[A-Za-z][\w-]*:\s*$/.test(lines[index]) && !/^  (\S.*):(?:[ \t]+.*)?$/.test(lines[index])) {
                blockLines.push(lines[index]);
                index++;
            }
            if (blocks.has(key)) fail(`Duplicate pnpm lockfile key ${sectionName}.${key}`);
            blocks.set(key, blockLines.join("\n").replace(/\n+$/, ""));
        }
        sections.set(sectionName, blocks);
        rawSections.set(sectionName, lines.slice(sectionStart, index).join("\n"));
    }
    return { sections, rawSections, preamble: preamble ?? lines.join("\n") };
}

function removeImporterDependency(block, packageName) {
    const lines = block.split("\n");
    const target = `      ${packageName}:`;
    const start = lines.indexOf(target);
    if (start < 0) fail(`Updated root importer is missing ${packageName}`);
    let parent = start - 1;
    while (parent >= 0 && !/^    (dependencies|devDependencies|optionalDependencies):$/.test(lines[parent])) parent--;
    if (parent < 0 || lines[parent] !== "    devDependencies:") fail(`${packageName} must be a root devDependency`);
    let end = start + 1;
    while (end < lines.length && !/^      \S/.test(lines[end]) && !/^    \S/.test(lines[end])) end++;
    const depLines = lines.slice(start, end);
    if (depLines.length !== 3 || depLines[1] !== `        specifier: file:../${PACKAGE_NAME}-${PACKAGE_VERSION}.tgz` || depLines[2] !== `        version: file:../${PACKAGE_NAME}-${PACKAGE_VERSION}.tgz`) {
        fail(`${packageName} root importer entry has an unexpected lockfile shape`);
    }
    lines.splice(start, end - start);
    return lines.join("\n");
}

export function validateLockfileDelta(originalText, updatedText, specifier = `file:../${PACKAGE_NAME}-${PACKAGE_VERSION}.tgz`, expectedIntegrity) {
    const expectedPackageKey = `${PACKAGE_NAME}@${specifier}`;
    const { sections: original, rawSections: originalRaw, preamble: originalPreamble } = parseLockSections(originalText);
    const { sections: updated, rawSections: updatedRaw, preamble: updatedPreamble } = parseLockSections(updatedText);
    if (originalPreamble !== updatedPreamble) fail("pnpm lockfile metadata changed outside the intended BadgeStyler dependency");
    assertSameSet(updated.keys(), original.keys(), "Lockfile top-level sections");
    for (const section of ["importers", "packages", "snapshots"]) {
        if (!original.has(section) || !updated.has(section)) fail(`pnpm lockfile is missing ${section}`);
    }
    for (const [section, before] of original) {
        if (["importers", "packages", "snapshots"].includes(section)) continue;
        if (updatedRaw.get(section) !== originalRaw.get(section)) fail(`Unrelated pnpm lockfile section changed: ${section}`);
        const after = updated.get(section);
        assertSameSet(after.keys(), before.keys(), `Lockfile ${section} keys`);
        for (const [key, block] of before) if (after.get(key) !== block) fail(`Unrelated lockfile ${section} entry changed: ${key}`);
    }
    for (const section of ["importers", "packages", "snapshots"]) {
        if ([...original.get(section).keys()].some(key => key.toLowerCase().includes(PACKAGE_NAME))) {
            fail(`Pinned Equicord lockfile already contains ${PACKAGE_NAME}`);
        }
    }

    const originalImporters = original.get("importers");
    const updatedImporters = updated.get("importers");
    assertSameSet(updatedImporters.keys(), originalImporters.keys(), "Lockfile importer keys");
    for (const [key, block] of originalImporters) {
        const actualBlock = updatedImporters.get(key);
        if (key === ".") {
            if (removeImporterDependency(actualBlock, PACKAGE_NAME) !== block) fail("Lockfile root importer has changes beyond the BadgeStyler devDependency");
        } else if (actualBlock !== block) {
            fail(`Unrelated lockfile importer changed: ${key}`);
        }
    }

    for (const section of ["packages", "snapshots"]) {
        const before = original.get(section);
        const after = updated.get(section);
        assertSameSet([...after.keys()].filter(key => !before.has(key)), [expectedPackageKey], `Lockfile ${section} additions`);
        assertSameSet([...before.keys()].filter(key => !after.has(key)), [], `Lockfile ${section} removals`);
        for (const [key, block] of before) if (after.get(key) !== block) fail(`Unrelated lockfile ${section} entry changed: ${key}`);
    }

    const importerEntry = updatedImporters.get(".").split("\n").join("\n");
    if (!importerEntry.includes(`      ${PACKAGE_NAME}:\n        specifier: ${specifier}\n        version: ${specifier}`)) fail("Lockfile root importer has the wrong BadgeStyler tarball specifier");
    const packageEntry = updated.get("packages").get(expectedPackageKey);
    if (!packageEntry.includes(`tarball: ${specifier}`) || !packageEntry.includes(`version: ${PACKAGE_VERSION}`) || !packageEntry.includes("integrity: sha512-")) {
        fail("Lockfile BadgeStyler package resolution is missing its path, version, or integrity hash");
    }
    if (expectedIntegrity && !packageEntry.includes(`integrity: ${expectedIntegrity}`)) fail("Lockfile BadgeStyler integrity does not match the generated package archive");
    const snapshotEntry = updated.get("snapshots").get(expectedPackageKey);
    if (!snapshotEntry || snapshotEntry.split("\n").slice(1).some(line => /^    (dependencies|optionalDependencies):/.test(line))) {
        fail("Lockfile BadgeStyler snapshot has unexpected dependency entries");
    }
    return { validated: true, dependency: PACKAGE_NAME, specifier, packageKey: expectedPackageKey };
}

export async function createOwnedWorkspace(tempRoot, protectedPaths = []) {
    const rootStats = await lstat(tempRoot);
    if (!rootStats.isDirectory() || isReparsePoint(rootStats)) fail("Configured temporary root must be a real directory");
    const canonicalRoot = await realpath(tempRoot);
    for (const protectedPath of protectedPaths) assertPathsDisjoint(canonicalRoot, await realpath(protectedPath), "Temporary root");

    const runId = randomUUID();
    const workspacePath = path.join(canonicalRoot, `${WORKSPACE_PREFIX}${runId}`);
    await mkdir(workspacePath, { recursive: false });
    const canonicalWorkspace = await realpath(workspacePath);
    if (!isPathWithin(canonicalRoot, canonicalWorkspace) || path.dirname(canonicalWorkspace) !== canonicalRoot) {
        fail(`Created workspace is not a direct child of the temporary root: ${canonicalWorkspace}`);
    }
    for (const protectedPath of protectedPaths) assertPathsDisjoint(canonicalWorkspace, await realpath(protectedPath), "Workspace");
    const workspaceStats = await lstat(canonicalWorkspace);
    const marker = {
        schemaVersion: 2,
        runId,
        workspacePath: canonicalWorkspace,
        workspaceIdentity: fileIdentity(workspaceStats),
        owner: "BadgeStyler E3.3"
    };
    try {
        await writeFile(path.join(canonicalWorkspace, OWNERSHIP_FILE), `${JSON.stringify(marker, null, 2)}\n`, { flag: "wx" });
    } catch (error) {
        throw new Error(`Workspace was created but ownership could not be established; it was left intact at ${canonicalWorkspace}: ${error.message}`, { cause: error });
    }
    return { runId, workspacePath: canonicalWorkspace, tempRoot: canonicalRoot, marker };
}

async function resolveOwnedWorkspaceDetails(tempRoot, runId, protectedPaths = []) {
    if (typeof runId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(runId)) fail("Cleanup requires a valid workspace run ID, not a path");
    const rootStats = await lstat(tempRoot);
    if (!rootStats.isDirectory() || isReparsePoint(rootStats)) fail("Configured temporary root must be a real directory");
    const canonicalRoot = await realpath(tempRoot);
    const workspacePath = path.join(canonicalRoot, `${WORKSPACE_PREFIX}${runId}`);
    const stats = await lstat(workspacePath);
    if (!stats.isDirectory() || isReparsePoint(stats)) fail(`Workspace is not a real directory: ${workspacePath}`);
    const initialIdentity = fileIdentity(stats);
    const canonicalWorkspace = await realpath(workspacePath);
    if (path.dirname(canonicalWorkspace) !== canonicalRoot || !isPathWithin(canonicalRoot, canonicalWorkspace)) fail(`Workspace is outside its configured temporary root: ${canonicalWorkspace}`);
    for (const protectedPath of protectedPaths) assertPathsDisjoint(canonicalWorkspace, await realpath(protectedPath), "Workspace");
    const markerPath = path.join(canonicalWorkspace, OWNERSHIP_FILE);
    const markerStats = await assertRegularFile(markerPath);
    if (markerStats.nlink !== 1) fail(`Workspace ownership marker must not be hard-linked: ${markerPath}`);
    const marker = JSON.parse((await readRegularFile(markerPath)).toString("utf8"));
    const markerStatsAfter = await assertRegularFile(markerPath);
    if (markerStatsAfter.nlink !== 1 || markerStats.dev !== markerStatsAfter.dev || markerStats.ino !== markerStatsAfter.ino) {
        fail(`Workspace ownership marker changed while being checked: ${markerPath}`);
    }
    const afterStats = await lstat(workspacePath);
    if (!afterStats.isDirectory() || isReparsePoint(afterStats) || !sameIdentity(initialIdentity, fileIdentity(afterStats))) {
        fail(`Workspace changed while ownership was being checked: ${canonicalWorkspace}`);
    }
    if (marker.schemaVersion !== 2 || marker.owner !== "BadgeStyler E3.3" || marker.runId !== runId || marker.workspacePath !== canonicalWorkspace || !sameIdentity(marker.workspaceIdentity, initialIdentity)) {
        fail(`Workspace ownership marker is invalid or mismatched: ${canonicalWorkspace}`);
    }
    return {
        workspacePath: canonicalWorkspace,
        workspaceIdentity: initialIdentity,
        marker,
        markerIdentity: fileIdentity(markerStatsAfter)
    };
}

export async function resolveOwnedWorkspace(tempRoot, runId, protectedPaths = []) {
    return (await resolveOwnedWorkspaceDetails(tempRoot, runId, protectedPaths)).workspacePath;
}

export async function cleanupOwnedWorkspace(tempRoot, runId, protectedPaths = []) {
    const validated = await resolveOwnedWorkspaceDetails(tempRoot, runId, protectedPaths);
    const workspacePath = validated.workspacePath;
    const canonicalRoot = await realpath(tempRoot);
    const currentWorkspace = await realpath(workspacePath);
    if (currentWorkspace !== workspacePath || path.dirname(currentWorkspace) !== canonicalRoot) fail(`Workspace path changed before cleanup: ${workspacePath}`);
    for (const protectedPath of protectedPaths) assertPathsDisjoint(currentWorkspace, await realpath(protectedPath), "Workspace");
    const markerPath = path.join(currentWorkspace, OWNERSHIP_FILE);
    const markerBefore = await assertRegularFile(markerPath);
    if (markerBefore.nlink !== 1) fail(`Workspace ownership marker must not be hard-linked: ${markerPath}`);
    const marker = JSON.parse((await readRegularFile(markerPath)).toString("utf8"));
    const markerAfter = await assertRegularFile(markerPath);
    if (markerAfter.nlink !== 1 || markerBefore.dev !== markerAfter.dev || markerBefore.ino !== markerAfter.ino) fail(`Workspace ownership marker changed before cleanup: ${markerPath}`);
    if (!sameIdentity(validated.markerIdentity, fileIdentity(markerAfter)) ||
        marker.schemaVersion !== validated.marker.schemaVersion ||
        marker.owner !== validated.marker.owner ||
        marker.runId !== validated.marker.runId ||
        marker.workspacePath !== validated.marker.workspacePath ||
        !sameIdentity(marker.workspaceIdentity, validated.workspaceIdentity) ||
        !sameIdentity(marker.workspaceIdentity, validated.marker.workspaceIdentity)) {
        fail(`Workspace ownership marker changed before cleanup: ${markerPath}`);
    }
    const stats = await lstat(currentWorkspace);
    if (!stats.isDirectory() || isReparsePoint(stats) || !sameIdentity(validated.workspaceIdentity, fileIdentity(stats))) fail(`Workspace changed before cleanup: ${workspacePath}`);
    await rm(workspacePath, { recursive: true, force: false, maxRetries: 0 });
    return workspacePath;
}

function fileIdentity(stats) {
    return { dev: String(stats.dev), ino: String(stats.ino), birthtimeMs: stats.birthtimeMs };
}

function sameIdentity(left, right) {
    return Boolean(left && right && left.dev === right.dev && left.ino === right.ino && left.birthtimeMs === right.birthtimeMs);
}

export async function validatePackageLock(packageRoot, packageManifest) {
    const lockPath = path.join(packageRoot, "package-lock.json");
    const lock = parseJsonText((await readRegularFile(lockPath)).toString("utf8"), "package-lock.json");
    if (lock.name !== packageManifest.name || lock.version !== packageManifest.version || lock.packages?.[""]?.name !== packageManifest.name || lock.packages?.[""]?.version !== packageManifest.version) {
        fail("package-lock.json root identity/version does not match package.json");
    }
}

export async function assertNoPackageDependency(packageJson, lockText) {
    const dependencyFields = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];
    if (dependencyFields.some(field => Object.hasOwn(packageJson[field] ?? {}, PACKAGE_NAME))) {
        fail(`Pinned Equicord source already declares ${PACKAGE_NAME}; refusing to overwrite its dependency`);
    }
    if (lockText.toLowerCase().includes(PACKAGE_NAME)) fail(`Pinned Equicord lockfile already contains ${PACKAGE_NAME}`);
}

export function packageJsonWithBadgeStyler(equicordPackage, specifier) {
    const output = structuredClone(equicordPackage);
    const dependencyFields = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];
    if (dependencyFields.some(field => Object.hasOwn(output[field] ?? {}, PACKAGE_NAME))) {
        fail(`Equicord package already declares ${PACKAGE_NAME}`);
    }
    if (!output.devDependencies || typeof output.devDependencies !== "object") fail("Equicord package has no devDependencies object");
    output.devDependencies[PACKAGE_NAME] = specifier;
    output.devDependencies = Object.fromEntries(Object.entries(output.devDependencies).sort(([a], [b]) => compareStrings(a, b)));
    return output;
}

export async function writeExclusiveJson(filePath, value) {
    await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, { flag: "wx" });
}

