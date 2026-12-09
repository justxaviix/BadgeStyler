import assert from "node:assert/strict";
import test from "node:test";

import {
    BADGE_REGISTRY,
    resolveBadgeArtwork,
    type BadgeCategory,
    type BadgeArtworkReferences,
    type BadgePreferences
} from "../src/badgeStyler/badgeRegistry.ts";

const ownerId = "user-123";

function preferencesFor(category: BadgeCategory, tier: string): BadgePreferences {
    return { [category]: { [ownerId]: tier } };
}

function artworkFor(category: BadgeCategory, tier: string, mini?: string, tooltip?: string): BadgeArtworkReferences {
    return { [category]: { [tier]: { mini, tooltip } } };
}

test("registry preserves all four categories and every configured tier", () => {
    assert.deepEqual(Object.keys(BADGE_REGISTRY), ["game_time", "account_age", "game_variety", "streaming"]);

    for (const category of Object.keys(BADGE_REGISTRY) as BadgeCategory[]) {
        for (const [tier, definition] of Object.entries(BADGE_REGISTRY[category])) {
            const mini = `${category}/${tier}.png`;
            const tooltip = `${category}/${tier}.svg`;
            const result = resolveBadgeArtwork({
                legacyBadgeId: category,
                profileOwnerId: ownerId,
                preferences: preferencesFor(category, tier),
                artworkReferences: artworkFor(category, tier, mini, tooltip)
            });

            assert.deepEqual(result, { name: definition.name, mini, tooltip }, `${category}:${tier}`);
        }
    }
});

test("original and unknown tier selections return native rendering", () => {
    for (const category of Object.keys(BADGE_REGISTRY) as BadgeCategory[]) {
        assert.equal(resolveBadgeArtwork({
            legacyBadgeId: category,
            profileOwnerId: ownerId,
            preferences: preferencesFor(category, "original"),
            artworkReferences: artworkFor(category, "eternal", "mini", "tooltip")
        }), undefined, `${category}:original`);
    }

    assert.equal(resolveBadgeArtwork({
        legacyBadgeId: "game_time",
        profileOwnerId: ownerId,
        preferences: preferencesFor("game_time", "unknown-tier"),
        artworkReferences: artworkFor("game_time", "eternal", "mini", "tooltip")
    }), undefined);
});

test("unknown badge categories return native rendering", () => {
    assert.equal(resolveBadgeArtwork({
        legacyBadgeId: "unknown-category",
        profileOwnerId: ownerId,
        preferences: {},
        artworkReferences: {}
    }), undefined);
});

test("missing preferences return native rendering", () => {
    assert.equal(resolveBadgeArtwork({
        legacyBadgeId: "game_time",
        profileOwnerId: ownerId,
        artworkReferences: artworkFor("game_time", "eternal", "mini", "tooltip")
    }), undefined);
    assert.equal(resolveBadgeArtwork({
        legacyBadgeId: "game_time",
        profileOwnerId: ownerId,
        preferences: {},
        artworkReferences: artworkFor("game_time", "eternal", "mini", "tooltip")
    }), undefined);
});

test("missing profile owner IDs return native rendering", () => {
    for (const profileOwnerId of [undefined, ""] as const) {
        assert.equal(resolveBadgeArtwork({
            legacyBadgeId: "game_time",
            profileOwnerId,
            preferences: preferencesFor("game_time", "eternal"),
            artworkReferences: artworkFor("game_time", "eternal", "mini", "tooltip")
        }), undefined);
    }
});

test("profile owner's preference resolves without a viewer ID", () => {
    assert.deepEqual(resolveBadgeArtwork({
        legacyBadgeId: "game_time",
        profileOwnerId: "another-user",
        preferences: { game_time: { "another-user": "eternal" } },
        artworkReferences: artworkFor("game_time", "eternal", "mini", "tooltip")
    }), { name: "Eternal", mini: "mini", tooltip: "tooltip" });
});

test("missing mini or tooltip artwork references return native rendering", () => {
    for (const artworkReferences of [
        {},
        artworkFor("game_time", "eternal", undefined, "tooltip"),
        artworkFor("game_time", "eternal", "mini", undefined)
    ]) {
        assert.equal(resolveBadgeArtwork({
            legacyBadgeId: "game_time",
            profileOwnerId: ownerId,
            preferences: preferencesFor("game_time", "eternal"),
            artworkReferences
        }), undefined);
    }
});
