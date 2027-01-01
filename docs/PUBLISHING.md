# Publishing guide

Releases are automated with [release-please](https://github.com/googleapis/release-please). Nobody edits the version by hand: it comes from the commit messages since the last release (`fix:` → patch, `feat:` → minor, breaking → major, or minor before 1.0).

## Releasing

1. Merge `develop` into `main` with a **merge commit** (not squash, so the individual commits stay visible to release-please).
   Leave the **description of the merge commit empty**, here and when a PR is merged into `develop`: `gh pr merge <number> --merge --body ""`, or clear the lower text field on GitHub. GitHub puts the title of the PR there, and release-please would list a `feat:` or `fix:` title as one more change. No repository setting turns this off.
2. The **Release** workflow opens or updates a PR called `chore(main): release X.Y.Z` with the new version in `package.json` and `jsr.json`, and a new `CHANGELOG.md` section. Edit the changelog text in that PR if needed, right before merging: later pushes to `main` regenerate it.
3. Merge that PR. The workflow tags `vX.Y.Z`, creates the GitHub release, runs `yarn prepublishOnly` on the tag and publishes the tarball to npm with provenance, then to JSR and GitHub Pages if they are enabled.
4. Merge `main` back into `develop` (merge commit), so `develop` has the new version and changelog.

The dist-tag follows the version: `1.2.3` → `latest`, `1.2.3-beta.1` → `beta`. To force a version, add `Release-As: 0.2.0-beta.1` to the body of a commit that reaches `main`.

**If publishing fails** after the tag was created: fix the cause, then run **Actions → Release → Run workflow**, choose the tag `vX.Y.Z` under "Use workflow from", and turn `dry_run` off. Targets that already have the version are skipped. The run uses the workflow file from that tag, so if the workflow itself is broken, release a new version instead. With `dry_run` on (the default) it only builds, checks and lists the package, from any branch.

**0.1.0:** the generated section goes above the handwritten "0.1.0 in detail" section, which stays as the migration guide.

## One-time setup

| What | Where | Then |
|---|---|---|
| npm trusted publisher | npmjs.com → package → Settings → Trusted publisher: GitHub Actions, `ratep1/js-websocket-reconnect-client`, workflow `release.yml`, no environment, "Allow `npm publish`" on | Nothing: no npm token is needed. In use since 0.1.0 |
| CI on release PRs (optional) | Secret `RELEASE_PLEASE_TOKEN`: fine-grained PAT for this repository with contents, issues and pull requests write. PRs opened with the default token do not trigger CI | |
| JSR | jsr.io: create the scope `@ratep1` and the package `js-websocket-reconnect-client`, link this repository | Repository variable `JSR_PUBLISH=true` |
| API docs on GitHub Pages | Settings → Pages → Source: GitHub Actions. To allow manual runs on a tag, also add the tag rule `v*` in Settings → Environments → `github-pages` | Repository variable `DOCS_PAGES=true` |
| Preview package for every PR | Install the [pkg.pr.new](https://github.com/apps/pkg-pr-new) GitHub App | Repository variable `PKG_PR_NEW=true` |
| Private vulnerability reports | Settings → Advanced Security → Private vulnerability reporting | |

`CODECOV_TOKEN` is optional; without it the coverage upload is skipped.

## Publishing by hand

Only if GitHub Actions is unavailable. Check out the release tag, then:

```bash
yarn publish:dry      # all checks, then npm publish --dry-run
yarn release          # latest (publish:beta and publish:next use those dist-tags)
```

`prepublishOnly` runs `clean → check → typecheck → test → build → check:package → size`. The publish scripts run it once and then call `npm publish --ignore-scripts`, so it does not run twice.

## Troubleshooting

- **`E404` or `ENEEDAUTH` from `npm publish` in the Release workflow:** npm did not accept the trusted publisher. npm does not check its fields when you save them: compare each one with the table above, letter by letter. Then use **Re-run failed jobs** on the failed run.
- **Version already exists:** npm never allows publishing a version again. Release a new one.
- **Wrong release:** prefer `npm deprecate js-websocket-reconnect-client@<version> "<reason>"`. `npm unpublish` only works within 72 hours.
