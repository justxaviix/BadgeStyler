# Contributing to BadgeStyler

Thanks for your interest in improving BadgeStyler. Xavi maintains the project, which currently targets Equicord.

## Getting started

Use Node.js 22.18.0 or newer. From the project root, install the development dependencies and run the checks:

```sh
npm ci
npm test
npm run typecheck
```

`npm test` runs the core and resource tests. `npm run typecheck` checks the standalone TypeScript project.

## Project structure

- `src/core/` contains the host-independent badge registry and preference resolver.
- `src/resources/` maps badge tiers to artwork filenames.
- `src/adapters/equicord/` contains Equicord-specific settings, asset handling and plugin integration.
- `tests/` contains the core and resource tests.

Please keep the core and resource mapping independent of Equicord. Host-specific behavior belongs in the relevant adapter, so the shared logic can be reused by other integrations later.

## Making changes

Explain what a proposed change is for and which behavior or project area it affects. Keep changes focused on that purpose, and avoid unrelated edits. For adapter changes, describe the host behavior involved and include runtime evidence where practical.

## Tests and reports

Run the relevant tests and the type-check before sharing a change. Automated core and resource tests do not verify Discord or Equicord runtime integration.

When proposing a change, include a short explanation of the problem or improvement and the checks you ran. For bug reports, include steps to reproduce and what you expected versus what happened. For feature ideas, describe the use case.

The public repository is [BadgeStyler on GitHub](https://github.com/justxaviix/BadgeStyler), with GitHub Issues and Pull Requests enabled. There is not yet a formal contribution workflow, and no branch or review conventions are set here.

## Licensing and attribution

BadgeStyler code is licensed under GPL-3.0-or-later. Please preserve existing copyright notices and third-party attributions. Before including new third-party material, establish its origin and licensing and record any required notices. See [`LICENSE`](LICENSE) and [`THIRD_PARTY_NOTICES`](THIRD_PARTY_NOTICES).
