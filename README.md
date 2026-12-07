<table align="center">
  <tr>
    <td></td>
    <td align="center"><img src="assets/account-age-ten_years-mini.png" width="48" alt="Account Age badge"></td>
    <td></td>
  </tr>
  <tr>
    <td align="center"><img src="assets/eternal-mini.png" width="48" alt="Game Time badge"></td>
    <td align="center"><h1>BadgeStyler</h1></td>
    <td align="center"><img src="assets/game-variety-universalist-mini.png" width="48" alt="Game Variety badge"></td>
  </tr>
  <tr>
    <td></td>
    <td align="center"><img src="assets/streaming-phenomenon-mini.png" width="48" alt="Streaming badge"></td>
    <td></td>
  </tr>
</table>

<p align="center">Choose how achievement badges look on your own Discord profile.</p>

<p align="center"><strong>Equicord</strong> · 4 categories · 40 tiers · GPL-3.0-or-later for code · In development</p>

## What BadgeStyler changes

**Join our Discord for support:** https://discord.gg/nAEFne5KBK

Choose the displayed tier name and artwork for four Discord achievement badges. BadgeStyler changes how they look; it does not change achievement statistics, progress, ownership or unlock status.

Each category has ten tier appearances:

| Category | Available appearances |
| --- | --- |
| Game Time | Casual, Recreational, Dedicated, Committed, Serious, Devoted, Seasoned, Ironclad, Unshakeable, Eternal |
| Account Age | Seed, Sprout, Sapling, Bud, Blossom, Redwood, Sequoia, Bristlecone, Stromatolite, Primordial |
| Game Variety | Sampler, Dabbler, Enthusiast, Ranger, Explorer, Adventurer, Voyager, Maverick, Polymath, Universalist |
| Streaming | Newcomer, Fledgling, Breakout, Standout, Trendsetter, Headliner, Star, Sensation, Visionary, Phenomenon |

## Profile scope and settings

Your selections affect only your own profile. On other profiles, badges keep Discord's native appearance. A badge also keeps its native appearance if there is no valid custom selection. Every category starts at **Original**, and Equicord stores your selections per user in its plugin settings.

## Requirements and compatibility

BadgeStyler currently supports Equicord. Compatibility with specific Equicord versions has not yet been established. Vencord support is not available yet.

## Privacy and diagnostics

You don't need a BadgeStyler account or a separate login. BadgeStyler has no backend, and your preferences are stored through Equicord's plugin settings.

The Equicord adapter logs badge-rendering diagnostics to the console. Each entry includes the badge category, profile owner ID, current-user ID, whether those IDs match, selected tier, whether custom artwork resolved, and whether the native or custom image source was selected. It logs again when those details change for a rendering path and profile key.

## Development

To work on BadgeStyler, use Node.js 22.18.0 or newer. From the project root, run:

```sh
npm ci
npm test
npm run typecheck
```

`npm test` runs the core and resource tests. `npm run typecheck` checks the standalone TypeScript project.

## Project status

We are preparing the first release for Equicord; BadgeStyler has not been publicly released. A Vencord adapter is planned for v1.1, but it is not implemented or supported yet. Shared-profile functionality remains future work.

## Licence and acknowledgements

Xavi created and maintains BadgeStyler. The code is licensed under **GPL-3.0-or-later**. The Equicord adapter builds on parts of the existing Equicord implementation and uses Equicord-provided APIs. See [`THIRD_PARTY_NOTICES`](THIRD_PARTY_NOTICES) for upstream acknowledgements. BadgeStyler is not affiliated with or endorsed by Equicord or Vencord.

The badge artwork in BadgeStyler originates from Discord, and BadgeStyler does not claim ownership of it. The code licence does not establish a licence for the artwork or permission to redistribute it.

## Installation

Installation instructions will be included with the first official release.
