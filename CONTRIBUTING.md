# Contributing

## Setup

Node.js 22.12+ (see `.nvmrc`) and Yarn 4 through Corepack:

```bash
corepack enable
yarn install
```

## Workflow

1. Branch from `develop` and open the pull request against `develop`. `main` only receives releases.
2. Write commits as [Conventional Commits](https://www.conventionalcommits.org) (`fix: …`, `feat: …`, `feat!: …` for breaking changes). A hook and CI check them, and the changelog and version number are generated from them. Do not edit the version yourself.
3. Before pushing: `yarn check && yarn typecheck && yarn test`. `yarn prepublishOnly` runs everything a release needs.

## Tests

| Script | What it covers |
|---|---|
| `yarn test` | Unit, behaviour, property-based and real-server (`ws`) tests |
| `yarn test:coverage` | The same, failing below the coverage thresholds |
| `yarn test:browser` | The built package in Chromium, Firefox and WebKit (once: `yarn playwright install chromium firefox webkit`) |
| `yarn test:runtime node` (or `bun`, `deno`) | The built package in other runtimes |
| `yarn test:scripts` | The scripts behind the mutation job in CI; run it after changing `scripts/mutation-*.mjs` |
| `yarn test:mutation` | Mutation testing, about a minute; with `--incremental`, repeated runs test only what changed. CI skips it for PRs that change neither the source, its tests nor this setup; other PRs reuse the results of unchanged code, and the push after the merge tests everything. It fails below the threshold in `stryker.config.mjs` and lists what no test noticed on the changed lines in the PR comment |

The browser and runtime tests need `yarn build` first. A failing chaos test prints its seed; repeat it with `CHAOS_SEED=<seed> yarn test`.

## Changing the public API

`docs/api/js-websocket-reconnect-client.api.md` lists the whole public API, and CI fails when it is out of date. Run `yarn api:update` and commit the result, so the change is visible in review.

Imports inside `src` use the `.ts` extension, and exported functions need explicit types: the source is published to JSR as it is (`yarn check:jsr`).
