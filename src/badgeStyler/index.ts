/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import definePlugin, { OptionType, type PluginSettingComponentProps } from "@utils/types";
import { React, Select, UserStore, useEffect, useStateFromStores } from "@webpack/common";
import {
    BADGE_REGISTRY,
    resolveBadgeArtwork,
    type BadgeArtworkReference,
    type BadgeArtworkReferences,
    type BadgeCategory,
    type BadgePreferences
} from "./badgeRegistry";
import { BADGE_ARTWORK_FILES } from "./artworkFiles";

import casualMini from "file://./assets/casual-mini.png?base64";
import casualTooltip from "file://./assets/casual-tooltip.svg?base64";
import committedMini from "file://./assets/committed-mini.png?base64";
import committedTooltip from "file://./assets/committed-tooltip.svg?base64";
import dedicatedMini from "file://./assets/dedicated-mini.png?base64";
import dedicatedTooltip from "file://./assets/dedicated-tooltip.svg?base64";
import devotedMini from "file://./assets/devoted-mini.png?base64";
import devotedTooltip from "file://./assets/devoted-tooltip.svg?base64";
import eternalMini from "file://./assets/eternal-mini.png?base64";
import eternalTooltip from "file://./assets/eternal-tooltip.svg?base64";
import ironcladMini from "file://./assets/ironclad-mini.png?base64";
import ironcladTooltip from "file://./assets/ironclad-tooltip.svg?base64";
import recreationalMini from "file://./assets/recreational-mini.png?base64";
import recreationalTooltip from "file://./assets/recreational-tooltip.svg?base64";
import seasonedMini from "file://./assets/seasoned-mini.png?base64";
import seasonedTooltip from "file://./assets/seasoned-tooltip.svg?base64";
import seriousMini from "file://./assets/serious-mini.png?base64";
import seriousTooltip from "file://./assets/serious-tooltip.svg?base64";
import unshakeableMini from "file://./assets/unshakeable-mini.png?base64";
import unshakeableTooltip from "file://./assets/unshakeable-tooltip.svg?base64";
import accountAgeOneYearMini from "file://./assets/account-age-one_year-mini.png?base64";
import accountAgeOneYearTooltip from "file://./assets/account-age-one_year-tooltip.svg?base64";
import accountAgeTwoYearsMini from "file://./assets/account-age-two_years-mini.png?base64";
import accountAgeTwoYearsTooltip from "file://./assets/account-age-two_years-tooltip.svg?base64";
import accountAgeThreeYearsMini from "file://./assets/account-age-three_years-mini.png?base64";
import accountAgeThreeYearsTooltip from "file://./assets/account-age-three_years-tooltip.svg?base64";
import accountAgeFourYearsMini from "file://./assets/account-age-four_years-mini.png?base64";
import accountAgeFourYearsTooltip from "file://./assets/account-age-four_years-tooltip.svg?base64";
import accountAgeFiveYearsMini from "file://./assets/account-age-five_years-mini.png?base64";
import accountAgeFiveYearsTooltip from "file://./assets/account-age-five_years-tooltip.svg?base64";
import accountAgeSixYearsMini from "file://./assets/account-age-six_years-mini.png?base64";
import accountAgeSixYearsTooltip from "file://./assets/account-age-six_years-tooltip.svg?base64";
import accountAgeSevenYearsMini from "file://./assets/account-age-seven_years-mini.png?base64";
import accountAgeSevenYearsTooltip from "file://./assets/account-age-seven_years-tooltip.svg?base64";
import accountAgeEightYearsMini from "file://./assets/account-age-eight_years-mini.png?base64";
import accountAgeEightYearsTooltip from "file://./assets/account-age-eight_years-tooltip.svg?base64";
import accountAgeNineYearsMini from "file://./assets/account-age-nine_years-mini.png?base64";
import accountAgeNineYearsTooltip from "file://./assets/account-age-nine_years-tooltip.svg?base64";
import accountAgeTenYearsMini from "file://./assets/account-age-ten_years-mini.png?base64";
import accountAgeTenYearsTooltip from "file://./assets/account-age-ten_years-tooltip.svg?base64";
import gameVarietySamplerMini from "file://./assets/game-variety-sampler-mini.png?base64";
import gameVarietySamplerTooltip from "file://./assets/game-variety-sampler-tooltip.svg?base64";
import gameVarietyDabblerMini from "file://./assets/game-variety-dabbler-mini.png?base64";
import gameVarietyDabblerTooltip from "file://./assets/game-variety-dabbler-tooltip.svg?base64";
import gameVarietyEnthusiastMini from "file://./assets/game-variety-enthusiast-mini.png?base64";
import gameVarietyEnthusiastTooltip from "file://./assets/game-variety-enthusiast-tooltip.svg?base64";
import gameVarietyRangerMini from "file://./assets/game-variety-ranger-mini.png?base64";
import gameVarietyRangerTooltip from "file://./assets/game-variety-ranger-tooltip.svg?base64";
import gameVarietyExplorerMini from "file://./assets/game-variety-explorer-mini.png?base64";
import gameVarietyExplorerTooltip from "file://./assets/game-variety-explorer-tooltip.svg?base64";
import gameVarietyAdventurerMini from "file://./assets/game-variety-adventurer-mini.png?base64";
import gameVarietyAdventurerTooltip from "file://./assets/game-variety-adventurer-tooltip.svg?base64";
import gameVarietyVoyagerMini from "file://./assets/game-variety-voyager-mini.png?base64";
import gameVarietyVoyagerTooltip from "file://./assets/game-variety-voyager-tooltip.svg?base64";
import gameVarietyMaverickMini from "file://./assets/game-variety-maverick-mini.png?base64";
import gameVarietyMaverickTooltip from "file://./assets/game-variety-maverick-tooltip.svg?base64";
import gameVarietyPolymathMini from "file://./assets/game-variety-polymath-mini.png?base64";
import gameVarietyPolymathTooltip from "file://./assets/game-variety-polymath-tooltip.svg?base64";
import gameVarietyUniversalistMini from "file://./assets/game-variety-universalist-mini.png?base64";
import gameVarietyUniversalistTooltip from "file://./assets/game-variety-universalist-tooltip.svg?base64";
import streamingNewcomerMini from "file://./assets/streaming-newcomer-mini.png?base64";
import streamingNewcomerTooltip from "file://./assets/streaming-newcomer-tooltip.svg?base64";
import streamingFledglingMini from "file://./assets/streaming-fledgling-mini.png?base64";
import streamingFledglingTooltip from "file://./assets/streaming-fledgling-tooltip.svg?base64";
import streamingBreakoutMini from "file://./assets/streaming-breakout-mini.png?base64";
import streamingBreakoutTooltip from "file://./assets/streaming-breakout-tooltip.svg?base64";
import streamingStandoutMini from "file://./assets/streaming-standout-mini.png?base64";
import streamingStandoutTooltip from "file://./assets/streaming-standout-tooltip.svg?base64";
import streamingTrendsetterMini from "file://./assets/streaming-trendsetter-mini.png?base64";
import streamingTrendsetterTooltip from "file://./assets/streaming-trendsetter-tooltip.svg?base64";
import streamingHeadlinerMini from "file://./assets/streaming-headliner-mini.png?base64";
import streamingHeadlinerTooltip from "file://./assets/streaming-headliner-tooltip.svg?base64";
import streamingStarMini from "file://./assets/streaming-star-mini.png?base64";
import streamingStarTooltip from "file://./assets/streaming-star-tooltip.svg?base64";
import streamingSensationMini from "file://./assets/streaming-sensation-mini.png?base64";
import streamingSensationTooltip from "file://./assets/streaming-sensation-tooltip.svg?base64";
import streamingVisionaryMini from "file://./assets/streaming-visionary-mini.png?base64";
import streamingVisionaryTooltip from "file://./assets/streaming-visionary-tooltip.svg?base64";
import streamingPhenomenonMini from "file://./assets/streaming-phenomenon-mini.png?base64";
import streamingPhenomenonTooltip from "file://./assets/streaming-phenomenon-tooltip.svg?base64";

