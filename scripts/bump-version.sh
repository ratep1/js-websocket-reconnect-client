#!/usr/bin/env bash
# Set the package version (no git tag, no commit).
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
echo "Next steps:"
echo "1. Update CHANGELOG.md for $NEW_VERSION"
echo "2. Open a PR: git switch -c release/v$NEW_VERSION && git commit -am 'chore(release): v$NEW_VERSION'"
echo "3. After merge, run the 'Release' workflow on GitHub (Actions → Release) with version_type=custom, custom_version=$NEW_VERSION"
