/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 * Adapted for BadgeStyler by Xavi, 2026.
 */

import definePlugin from "@utils/types";
import { UserStore } from "@webpack/common";
import { resolveBadgeArtwork } from "../../core/badgeRegistry.js";
import { BADGE_ARTWORK_REFERENCES } from "./assets.js";
import { migrateForCurrentUser, PROFILE_MAP_KEYS, settings, toCorePreferences, type BadgeProfilePreferences } from "./settings.js";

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
