# BadgeStyler

<p align="center">
  <img src="repoArt/demo.png" width="600" alt="BadgeStyler Demonstration">
</p>

<p align="center">
  <img src="src/badgeStyler/assets/account-age-ten_years-mini.png" width="48" alt="Account Age badge">
  <img src="src/badgeStyler/assets/eternal-mini.png" width="48" alt="Game Time badge">
  <img src="src/badgeStyler/assets/game-variety-universalist-mini.png" width="48" alt="Game Variety badge">
  <img src="src/badgeStyler/assets/streaming-phenomenon-mini.png" width="48" alt="Streaming badge">
</p>

<p align="center">A plugin to choose how achievement badges look on your own Discord profile.</p>

<p align="center"><strong>Equicord</strong> · 4 categories · 40 tiers · GPL-3.0-or-later</p>

## Support

Join the [Solasity Discord server](https://discord.gg/nAEFne5KBK) for support, questions and discussion.

## What BadgeStyler changes

Choose the displayed tier name and artwork for four Discord achievement badge categories. BadgeStyler changes their appearance without changing achievement statistics, progress, ownership or unlock status.

Each category has ten tier appearances:

| Category | Available appearances |
| --- | --- |
| Game Time | Casual, Recreational, Dedicated, Committed, Serious, Devoted, Seasoned, Ironclad, Unshakeable, Eternal |
| Account Age | Seed, Sprout, Sapling, Bud, Blossom, Redwood, Sequoia, Bristlecone, Stromatolite, Primordial |
| Game Variety | Sampler, Dabbler, Enthusiast, Ranger, Explorer, Adventurer, Voyager, Maverick, Polymath, Universalist |
| Streaming | Newcomer, Fledgling, Breakout, Standout, Trendsetter, Headliner, Star, Sensation, Visionary, Phenomenon |

## Profile scope and settings

Your selections affect only your own profile. Other profiles retain Discord's native badge appearance.

A badge also retains its native appearance if there is no valid custom selection. Every category starts at **Original**, and Equicord stores your selections per user in its plugin settings.

## Requirements and compatibility

BadgeStyler currently targets Equicord.

The v1.0.0 release has been tested against Equicord snapshot `2026-12-05` (commit `d4c6a3be8`). Compatibility with other Equicord versions has not yet been established.

Vencord support is not currently available.

## Privacy and diagnostics

BadgeStyler does not require an account or separate login. It has no backend, and preferences are stored through Equicord's plugin settings.

The Equicord plugin logs badge-rendering diagnostics to the console. Entries include the badge category, profile owner ID, current-user ID, whether those IDs match, selected tier, artwork resolution status and whether the native or custom image source was selected.

Diagnostics are logged again when those details change for a rendering path and profile key.

## Development

Use Node.js 22.18.0 or newer. From the project root, install dependencies and run the checks:

```sh
npm ci
npm test
npm run typecheck
```

`npm test` runs the internal badge registry tests. `npm run typecheck` checks the standalone TypeScript project.

These checks do not verify runtime integration with Discord or Equicord. Plugin changes should also be tested in the Equicord environment.

## Project status

BadgeStyler is preparing for its first official release. The current integration target is Equicord.

Vencord support is planned for a future release but has not been implemented. Shared-profile functionality is also future work.

## Licence and acknowledgements

BadgeStyler is maintained independently by Xavi. Its code is licensed under **GPL-3.0-or-later**.

The Equicord integration uses Equicord-provided APIs and builds on parts of the existing Equicord implementation. See [`THIRD_PARTY_NOTICES`](THIRD_PARTY_NOTICES) for upstream acknowledgements.

BadgeStyler is not affiliated with or endorsed by Equicord or Vencord.

The badge artwork originates from Discord. BadgeStyler does not claim ownership of this artwork, and the code licence does not establish a licence for the artwork or permission to redistribute it.

## Installation

BadgeStyler is an Equicord user plugin and requires an Equicord build from source.

1. Download and extract the BadgeStyler release.
2. Copy the `badgeStyler` folder into your Equicord `src/userplugins/` directory.
3. Rebuild Equicord using the instructions in the [official Equicord custom plugin guide](https://docs.equicord.org/installing/custom-plugin/).
4. Restart Discord and enable BadgeStyler in Equicord's plugin settings.

**Compatibility:** BadgeStyler 1.0.0 has been tested against Equicord snapshot `d4c6a3be8` (2026-12-05). Compatibility with other versions has not yet been established.

Equicord user plugins are community-developed and are not covered by Equicord's standard support.
