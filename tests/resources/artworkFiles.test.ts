import assert from "node:assert/strict";
import { access, readdir } from "node:fs/promises";
import test from "node:test";

import { BADGE_ARTWORK_FILES } from "../../src/resources/artworkFiles.ts";
import { BADGE_REGISTRY, type BadgeCategory } from "../../src/core/badgeRegistry.ts";

const assetDirectory = new URL("../../assets/", import.meta.url);

test("every registered tier maps to existing mini and tooltip assets", async () => {
    let referenceCount = 0;

    for (const category of Object.keys(BADGE_REGISTRY) as BadgeCategory[]) {
        const tierDefinitions = BADGE_REGISTRY[category];
        const tierFiles = BADGE_ARTWORK_FILES[category];
        assert.deepEqual(Object.keys(tierFiles).sort(), Object.keys(tierDefinitions).sort(), category);

        for (const [tier, artwork] of Object.entries(tierFiles)) {
            assert.match(artwork.mini, /-mini\.png$/);
            assert.match(artwork.tooltip, /-tooltip\.svg$/);
            await access(new URL(artwork.mini, assetDirectory));
            await access(new URL(artwork.tooltip, assetDirectory));
            referenceCount += 2;
        }
    }

    assert.equal(referenceCount, 80);
});

test("retains the additional Eternal rollback artwork and source manifest", async () => {
    const files = await readdir(assetDirectory);
    assert.ok(files.includes("eternal-mini.svg"));
    assert.ok(files.includes("eternal-complex.svg"));
    assert.ok(files.includes("asset-source-sha256.tsv"));
});
