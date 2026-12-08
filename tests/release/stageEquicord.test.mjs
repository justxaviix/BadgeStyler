import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { link, mkdtemp, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
    PACKAGE_NAME,
    PACKAGE_SOURCE_FILES,
    PACKAGE_VERSION,
    assertExactEntries,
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

test("validates package version and package name", () => {
    const manifest = npmManifest();
    assert.equal(validatePackageManifest(manifest), manifest);
    assert.throws(() => validatePackageManifest({ ...manifest, version: "0.1.0" }), /Expected package version 1.0.0/);
    assert.throws(() => validatePackageManifest({ ...manifest, name: "other" }), /Expected package name badge-styler/);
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

        const mismatchedMarker = await createOwnedWorkspace(temp, [protectedDir]);
        await writeFile(path.join(mismatchedMarker.workspacePath, "workspace-owner.json"), JSON.stringify({ ...mismatchedMarker.marker, runId: "00000000-0000-4000-8000-000000000000" }));
        await assert.rejects(cleanupOwnedWorkspace(temp, mismatchedMarker.runId, [protectedDir]), /invalid or mismatched/);
    } finally {
        await rm(temp, { recursive: true, force: true });
        await rm(protectedDir, { recursive: true, force: true });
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

