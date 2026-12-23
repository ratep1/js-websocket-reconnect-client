#!/usr/bin/env bash
# Set the package version locally (no git tag, no commit), for a manual release.
# The Release workflow bumps the version itself: do not pre-bump before running it.
# Usage: ./scripts/bump-version.sh <version|patch|minor|major>
set -euo pipefail

VERSION=${1:-}
if [ -z "$VERSION" ]; then
	echo "Usage: $0 <version|patch|minor|major>"
	echo "Example: $0 0.1.0"
	exit 1
fi

npm version "$VERSION" --no-git-tag-version --no-commit-hooks >/dev/null
NEW_VERSION=$(node -p "require('./package.json').version")
echo "✅ Version set to $NEW_VERSION"
echo ""
echo "Next steps (manual release, see docs/PUBLISHING.md):"
echo "1. Update CHANGELOG.md for $NEW_VERSION"
echo "2. Publish: yarn release:manual   (or: yarn publish:dry first)"
echo "3. Commit the bump: git switch -c release/v$NEW_VERSION && git commit -am 'chore(release): v$NEW_VERSION'"
echo "4. Tag that commit: git tag -a v$NEW_VERSION -m 'Release v$NEW_VERSION' && git push origin release/v$NEW_VERSION v$NEW_VERSION"
echo "5. Open a PR from release/v$NEW_VERSION and merge it (merge commit or rebase, so the tagged commit lands on main)"
echo ""
echo "Using the Release workflow instead? Undo this (git checkout package.json) and run it with"
echo "version_type=custom, custom_version=$NEW_VERSION; it bumps, publishes and opens the PR itself."
