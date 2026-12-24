## What and why

<!-- What changes, and the reason. Link issues with "Fixes #123". -->

## Breaking changes

<!-- "None", or what users have to change, with before/after code. The commit needs `!` or `BREAKING CHANGE:`. -->

## Checklist

- [ ] Targets `develop`, commits follow [Conventional Commits](https://www.conventionalcommits.org)
- [ ] `yarn check && yarn typecheck && yarn test` pass
- [ ] Tests cover the change
- [ ] README updated if behaviour or options changed; `yarn api:update` run if the public API changed