type ProfileTierMap = Record<string, string>;
type ProfileMapSetting = "gameTimeProfiles" | "accountAgeProfiles" | "gameVarietyProfiles" | "streamingProfiles";
type BadgeProfilePreferences = Record<ProfileMapSetting, ProfileTierMap>;

const PROFILE_MAP_KEYS = ["gameTimeProfiles", "accountAgeProfiles", "gameVarietyProfiles", "streamingProfiles"] as const;
const PROFILE_SETTING_KEYS = {
    gameTimeProfiles: ["gameTimeProfiles"],
    accountAgeProfiles: ["accountAgeProfiles"],
    gameVarietyProfiles: ["gameVarietyProfiles"],
    streamingProfiles: ["streamingProfiles"]
} as const;

const PROFILE_SETTING_CONFIG = {
    gameTimeProfiles: { label: "Game Time", category: "game_time" },
    accountAgeProfiles: { label: "Account Age", category: "account_age" },
    gameVarietyProfiles: { label: "Game Variety", category: "game_variety" },
    streamingProfiles: { label: "Streaming", category: "streaming" }
} satisfies Record<ProfileMapSetting, { label: string; category: BadgeCategory }>;

const CATEGORY_PROFILE_SETTING = {
    game_time: "gameTimeProfiles",
    account_age: "accountAgeProfiles",
    game_variety: "gameVarietyProfiles",
    streaming: "streamingProfiles"
} satisfies Record<BadgeCategory, ProfileMapSetting>;

