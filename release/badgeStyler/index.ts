import { definePluginSettings } from "@api/Settings";
import definePlugin, { OptionType, type PluginSettingComponentProps } from "@utils/types";
import { React, Select, UserStore, useEffect, useStateFromStores } from "@webpack/common";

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

const selectorConfig = {
    gameTimeProfiles: {
        label: "Game Time",
        options: ["original", "casual", "recreational", "dedicated", "committed", "serious", "devoted", "seasoned", "ironclad", "unshakeable", "eternal"]
    },
    accountAgeProfiles: {
        label: "Account Age",
        options: ["original", "one_year", "two_years", "three_years", "four_years", "five_years", "six_years", "seven_years", "eight_years", "nine_years", "ten_years"]
    },
    gameVarietyProfiles: {
        label: "Game Variety",
        options: ["original", "sampler", "dabbler", "enthusiast", "ranger", "explorer", "adventurer", "voyager", "maverick", "polymath", "universalist"]
    },
    streamingProfiles: {
        label: "Streaming",
        options: ["original", "newcomer", "fledgling", "breakout", "standout", "trendsetter", "headliner", "star", "sensation", "visionary", "phenomenon"]
    }
} satisfies Record<ProfileMapSetting, { label: string; options: string[]; }>;

const tierNames: Record<string, string> = {
    original: "Original",
    casual: "Casual",
    recreational: "Recreational",
    dedicated: "Dedicated",
    committed: "Committed",
    serious: "Serious",
    devoted: "Devoted",
    seasoned: "Seasoned",
    ironclad: "Ironclad",
    unshakeable: "Unshakeable",
    eternal: "Eternal",
    one_year: "Seed",
    two_years: "Sprout",
    three_years: "Sapling",
    four_years: "Bud",
    five_years: "Blossom",
    six_years: "Redwood",
    seven_years: "Sequoia",
    eight_years: "Bristlecone",
    nine_years: "Stromatolite",
    ten_years: "Primordial",
    sampler: "Sampler",
    dabbler: "Dabbler",
    enthusiast: "Enthusiast",
    ranger: "Ranger",
    explorer: "Explorer",
    adventurer: "Adventurer",
    voyager: "Voyager",
    maverick: "Maverick",
    polymath: "Polymath",
    universalist: "Universalist",
    newcomer: "Newcomer",
    fledgling: "Fledgling",
    breakout: "Breakout",
    standout: "Standout",
    trendsetter: "Trendsetter",
    headliner: "Headliner",
    star: "Star",
    sensation: "Sensation",
    visionary: "Visionary",
    phenomenon: "Phenomenon"
};

