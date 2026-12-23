# Publishing Guide

## 🚀 Recommended: the Release workflow

`main` is protected, so releases never push to it directly.

1. Update `CHANGELOG.md` (move the `Unreleased` entries under the new version) and merge it to `main`. Do **not** bump `package.json` yourself: the workflow does that.
2. On GitHub, go to **Actions → Release → Run workflow** and choose:
   - `version_type`: `patch` / `minor` / `major`, or `custom` with `custom_version` (e.g. `0.1.0`, `0.1.0-beta.1`)
   - `tag`: npm dist-tag (`latest`, `beta`, `next`, `alpha`)
   - `dry_run`: build and `npm publish --dry-run` only
3. The workflow then:
   - validates the version and checks that it isn't already published or tagged;
   - runs `yarn prepublishOnly` (Biome, typecheck, tests, build, package checks, bundle size);
   - publishes to npm with provenance;
   - **only then** creates the `vX.Y.Z` tag and the GitHub release;
   - opens a `release/vX.Y.Z` PR with the `package.json` bump. **Merge it** so `main` stays in sync with npm.

> PRs opened with `GITHUB_TOKEN` do not trigger CI. To run CI on the bump PR, use a PAT secret in the last step of `release.yml`.

### Required secrets
- `NPM_TOKEN`: npm automation token with publish rights
- `CODECOV_TOKEN`: optional; coverage upload is skipped quietly without it

## 🛠️ Manual publishing

```bash
yarn version:set 0.1.0        # or: patch | minor | major (no git tag, no commit)
yarn publish:dry              # all checks, then npm publish --dry-run
yarn release:manual           # interactive: checks, dry run, then publish (asks for confirmation)
# or non-interactive:
yarn release                  # latest
yarn publish:beta             # beta dist-tag
yarn publish:next             # next dist-tag
```

After a manual publish, commit the version bump on a release branch, tag **that** commit and push both (`git switch -c release/v0.1.0 && git commit -am "chore(release): v0.1.0" && git tag -a v0.1.0 -m "Release v0.1.0" && git push origin release/v0.1.0 v0.1.0`), then merge the branch to `main` via a PR without squashing, so the tagged commit ends up on `main`.

`prepublishOnly` runs `clean → check → typecheck → test → build → check:package → size`. The publish scripts run it once explicitly, then call `npm publish --ignore-scripts` so it doesn't run twice.

## ✅ Post-publish checks

```bash
npm view js-websocket-reconnect-client version dist-tags
npm install js-websocket-reconnect-client@latest
```

## 🐛 Troubleshooting

- **Version already exists:** pick a new version; npm never allows re-publishing a version.
- **Auth errors:** `npm login` locally, or check the `NPM_TOKEN` secret.
- **Emergency:** prefer `npm deprecate js-websocket-reconnect-client@<version> "<reason>"`. `npm unpublish` only works within 72 hours.