function tierOptions(category: BadgeCategory) {
    return [
        { label: "Original", value: "original" },
        ...Object.entries(BADGE_REGISTRY[category]).map(([value, tier]) => ({ label: tier.name, value }))
    ];
}

function legacyTierOptions(category: BadgeCategory) {
    return [
        { label: "Original", value: "original", default: true },
        ...Object.entries(BADGE_REGISTRY[category]).map(([value, tier]) => ({ label: tier.name, value }))
    ];
}

function isBadgeCategory(category: string): category is BadgeCategory {
    return Object.hasOwn(BADGE_REGISTRY, category);
}

function ProfileTierSelect({ setValue, settingKey }: PluginSettingComponentProps & { settingKey: ProfileMapSetting; }) {
    const currentUserId = useStateFromStores([UserStore], () => UserStore.getCurrentUser()?.id);
    const preferences = settings.use(PROFILE_SETTING_KEYS[settingKey])[settingKey];
    const selectedTier = currentUserId ? preferences[currentUserId] ?? "original" : "original";

    useEffect(() => {
        migrateLegacyPreferences(currentUserId);
    }, [currentUserId]);

    const config = PROFILE_SETTING_CONFIG[settingKey];
    const options = tierOptions(config.category);

    return React.createElement("div", { style: { display: "flex", flexDirection: "column", gap: 8 } },
        React.createElement("strong", null, config.label),
        React.createElement(Select, {
            placeholder: config.label,
            options,
            isSelected: value => value === selectedTier,
            select: (value: string) => {
                if (!currentUserId) return;

                migrateLegacyPreferences(currentUserId);
                const next = { ...settings.store[settingKey] };
                if (value === "original") delete next[currentUserId];
                else next[currentUserId] = value;
                setValue(next);
            },
            serialize: value => value,
            renderOptionLabel: option => option.label,
            renderOptionValue: selected => selected[0]?.label ?? "Original"
        })
    );
}