function ProfileTierSelect({ setValue, settingKey }: PluginSettingComponentProps & { settingKey: ProfileMapSetting; }) {
    const currentUserId = useStateFromStores([UserStore], () => UserStore.getCurrentUser()?.id);
    const preferences = settings.use(PROFILE_SETTING_KEYS[settingKey])[settingKey];
    const selectedTier = currentUserId ? preferences[currentUserId] ?? "original" : "original";

    useEffect(() => {
        migrateLegacyPreferences(currentUserId);
    }, [currentUserId]);

    const options = selectorConfig[settingKey].options.map(value => ({ label: tierNames[value], value }));

    return React.createElement("div", { style: { display: "flex", flexDirection: "column", gap: 8 } },
        React.createElement("strong", null, selectorConfig[settingKey].label),
        React.createElement(Select, {
            placeholder: selectorConfig[settingKey].label,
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
        options: [
            { label: "Original", value: "original", default: true },
            { label: "Casual", value: "casual" },
            { label: "Recreational", value: "recreational" },
            { label: "Dedicated", value: "dedicated" },
            { label: "Committed", value: "committed" },
            { label: "Serious", value: "serious" },
            { label: "Devoted", value: "devoted" },
            { label: "Seasoned", value: "seasoned" },
            { label: "Ironclad", value: "ironclad" },
            { label: "Unshakeable", value: "unshakeable" },
            { label: "Eternal", value: "eternal" }
        ],
        hidden: true,
        restartNeeded: false
    },
    accountAgeTier: {
        type: OptionType.SELECT,
        description: "Choose the tier artwork shown for account age badges. This does not change achievement progress or ownership.",
        options: [
            { label: "Original", value: "original", default: true },
            { label: "Seed", value: "one_year" },
            { label: "Sprout", value: "two_years" },
            { label: "Sapling", value: "three_years" },
            { label: "Bud", value: "four_years" },
            { label: "Blossom", value: "five_years" },
            { label: "Redwood", value: "six_years" },
            { label: "Sequoia", value: "seven_years" },
            { label: "Bristlecone", value: "eight_years" },
            { label: "Stromatolite", value: "nine_years" },
            { label: "Primordial", value: "ten_years" }
        ],
        hidden: true,
        restartNeeded: false
    },
    gameVarietyTier: {
        type: OptionType.SELECT,
        description: "Choose the tier artwork shown for game variety badges. This does not change achievement progress or ownership.",
        options: [
            { label: "Original", value: "original", default: true },
            { label: "Sampler", value: "sampler" },
            { label: "Dabbler", value: "dabbler" },
            { label: "Enthusiast", value: "enthusiast" },
            { label: "Ranger", value: "ranger" },
            { label: "Explorer", value: "explorer" },
            { label: "Adventurer", value: "adventurer" },
            { label: "Voyager", value: "voyager" },
            { label: "Maverick", value: "maverick" },
            { label: "Polymath", value: "polymath" },
            { label: "Universalist", value: "universalist" }
        ],
        hidden: true,
        restartNeeded: false
    },
    streamingTier: {
        type: OptionType.SELECT,
        description: "Choose the tier artwork shown for streaming badges. This does not change achievement progress or ownership.",
        options: [
            { label: "Original", value: "original", default: true },
            { label: "Newcomer", value: "newcomer" },
            { label: "Fledgling", value: "fledgling" },
            { label: "Breakout", value: "breakout" },
            { label: "Standout", value: "standout" },
            { label: "Trendsetter", value: "trendsetter" },
            { label: "Headliner", value: "headliner" },
            { label: "Star", value: "star" },
            { label: "Sensation", value: "sensation" },
            { label: "Visionary", value: "visionary" },
            { label: "Phenomenon", value: "phenomenon" }
        ],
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

const tierArtwork = {
    casual: { name: "Casual", mini: `data:image/png;base64,${casualMini}`, tooltip: `data:image/svg+xml;base64,${casualTooltip}` },
    recreational: { name: "Recreational", mini: `data:image/png;base64,${recreationalMini}`, tooltip: `data:image/svg+xml;base64,${recreationalTooltip}` },
    dedicated: { name: "Dedicated", mini: `data:image/png;base64,${dedicatedMini}`, tooltip: `data:image/svg+xml;base64,${dedicatedTooltip}` },
    committed: { name: "Committed", mini: `data:image/png;base64,${committedMini}`, tooltip: `data:image/svg+xml;base64,${committedTooltip}` },
    serious: { name: "Serious", mini: `data:image/png;base64,${seriousMini}`, tooltip: `data:image/svg+xml;base64,${seriousTooltip}` },
    devoted: { name: "Devoted", mini: `data:image/png;base64,${devotedMini}`, tooltip: `data:image/svg+xml;base64,${devotedTooltip}` },
    seasoned: { name: "Seasoned", mini: `data:image/png;base64,${seasonedMini}`, tooltip: `data:image/svg+xml;base64,${seasonedTooltip}` },
    ironclad: { name: "Ironclad", mini: `data:image/png;base64,${ironcladMini}`, tooltip: `data:image/svg+xml;base64,${ironcladTooltip}` },
    unshakeable: { name: "Unshakeable", mini: `data:image/png;base64,${unshakeableMini}`, tooltip: `data:image/svg+xml;base64,${unshakeableTooltip}` },
    eternal: { name: "Eternal", mini: `data:image/png;base64,${eternalMini}`, tooltip: `data:image/svg+xml;base64,${eternalTooltip}` }
};

const categoryArtwork = {
    account_age: {
        one_year: { name: "Seed", mini: `data:image/png;base64,${accountAgeOneYearMini}`, tooltip: `data:image/svg+xml;base64,${accountAgeOneYearTooltip}` },
        two_years: { name: "Sprout", mini: `data:image/png;base64,${accountAgeTwoYearsMini}`, tooltip: `data:image/svg+xml;base64,${accountAgeTwoYearsTooltip}` },
        three_years: { name: "Sapling", mini: `data:image/png;base64,${accountAgeThreeYearsMini}`, tooltip: `data:image/svg+xml;base64,${accountAgeThreeYearsTooltip}` },
        four_years: { name: "Bud", mini: `data:image/png;base64,${accountAgeFourYearsMini}`, tooltip: `data:image/svg+xml;base64,${accountAgeFourYearsTooltip}` },
        five_years: { name: "Blossom", mini: `data:image/png;base64,${accountAgeFiveYearsMini}`, tooltip: `data:image/svg+xml;base64,${accountAgeFiveYearsTooltip}` },
        six_years: { name: "Redwood", mini: `data:image/png;base64,${accountAgeSixYearsMini}`, tooltip: `data:image/svg+xml;base64,${accountAgeSixYearsTooltip}` },
        seven_years: { name: "Sequoia", mini: `data:image/png;base64,${accountAgeSevenYearsMini}`, tooltip: `data:image/svg+xml;base64,${accountAgeSevenYearsTooltip}` },
        eight_years: { name: "Bristlecone", mini: `data:image/png;base64,${accountAgeEightYearsMini}`, tooltip: `data:image/svg+xml;base64,${accountAgeEightYearsTooltip}` },
        nine_years: { name: "Stromatolite", mini: `data:image/png;base64,${accountAgeNineYearsMini}`, tooltip: `data:image/svg+xml;base64,${accountAgeNineYearsTooltip}` },
        ten_years: { name: "Primordial", mini: `data:image/png;base64,${accountAgeTenYearsMini}`, tooltip: `data:image/svg+xml;base64,${accountAgeTenYearsTooltip}` }
    },
    game_variety: {
        sampler: { name: "Sampler", mini: `data:image/png;base64,${gameVarietySamplerMini}`, tooltip: `data:image/svg+xml;base64,${gameVarietySamplerTooltip}` },
        dabbler: { name: "Dabbler", mini: `data:image/png;base64,${gameVarietyDabblerMini}`, tooltip: `data:image/svg+xml;base64,${gameVarietyDabblerTooltip}` },
        enthusiast: { name: "Enthusiast", mini: `data:image/png;base64,${gameVarietyEnthusiastMini}`, tooltip: `data:image/svg+xml;base64,${gameVarietyEnthusiastTooltip}` },
        ranger: { name: "Ranger", mini: `data:image/png;base64,${gameVarietyRangerMini}`, tooltip: `data:image/svg+xml;base64,${gameVarietyRangerTooltip}` },
        explorer: { name: "Explorer", mini: `data:image/png;base64,${gameVarietyExplorerMini}`, tooltip: `data:image/svg+xml;base64,${gameVarietyExplorerTooltip}` },
        adventurer: { name: "Adventurer", mini: `data:image/png;base64,${gameVarietyAdventurerMini}`, tooltip: `data:image/svg+xml;base64,${gameVarietyAdventurerTooltip}` },
        voyager: { name: "Voyager", mini: `data:image/png;base64,${gameVarietyVoyagerMini}`, tooltip: `data:image/svg+xml;base64,${gameVarietyVoyagerTooltip}` },
        maverick: { name: "Maverick", mini: `data:image/png;base64,${gameVarietyMaverickMini}`, tooltip: `data:image/svg+xml;base64,${gameVarietyMaverickTooltip}` },
        polymath: { name: "Polymath", mini: `data:image/png;base64,${gameVarietyPolymathMini}`, tooltip: `data:image/svg+xml;base64,${gameVarietyPolymathTooltip}` },
        universalist: { name: "Universalist", mini: `data:image/png;base64,${gameVarietyUniversalistMini}`, tooltip: `data:image/svg+xml;base64,${gameVarietyUniversalistTooltip}` }
    },
    streaming: {
        newcomer: { name: "Newcomer", mini: `data:image/png;base64,${streamingNewcomerMini}`, tooltip: `data:image/svg+xml;base64,${streamingNewcomerTooltip}` },
        fledgling: { name: "Fledgling", mini: `data:image/png;base64,${streamingFledglingMini}`, tooltip: `data:image/svg+xml;base64,${streamingFledglingTooltip}` },
        breakout: { name: "Breakout", mini: `data:image/png;base64,${streamingBreakoutMini}`, tooltip: `data:image/svg+xml;base64,${streamingBreakoutTooltip}` },
        standout: { name: "Standout", mini: `data:image/png;base64,${streamingStandoutMini}`, tooltip: `data:image/svg+xml;base64,${streamingStandoutTooltip}` },
        trendsetter: { name: "Trendsetter", mini: `data:image/png;base64,${streamingTrendsetterMini}`, tooltip: `data:image/svg+xml;base64,${streamingTrendsetterTooltip}` },
        headliner: { name: "Headliner", mini: `data:image/png;base64,${streamingHeadlinerMini}`, tooltip: `data:image/svg+xml;base64,${streamingHeadlinerTooltip}` },
        star: { name: "Star", mini: `data:image/png;base64,${streamingStarMini}`, tooltip: `data:image/svg+xml;base64,${streamingStarTooltip}` },
        sensation: { name: "Sensation", mini: `data:image/png;base64,${streamingSensationMini}`, tooltip: `data:image/svg+xml;base64,${streamingSensationTooltip}` },
        visionary: { name: "Visionary", mini: `data:image/png;base64,${streamingVisionaryMini}`, tooltip: `data:image/svg+xml;base64,${streamingVisionaryTooltip}` },
        phenomenon: { name: "Phenomenon", mini: `data:image/png;base64,${streamingPhenomenonMini}`, tooltip: `data:image/svg+xml;base64,${streamingPhenomenonTooltip}` }
    }
};

interface BadgeArtwork {
    name: string;
    mini: string;
    tooltip: string;
}

function findTierArtwork<T extends Record<string, BadgeArtwork>>(artwork: T, tier: string | undefined) {
    return tier && Object.hasOwn(artwork, tier) ? artwork[tier as keyof T] : undefined;
}

function getBadgeArtwork(legacyBadgeId: string, profileOwnerId: string | undefined, preferences: BadgeProfilePreferences) {
    const currentUserId = UserStore.getCurrentUser()?.id;
    if (!currentUserId || profileOwnerId !== currentUserId) return;

    switch (legacyBadgeId) {
        case "game_time":
            return findTierArtwork(tierArtwork, preferences.gameTimeProfiles[currentUserId]);
        case "account_age":
            return findTierArtwork(categoryArtwork.account_age, preferences.accountAgeProfiles[currentUserId]);
        case "game_variety":
            return findTierArtwork(categoryArtwork.game_variety, preferences.gameVarietyProfiles[currentUserId]);
        case "streaming":
            return findTierArtwork(categoryArtwork.streaming, preferences.streamingProfiles[currentUserId]);
    }
}

const diagnosticSnapshots = new Map<string, string>();

function diagnoseBadgeArtwork(path: "Mini" | "Tooltip", legacyBadgeId: string, profileOwnerId: string | undefined, preferences: BadgeProfilePreferences) {
    const currentUserId = UserStore.getCurrentUser()?.id;
    const artwork = getBadgeArtwork(legacyBadgeId, profileOwnerId, preferences);
    let selectedTier: string | undefined;

    switch (legacyBadgeId) {
        case "game_time":
            selectedTier = profileOwnerId ? preferences.gameTimeProfiles[profileOwnerId] ?? "original" : undefined;
            break;
        case "account_age":
            selectedTier = profileOwnerId ? preferences.accountAgeProfiles[profileOwnerId] ?? "original" : undefined;
            break;
        case "game_variety":
            selectedTier = profileOwnerId ? preferences.gameVarietyProfiles[profileOwnerId] ?? "original" : undefined;
            break;
        case "streaming":
            selectedTier = profileOwnerId ? preferences.streamingProfiles[profileOwnerId] ?? "original" : undefined;
            break;
        default:
            return artwork;
    }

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
    tierArtwork,
    categoryArtwork,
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
