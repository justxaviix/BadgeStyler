/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 * BadgeStyler-specific resolver by Xavi. Tier registry data is restructured
 * from the existing Equicord BadgeStyler implementation.
 */

export const BADGE_REGISTRY = {
    game_time: {
        casual: { name: "Casual" },
        recreational: { name: "Recreational" },
        dedicated: { name: "Dedicated" },
        committed: { name: "Committed" },
        serious: { name: "Serious" },
        devoted: { name: "Devoted" },
        seasoned: { name: "Seasoned" },
        ironclad: { name: "Ironclad" },
        unshakeable: { name: "Unshakeable" },
        eternal: { name: "Eternal" }
    },
    account_age: {
        one_year: { name: "Seed" },
        two_years: { name: "Sprout" },
        three_years: { name: "Sapling" },
        four_years: { name: "Bud" },
        five_years: { name: "Blossom" },
        six_years: { name: "Redwood" },
        seven_years: { name: "Sequoia" },
        eight_years: { name: "Bristlecone" },
        nine_years: { name: "Stromatolite" },
        ten_years: { name: "Primordial" }
    },
    game_variety: {
        sampler: { name: "Sampler" },
        dabbler: { name: "Dabbler" },
        enthusiast: { name: "Enthusiast" },
        ranger: { name: "Ranger" },
        explorer: { name: "Explorer" },
        adventurer: { name: "Adventurer" },
        voyager: { name: "Voyager" },
        maverick: { name: "Maverick" },
        polymath: { name: "Polymath" },
        universalist: { name: "Universalist" }
    },
    streaming: {
        newcomer: { name: "Newcomer" },
        fledgling: { name: "Fledgling" },
        breakout: { name: "Breakout" },
        standout: { name: "Standout" },
        trendsetter: { name: "Trendsetter" },
        headliner: { name: "Headliner" },
        star: { name: "Star" },
        sensation: { name: "Sensation" },
        visionary: { name: "Visionary" },
        phenomenon: { name: "Phenomenon" }
    }
} as const;

export type BadgeCategory = keyof typeof BADGE_REGISTRY;
export type BadgeTier<Category extends BadgeCategory = BadgeCategory> = Category extends BadgeCategory
    ? keyof typeof BADGE_REGISTRY[Category]
    : never;

export interface BadgeArtworkReference {
    mini?: string;
    tooltip?: string;
}

export type BadgePreferences = Partial<Record<BadgeCategory, Readonly<Record<string, string | undefined>>>>;
export type BadgeArtworkReferences = Partial<Record<BadgeCategory, Readonly<Record<string, BadgeArtworkReference | undefined>>>>;

export interface ResolveBadgeArtworkInput {
    legacyBadgeId: string;
    profileOwnerId: string | undefined;
    preferences?: BadgePreferences;
    artworkReferences?: BadgeArtworkReferences;
}

export interface ResolvedBadgeArtwork {
    name: string;
    mini: string;
    tooltip: string;
}

function hasOwn<T extends object>(object: T, key: PropertyKey): key is keyof T {
    return Object.hasOwn(object, key);
}

export function resolveBadgeArtwork({
    legacyBadgeId,
    profileOwnerId,
    preferences,
    artworkReferences
}: ResolveBadgeArtworkInput): ResolvedBadgeArtwork | undefined {
    if (!profileOwnerId || !hasOwn(BADGE_REGISTRY, legacyBadgeId)) {
        return undefined;
    }

    const selectedTier = preferences?.[legacyBadgeId]?.[profileOwnerId];
    if (!selectedTier) return undefined;

    const tier = Object.entries(BADGE_REGISTRY[legacyBadgeId]).find(([tierKey]) => tierKey === selectedTier)?.[1];
    if (!tier) return undefined;

    const artwork = artworkReferences?.[legacyBadgeId]?.[selectedTier];
    if (!artwork?.mini || !artwork.tooltip) return undefined;

    return {
        name: tier.name,
        mini: artwork.mini,
        tooltip: artwork.tooltip
    };
}