const settings = definePluginSettings({
    selectedTier: {
        type: OptionType.SELECT,
        description: "Choose the tier artwork shown for Game Time badges. This does not change achievement progress or ownership.",
        options: legacyTierOptions("game_time"),
        hidden: true,
        restartNeeded: false
    },
    accountAgeTier: {
        type: OptionType.SELECT,
        description: "Choose the tier artwork shown for account age badges. This does not change achievement progress or ownership.",
        options: legacyTierOptions("account_age"),
        hidden: true,
        restartNeeded: false
    },
    gameVarietyTier: {
        type: OptionType.SELECT,
        description: "Choose the tier artwork shown for game variety badges. This does not change achievement progress or ownership.",
        options: legacyTierOptions("game_variety"),
        hidden: true,
        restartNeeded: false
    },
    streamingTier: {
        type: OptionType.SELECT,
        description: "Choose the tier artwork shown for streaming badges. This does not change achievement progress or ownership.",
        options: legacyTierOptions("streaming"),
        hidden: true,
        restartNeeded: false
    },
    gameTimeProfiles: {
        type: OptionType.COMPONENT,
        default: {} as ProfileTierMap,
        component: props => React.createElement(ProfileTierSelect, { ...props, settingKey: "gameTimeProfiles" })
    },
    accountAgeProfiles: {
        type: OptionType.COMPONENT,
        default: {} as ProfileTierMap,
        component: props => React.createElement(ProfileTierSelect, { ...props, settingKey: "accountAgeProfiles" })
    },
    gameVarietyProfiles: {
        type: OptionType.COMPONENT,
        default: {} as ProfileTierMap,
        component: props => React.createElement(ProfileTierSelect, { ...props, settingKey: "gameVarietyProfiles" })
    },
    streamingProfiles: {
        type: OptionType.COMPONENT,
        default: {} as ProfileTierMap,
        component: props => React.createElement(ProfileTierSelect, { ...props, settingKey: "streamingProfiles" })
    },
    profilePreferencesMigrated: {
        type: OptionType.BOOLEAN,
        description: "Tracks migration of existing global selections.",
        default: false,
        hidden: true
    }
});

function migrateLegacyPreferences(userId: string | undefined) {
    if (!userId || settings.store.profilePreferencesMigrated) return;

    if (!Object.hasOwn(settings.store.gameTimeProfiles, userId) && settings.store.selectedTier !== "original") {
        settings.store.gameTimeProfiles[userId] = settings.store.selectedTier;
    }
    if (!Object.hasOwn(settings.store.accountAgeProfiles, userId) && settings.store.accountAgeTier !== "original") {
        settings.store.accountAgeProfiles[userId] = settings.store.accountAgeTier;
    }
    if (!Object.hasOwn(settings.store.gameVarietyProfiles, userId) && settings.store.gameVarietyTier !== "original") {
        settings.store.gameVarietyProfiles[userId] = settings.store.gameVarietyTier;
    }
    if (!Object.hasOwn(settings.store.streamingProfiles, userId) && settings.store.streamingTier !== "original") {
        settings.store.streamingProfiles[userId] = settings.store.streamingTier;
    }

    settings.store.selectedTier = "original";
    settings.store.accountAgeTier = "original";
    settings.store.gameVarietyTier = "original";
    settings.store.streamingTier = "original";
    settings.store.profilePreferencesMigrated = true;
}

function migrateForCurrentUser() {
    migrateLegacyPreferences(UserStore.getCurrentUser()?.id);
}

const assetContents = {
    "casual-mini.png": casualMini,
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
    "streaming-phenomenon-tooltip.svg": streamingPhenomenonTooltip
} satisfies Record<string, string>;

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

const BADGE_ARTWORK_REFERENCES: BadgeArtworkReferences = {
    game_time: categoryReferences("game_time"),
    account_age: categoryReferences("account_age"),
    game_variety: categoryReferences("game_variety"),
    streaming: categoryReferences("streaming")
};

function toCorePreferences(preferences: BadgeProfilePreferences): BadgePreferences {
    return {
        game_time: preferences.gameTimeProfiles,
        account_age: preferences.accountAgeProfiles,
        game_variety: preferences.gameVarietyProfiles,
        streaming: preferences.streamingProfiles
    };
}

