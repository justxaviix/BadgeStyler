/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 * Adapted for BadgeStyler by Xavi, 2026.
 */

import { definePluginSettings } from "@api/Settings";
import { React, Select, UserStore, useEffect, useStateFromStores } from "@webpack/common";
import { BADGE_REGISTRY, type BadgeCategory, type BadgePreferences } from "../../core/badgeRegistry.js";
import definePlugin, { OptionType, type PluginSettingComponentProps } from "@utils/types";

type ProfileTierMap = Record<string, string>;
type ProfileMapSetting = "gameTimeProfiles" | "accountAgeProfiles" | "gameVarietyProfiles" | "streamingProfiles";

export type BadgeProfilePreferences = Record<ProfileMapSetting, ProfileTierMap>;

export const PROFILE_MAP_KEYS = ["gameTimeProfiles", "accountAgeProfiles", "gameVarietyProfiles", "streamingProfiles"] as const;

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

function ProfileTierSelect({ setValue, settingKey }: PluginSettingComponentProps & { settingKey: ProfileMapSetting; }) {
    const currentUserId = useStateFromStores([UserStore], () => UserStore.getCurrentUser()?.id);
    const preferences = settings.use(PROFILE_SETTING_KEYS[settingKey])[settingKey];
    const selectedTier = currentUserId ? preferences[currentUserId] ?? "original" : "original";
    const config = PROFILE_SETTING_CONFIG[settingKey];

    useEffect(() => {
        migrateLegacyPreferences(currentUserId);
    }, [currentUserId]);

    return React.createElement("div", { style: { display: "flex", flexDirection: "column", gap: 8 } },
        React.createElement("strong", null, config.label),
        React.createElement(Select, {
            placeholder: config.label,
            options: tierOptions(config.category),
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

export const settings = definePluginSettings({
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

export function migrateForCurrentUser() {
    migrateLegacyPreferences(UserStore.getCurrentUser()?.id);
}

export function toCorePreferences(preferences: BadgeProfilePreferences): BadgePreferences {
    return {
        game_time: preferences.gameTimeProfiles,
        account_age: preferences.accountAgeProfiles,
        game_variety: preferences.gameVarietyProfiles,
        streaming: preferences.streamingProfiles
    };
}
