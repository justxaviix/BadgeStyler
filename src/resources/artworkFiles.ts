/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 * BadgeStyler resource mapping by Xavi, reorganized from the existing
 * Equicord BadgeStyler implementation.
 */

import type { BadgeCategory, BadgeTier } from "../core/badgeRegistry.ts";

type BadgeArtworkFiles = {
    [Category in BadgeCategory]: {
        [Tier in BadgeTier<Category>]: {
            mini: string;
            tooltip: string;
        };
    };
};

export const BADGE_ARTWORK_FILES = {
    game_time: {
        casual: { mini: "casual-mini.png", tooltip: "casual-tooltip.svg" },
        recreational: { mini: "recreational-mini.png", tooltip: "recreational-tooltip.svg" },
        dedicated: { mini: "dedicated-mini.png", tooltip: "dedicated-tooltip.svg" },
        committed: { mini: "committed-mini.png", tooltip: "committed-tooltip.svg" },
        serious: { mini: "serious-mini.png", tooltip: "serious-tooltip.svg" },
        devoted: { mini: "devoted-mini.png", tooltip: "devoted-tooltip.svg" },
        seasoned: { mini: "seasoned-mini.png", tooltip: "seasoned-tooltip.svg" },
        ironclad: { mini: "ironclad-mini.png", tooltip: "ironclad-tooltip.svg" },
        unshakeable: { mini: "unshakeable-mini.png", tooltip: "unshakeable-tooltip.svg" },
        eternal: { mini: "eternal-mini.png", tooltip: "eternal-tooltip.svg" }
    },
    account_age: {
        one_year: { mini: "account-age-one_year-mini.png", tooltip: "account-age-one_year-tooltip.svg" },
        two_years: { mini: "account-age-two_years-mini.png", tooltip: "account-age-two_years-tooltip.svg" },
        three_years: { mini: "account-age-three_years-mini.png", tooltip: "account-age-three_years-tooltip.svg" },
        four_years: { mini: "account-age-four_years-mini.png", tooltip: "account-age-four_years-tooltip.svg" },
        five_years: { mini: "account-age-five_years-mini.png", tooltip: "account-age-five_years-tooltip.svg" },
        six_years: { mini: "account-age-six_years-mini.png", tooltip: "account-age-six_years-tooltip.svg" },
        seven_years: { mini: "account-age-seven_years-mini.png", tooltip: "account-age-seven_years-tooltip.svg" },
        eight_years: { mini: "account-age-eight_years-mini.png", tooltip: "account-age-eight_years-tooltip.svg" },
        nine_years: { mini: "account-age-nine_years-mini.png", tooltip: "account-age-nine_years-tooltip.svg" },
        ten_years: { mini: "account-age-ten_years-mini.png", tooltip: "account-age-ten_years-tooltip.svg" }
    },
    game_variety: {
        sampler: { mini: "game-variety-sampler-mini.png", tooltip: "game-variety-sampler-tooltip.svg" },
        dabbler: { mini: "game-variety-dabbler-mini.png", tooltip: "game-variety-dabbler-tooltip.svg" },
        enthusiast: { mini: "game-variety-enthusiast-mini.png", tooltip: "game-variety-enthusiast-tooltip.svg" },
        ranger: { mini: "game-variety-ranger-mini.png", tooltip: "game-variety-ranger-tooltip.svg" },
        explorer: { mini: "game-variety-explorer-mini.png", tooltip: "game-variety-explorer-tooltip.svg" },
        adventurer: { mini: "game-variety-adventurer-mini.png", tooltip: "game-variety-adventurer-tooltip.svg" },
        voyager: { mini: "game-variety-voyager-mini.png", tooltip: "game-variety-voyager-tooltip.svg" },
        maverick: { mini: "game-variety-maverick-mini.png", tooltip: "game-variety-maverick-tooltip.svg" },
        polymath: { mini: "game-variety-polymath-mini.png", tooltip: "game-variety-polymath-tooltip.svg" },
        universalist: { mini: "game-variety-universalist-mini.png", tooltip: "game-variety-universalist-tooltip.svg" }
    },
    streaming: {
        newcomer: { mini: "streaming-newcomer-mini.png", tooltip: "streaming-newcomer-tooltip.svg" },
        fledgling: { mini: "streaming-fledgling-mini.png", tooltip: "streaming-fledgling-tooltip.svg" },
        breakout: { mini: "streaming-breakout-mini.png", tooltip: "streaming-breakout-tooltip.svg" },
        standout: { mini: "streaming-standout-mini.png", tooltip: "streaming-standout-tooltip.svg" },
        trendsetter: { mini: "streaming-trendsetter-mini.png", tooltip: "streaming-trendsetter-tooltip.svg" },
        headliner: { mini: "streaming-headliner-mini.png", tooltip: "streaming-headliner-tooltip.svg" },
        star: { mini: "streaming-star-mini.png", tooltip: "streaming-star-tooltip.svg" },
        sensation: { mini: "streaming-sensation-mini.png", tooltip: "streaming-sensation-tooltip.svg" },
        visionary: { mini: "streaming-visionary-mini.png", tooltip: "streaming-visionary-tooltip.svg" },
        phenomenon: { mini: "streaming-phenomenon-mini.png", tooltip: "streaming-phenomenon-tooltip.svg" }
    }
} as const satisfies BadgeArtworkFiles;