function getBadgeArtwork(legacyBadgeId: string, profileOwnerId: string | undefined, preferences: BadgeProfilePreferences) {
    const currentUserId = UserStore.getCurrentUser()?.id;
    if (!currentUserId || profileOwnerId !== currentUserId) return;

    return resolveBadgeArtwork({
        legacyBadgeId,
        profileOwnerId,
        preferences: toCorePreferences(preferences),
        artworkReferences: BADGE_ARTWORK_REFERENCES
    });
}

const diagnosticSnapshots = new Map<string, string>();

function diagnoseBadgeArtwork(path: "Mini" | "Tooltip", legacyBadgeId: string, profileOwnerId: string | undefined, preferences: BadgeProfilePreferences) {
    const currentUserId = UserStore.getCurrentUser()?.id;
    const artwork = getBadgeArtwork(legacyBadgeId, profileOwnerId, preferences);
    if (!isBadgeCategory(legacyBadgeId)) return artwork;
    const settingKey = CATEGORY_PROFILE_SETTING[legacyBadgeId];
    const selectedTier = profileOwnerId ? preferences[settingKey][profileOwnerId] ?? "original" : undefined;

    const details = {
        legacyBadgeId,
        profileOwnerId: profileOwnerId ?? null,
        currentUserId: currentUserId ?? null,
        ownerMatchesCurrentUser: Boolean(profileOwnerId && profileOwnerId === currentUserId),
        selectedTier: selectedTier ?? "unavailable",
        resolverReturnedCustomArtwork: Boolean(artwork),
        selectedImageSource: artwork
            ? path === "Mini" ? "custom PNG" : "custom SVG"
            : "original Discord source"
    };
    const snapshot = JSON.stringify(details);
    const key = `${path}:${legacyBadgeId}:${profileOwnerId ?? "<missing>"}`;

    if (diagnosticSnapshots.get(key) !== snapshot) {
        diagnosticSnapshots.set(key, snapshot);
        console.info(path === "Mini" ? "[BadgeStyler Diagnostic][Mini]" : "[BadgeStyler Diagnostic][Tooltip]", details);
    }

    return artwork;
}

export default definePlugin({
    name: "BadgeStyler",
    description: "Custom visual styling for Discord achievement badges",
    authors: [{ name: "Xavi", id: 205904290366095360n }],
    settings,
    profileMapKeys: PROFILE_MAP_KEYS,
    getBadgeArtwork,
    diagnoseBadgeArtwork,
    start() {
        migrateForCurrentUser();
        UserStore.addChangeListener(migrateForCurrentUser);
    },
    stop() {
        UserStore.removeChangeListener(migrateForCurrentUser);
    },
    patches: [
        {
            find: "#{intl::PROFILE_USER_BADGES}",
            group: true,
            replacement: [
                {
                    match: /function \i\(\i\)\{(?=let \i,\i,\i,\{children:\i,legacyBadgeId:\i,userId:\i)/,
                    replace: '$&const badgeStylerSettings=$self.settings.use($self.profileMapKeys);'
                },
                {
                    match: /function ek\([^)]*\)\{/,
                    replace: '$&const badgeStylerSettings=$self.settings.use($self.profileMapKeys);'
                },
                {
                    match: /(?<=\{title:)(\i)(?=,eyebrow:\i,body:)/,
                    replace: '$self.diagnoseBadgeArtwork("Tooltip",c,_,badgeStylerSettings)?.name??$1'
                },
                {
                    match: /(?<=badgeImage:)(\i)(?=,badgeName:)/,
                    replace: '$self.diagnoseBadgeArtwork("Tooltip",c,_,badgeStylerSettings)?.tooltip??$1'
                },
                {
                    match: /alt:" ","aria-hidden":!0,src:(\i)\.iconSrc\?\?\(0,(\i)\.L7\)\(\1\.icon\),className:(\i)\(\)\((\i)\.(\i),(\i)\)/,
                    replace: 'alt:" ","aria-hidden":!0,src:$self.diagnoseBadgeArtwork("Mini",$1.id,c?.userId,badgeStylerSettings)?.mini??$1.iconSrc??(0,$2.L7)($1.icon),className:$3()($4.$5,$6)'
                }
            ]
        }
    ]
});
