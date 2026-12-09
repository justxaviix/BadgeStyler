# Contributing to BadgeStyler

Thanks for your interest in improving BadgeStyler. The project is maintained independently and currently targets Equicord.

## Getting started

Use Node.js 22.18.0 or newer. From the project root, install the development dependencies and run the checks:

```sh
npm ci
npm test
npm run typecheck
```

`npm test` runs the internal badge registry tests. `npm run typecheck` checks the standalone TypeScript project.

## Project structure

- `src/badgeStyler/index.ts` contains the plugin implementation.
- `src/badgeStyler/badgeRegistry.ts` contains badge categories, tier definitions and badge-tier resolution.
- `src/badgeStyler/artworkFiles.ts` maps badge tiers to their artwork files.
- `src/badgeStyler/assets/` contains the badge artwork.
- `tests/` contains the internal tests.

Keep badge registry logic independent of Equicord wherever practical. Equicord-specific behavior belongs in the plugin implementation.

## Making changes

Keep changes focused on the problem or improvement being addressed. Avoid unrelated edits and unnecessary complexity.

When proposing a change, explain what it does and which part of the project it affects. For changes to plugin behavior, describe the expected behavior and include runtime testing evidence where practical.

## Tests and reports

Run the relevant tests and type-check before submitting changes.

The standalone tests and type-check do not verify runtime integration with Discord or Equicord. Changes affecting plugin integration should also be tested in Equicord where practical.

When reporting a bug, include steps to reproduce it, what you expected to happen and what actually happened. For feature suggestions, explain the intended use case.

The public repository is [BadgeStyler on GitHub](https://github.com/justxaviix/BadgeStyler). GitHub Issues and Pull Requests are available for discussion and proposed changes.

## Licensing and attribution

BadgeStyler code is licensed under GPL-3.0-or-later. Please preserve existing copyright notices and third-party attributions.

Before including new third-party material, establish its origin and licensing and record any required notices. See [`LICENSE`](LICENSE) and [`THIRD_PARTY_NOTICES`](THIRD_PARTY_NOTICES).