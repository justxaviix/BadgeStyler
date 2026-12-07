/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 * The Equicord asset-loader integration is reorganized from the existing
 * BadgeStyler implementation.
 */

import { BADGE_ARTWORK_FILES } from "../../resources/artworkFiles.js";
import type { BadgeArtworkReference, BadgeArtworkReferences, BadgeCategory } from "../../core/badgeRegistry.js";
import casualMini from "file://./../../../assets/casual-mini.png?base64";
import casualTooltip from "file://./../../../assets/casual-tooltip.svg?base64";
import committedMini from "file://./../../../assets/committed-mini.png?base64";
import committedTooltip from "file://./../../../assets/committed-tooltip.svg?base64";
import dedicatedMini from "file://./../../../assets/dedicated-mini.png?base64";
import dedicatedTooltip from "file://./../../../assets/dedicated-tooltip.svg?base64";
import devotedMini from "file://./../../../assets/devoted-mini.png?base64";
import devotedTooltip from "file://./../../../assets/devoted-tooltip.svg?base64";
import eternalMini from "file://./../../../assets/eternal-mini.png?base64";
import eternalTooltip from "file://./../../../assets/eternal-tooltip.svg?base64";
import ironcladMini from "file://./../../../assets/ironclad-mini.png?base64";
import ironcladTooltip from "file://./../../../assets/ironclad-tooltip.svg?base64";
import recreationalMini from "file://./../../../assets/recreational-mini.png?base64";
import recreationalTooltip from "file://./../../../assets/recreational-tooltip.svg?base64";
import seasonedMini from "file://./../../../assets/seasoned-mini.png?base64";
import seasonedTooltip from "file://./../../../assets/seasoned-tooltip.svg?base64";
import seriousMini from "file://./../../../assets/serious-mini.png?base64";
import seriousTooltip from "file://./../../../assets/serious-tooltip.svg?base64";
import unshakeableMini from "file://./../../../assets/unshakeable-mini.png?base64";
import unshakeableTooltip from "file://./../../../assets/unshakeable-tooltip.svg?base64";
import accountAgeOneYearMini from "file://./../../../assets/account-age-one_year-mini.png?base64";
import accountAgeOneYearTooltip from "file://./../../../assets/account-age-one_year-tooltip.svg?base64";
import accountAgeTwoYearsMini from "file://./../../../assets/account-age-two_years-mini.png?base64";
import accountAgeTwoYearsTooltip from "file://./../../../assets/account-age-two_years-tooltip.svg?base64";
import accountAgeThreeYearsMini from "file://./../../../assets/account-age-three_years-mini.png?base64";
import accountAgeThreeYearsTooltip from "file://./../../../assets/account-age-three_years-tooltip.svg?base64";
import accountAgeFourYearsMini from "file://./../../../assets/account-age-four_years-mini.png?base64";
import accountAgeFourYearsTooltip from "file://./../../../assets/account-age-four_years-tooltip.svg?base64";
import accountAgeFiveYearsMini from "file://./../../../assets/account-age-five_years-mini.png?base64";
import accountAgeFiveYearsTooltip from "file://./../../../assets/account-age-five_years-tooltip.svg?base64";
import accountAgeSixYearsMini from "file://./../../../assets/account-age-six_years-mini.png?base64";
import accountAgeSixYearsTooltip from "file://./../../../assets/account-age-six_years-tooltip.svg?base64";
import accountAgeSevenYearsMini from "file://./../../../assets/account-age-seven_years-mini.png?base64";
import accountAgeSevenYearsTooltip from "file://./../../../assets/account-age-seven_years-tooltip.svg?base64";
import accountAgeEightYearsMini from "file://./../../../assets/account-age-eight_years-mini.png?base64";
import accountAgeEightYearsTooltip from "file://./../../../assets/account-age-eight_years-tooltip.svg?base64";
import accountAgeNineYearsMini from "file://./../../../assets/account-age-nine_years-mini.png?base64";
import accountAgeNineYearsTooltip from "file://./../../../assets/account-age-nine_years-tooltip.svg?base64";
import accountAgeTenYearsMini from "file://./../../../assets/account-age-ten_years-mini.png?base64";
import accountAgeTenYearsTooltip from "file://./../../../assets/account-age-ten_years-tooltip.svg?base64";
import gameVarietySamplerMini from "file://./../../../assets/game-variety-sampler-mini.png?base64";
import gameVarietySamplerTooltip from "file://./../../../assets/game-variety-sampler-tooltip.svg?base64";
import gameVarietyDabblerMini from "file://./../../../assets/game-variety-dabbler-mini.png?base64";
import gameVarietyDabblerTooltip from "file://./../../../assets/game-variety-dabbler-tooltip.svg?base64";
import gameVarietyEnthusiastMini from "file://./../../../assets/game-variety-enthusiast-mini.png?base64";
import gameVarietyEnthusiastTooltip from "file://./../../../assets/game-variety-enthusiast-tooltip.svg?base64";
import gameVarietyRangerMini from "file://./../../../assets/game-variety-ranger-mini.png?base64";
import gameVarietyRangerTooltip from "file://./../../../assets/game-variety-ranger-tooltip.svg?base64";
import gameVarietyExplorerMini from "file://./../../../assets/game-variety-explorer-mini.png?base64";
import gameVarietyExplorerTooltip from "file://./../../../assets/game-variety-explorer-tooltip.svg?base64";
import gameVarietyAdventurerMini from "file://./../../../assets/game-variety-adventurer-mini.png?base64";
import gameVarietyAdventurerTooltip from "file://./../../../assets/game-variety-adventurer-tooltip.svg?base64";
import gameVarietyVoyagerMini from "file://./../../../assets/game-variety-voyager-mini.png?base64";
import gameVarietyVoyagerTooltip from "file://./../../../assets/game-variety-voyager-tooltip.svg?base64";
import gameVarietyMaverickMini from "file://./../../../assets/game-variety-maverick-mini.png?base64";
import gameVarietyMaverickTooltip from "file://./../../../assets/game-variety-maverick-tooltip.svg?base64";
import gameVarietyPolymathMini from "file://./../../../assets/game-variety-polymath-mini.png?base64";
import gameVarietyPolymathTooltip from "file://./../../../assets/game-variety-polymath-tooltip.svg?base64";
import gameVarietyUniversalistMini from "file://./../../../assets/game-variety-universalist-mini.png?base64";
import gameVarietyUniversalistTooltip from "file://./../../../assets/game-variety-universalist-tooltip.svg?base64";
import streamingNewcomerMini from "file://./../../../assets/streaming-newcomer-mini.png?base64";
import streamingNewcomerTooltip from "file://./../../../assets/streaming-newcomer-tooltip.svg?base64";
import streamingFledglingMini from "file://./../../../assets/streaming-fledgling-mini.png?base64";
import streamingFledglingTooltip from "file://./../../../assets/streaming-fledgling-tooltip.svg?base64";
import streamingBreakoutMini from "file://./../../../assets/streaming-breakout-mini.png?base64";
import streamingBreakoutTooltip from "file://./../../../assets/streaming-breakout-tooltip.svg?base64";
import streamingStandoutMini from "file://./../../../assets/streaming-standout-mini.png?base64";
import streamingStandoutTooltip from "file://./../../../assets/streaming-standout-tooltip.svg?base64";
import streamingTrendsetterMini from "file://./../../../assets/streaming-trendsetter-mini.png?base64";
import streamingTrendsetterTooltip from "file://./../../../assets/streaming-trendsetter-tooltip.svg?base64";
import streamingHeadlinerMini from "file://./../../../assets/streaming-headliner-mini.png?base64";
import streamingHeadlinerTooltip from "file://./../../../assets/streaming-headliner-tooltip.svg?base64";
import streamingStarMini from "file://./../../../assets/streaming-star-mini.png?base64";
import streamingStarTooltip from "file://./../../../assets/streaming-star-tooltip.svg?base64";
import streamingSensationMini from "file://./../../../assets/streaming-sensation-mini.png?base64";
import streamingSensationTooltip from "file://./../../../assets/streaming-sensation-tooltip.svg?base64";
import streamingVisionaryMini from "file://./../../../assets/streaming-visionary-mini.png?base64";
import streamingVisionaryTooltip from "file://./../../../assets/streaming-visionary-tooltip.svg?base64";
import streamingPhenomenonMini from "file://./../../../assets/streaming-phenomenon-mini.png?base64";
import streamingPhenomenonTooltip from "file://./../../../assets/streaming-phenomenon-tooltip.svg?base64";
const assetContents = {    "casual-mini.png": casualMini,
    "casual-tooltip.svg": casualTooltip,
    "committed-mini.png": committedMini,
    "committed-tooltip.svg": committedTooltip,
    "dedicated-mini.png": dedicatedMini,
    "dedicated-tooltip.svg": dedicatedTooltip,
    "devoted-mini.png": devotedMini,
    "devoted-tooltip.svg": devotedTooltip,
    "eternal-mini.png": eternalMini,
    "eternal-tooltip.svg": eternalTooltip,
    "ironclad-mini.png": ironcladMini,
    "ironclad-tooltip.svg": ironcladTooltip,
    "recreational-mini.png": recreationalMini,
    "recreational-tooltip.svg": recreationalTooltip,
    "seasoned-mini.png": seasonedMini,
    "seasoned-tooltip.svg": seasonedTooltip,
    "serious-mini.png": seriousMini,
    "serious-tooltip.svg": seriousTooltip,
    "unshakeable-mini.png": unshakeableMini,
    "unshakeable-tooltip.svg": unshakeableTooltip,
    "account-age-one_year-mini.png": accountAgeOneYearMini,
    "account-age-one_year-tooltip.svg": accountAgeOneYearTooltip,
    "account-age-two_years-mini.png": accountAgeTwoYearsMini,
    "account-age-two_years-tooltip.svg": accountAgeTwoYearsTooltip,
    "account-age-three_years-mini.png": accountAgeThreeYearsMini,
    "account-age-three_years-tooltip.svg": accountAgeThreeYearsTooltip,
    "account-age-four_years-mini.png": accountAgeFourYearsMini,
    "account-age-four_years-tooltip.svg": accountAgeFourYearsTooltip,
    "account-age-five_years-mini.png": accountAgeFiveYearsMini,
    "account-age-five_years-tooltip.svg": accountAgeFiveYearsTooltip,
    "account-age-six_years-mini.png": accountAgeSixYearsMini,
    "account-age-six_years-tooltip.svg": accountAgeSixYearsTooltip,
    "account-age-seven_years-mini.png": accountAgeSevenYearsMini,
    "account-age-seven_years-tooltip.svg": accountAgeSevenYearsTooltip,
    "account-age-eight_years-mini.png": accountAgeEightYearsMini,
    "account-age-eight_years-tooltip.svg": accountAgeEightYearsTooltip,
    "account-age-nine_years-mini.png": accountAgeNineYearsMini,
    "account-age-nine_years-tooltip.svg": accountAgeNineYearsTooltip,
    "account-age-ten_years-mini.png": accountAgeTenYearsMini,
    "account-age-ten_years-tooltip.svg": accountAgeTenYearsTooltip,
    "game-variety-sampler-mini.png": gameVarietySamplerMini,
    "game-variety-sampler-tooltip.svg": gameVarietySamplerTooltip,
    "game-variety-dabbler-mini.png": gameVarietyDabblerMini,
    "game-variety-dabbler-tooltip.svg": gameVarietyDabblerTooltip,
    "game-variety-enthusiast-mini.png": gameVarietyEnthusiastMini,
    "game-variety-enthusiast-tooltip.svg": gameVarietyEnthusiastTooltip,
    "game-variety-ranger-mini.png": gameVarietyRangerMini,
    "game-variety-ranger-tooltip.svg": gameVarietyRangerTooltip,
    "game-variety-explorer-mini.png": gameVarietyExplorerMini,
    "game-variety-explorer-tooltip.svg": gameVarietyExplorerTooltip,
    "game-variety-adventurer-mini.png": gameVarietyAdventurerMini,
    "game-variety-adventurer-tooltip.svg": gameVarietyAdventurerTooltip,
    "game-variety-voyager-mini.png": gameVarietyVoyagerMini,
    "game-variety-voyager-tooltip.svg": gameVarietyVoyagerTooltip,
    "game-variety-maverick-mini.png": gameVarietyMaverickMini,
    "game-variety-maverick-tooltip.svg": gameVarietyMaverickTooltip,
    "game-variety-polymath-mini.png": gameVarietyPolymathMini,
    "game-variety-polymath-tooltip.svg": gameVarietyPolymathTooltip,
    "game-variety-universalist-mini.png": gameVarietyUniversalistMini,
    "game-variety-universalist-tooltip.svg": gameVarietyUniversalistTooltip,
    "streaming-newcomer-mini.png": streamingNewcomerMini,
    "streaming-newcomer-tooltip.svg": streamingNewcomerTooltip,
    "streaming-fledgling-mini.png": streamingFledglingMini,
    "streaming-fledgling-tooltip.svg": streamingFledglingTooltip,
    "streaming-breakout-mini.png": streamingBreakoutMini,
    "streaming-breakout-tooltip.svg": streamingBreakoutTooltip,
    "streaming-standout-mini.png": streamingStandoutMini,
    "streaming-standout-tooltip.svg": streamingStandoutTooltip,
    "streaming-trendsetter-mini.png": streamingTrendsetterMini,
    "streaming-trendsetter-tooltip.svg": streamingTrendsetterTooltip,
    "streaming-headliner-mini.png": streamingHeadlinerMini,
    "streaming-headliner-tooltip.svg": streamingHeadlinerTooltip,
    "streaming-star-mini.png": streamingStarMini,
    "streaming-star-tooltip.svg": streamingStarTooltip,
    "streaming-sensation-mini.png": streamingSensationMini,
    "streaming-sensation-tooltip.svg": streamingSensationTooltip,
    "streaming-visionary-mini.png": streamingVisionaryMini,
    "streaming-visionary-tooltip.svg": streamingVisionaryTooltip,
    "streaming-phenomenon-mini.png": streamingPhenomenonMini,
    "streaming-phenomenon-tooltip.svg": streamingPhenomenonTooltip,} satisfies Record<string, string>;

function categoryReferences<Category extends BadgeCategory>(category: Category): NonNullable<BadgeArtworkReferences[Category]> {
    const references: Record<string, BadgeArtworkReference> = {};

    for (const [tier, files] of Object.entries(BADGE_ARTWORK_FILES[category]) as [string, { mini: string; tooltip: string }][]) {
        references[tier] = {
            mini: `data:image/png;base64,${assetContents[files.mini]}`,
            tooltip: `data:image/svg+xml;base64,${assetContents[files.tooltip]}`
        };
    }

    return references;
}

export const BADGE_ARTWORK_REFERENCES: BadgeArtworkReferences = {
    game_time: categoryReferences("game_time"),
    account_age: categoryReferences("account_age"),
    game_variety: categoryReferences("game_variety"),
    streaming: categoryReferences("streaming")
};
