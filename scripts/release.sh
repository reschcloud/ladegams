#!/bin/sh
# SPDX-FileCopyrightText: 2026 Michael Resch
# SPDX-License-Identifier: EUPL-1.2
#
# Create a release:  ./scripts/release.sh X.Y.Z
#
# Checks that the tree is clean and on main, that docs/release-notes/vX.Y.Z.md exists with
# an "## Upgrade notes" section, sets the version in the app, commits "Release vX.Y.Z",
# creates the tag and pushes after confirmation. The tag starts
# .github/workflows/release.yml.
set -eu

die() { printf 'error: %s\n' "$*" >&2; exit 1; }

# ---------------------------------------------------------------- app-specific
# The version lives in app/version.js (shown on the info page and used by the update
# check), in app/sw.js (name of the offline cache, so installed PWAs fetch new files) and in
# the script and stylesheet addresses of the pages (app.js?v=X.Y.Z, ADR 0011).
set_version() {  # $1: X.Y.Z
  sed -i "s/^const APP_VERSION = \".*\";/const APP_VERSION = \"$1\";/" app/version.js
  sed -i "s/^const CACHE_VERSION = \".*\";/const CACHE_VERSION = \"$1\";/" app/sw.js

  for page in $PAGES; do
    sed -i -E "s/(\.(js|css)\?v=)[0-9]+\.[0-9]+\.[0-9]+\"/\1$1\"/g" "$page"
    grep -q "?v=$1\"" "$page" || die "$page not updated"
  done

  grep -q "^const APP_VERSION = \"$1\";" app/version.js || die "app/version.js not updated"
  grep -q "^const CACHE_VERSION = \"$1\";" app/sw.js || die "app/sw.js not updated"
}
PAGES="app/index.html app/info.html app/editor.html"
VERSION_FILES="app/version.js app/sw.js $PAGES"
ANNOTATED_TAG=yes
# ---------------------------------------------------------------- end

# The same checks as in CI, before anything becomes public. NODE and PHP can name another
# binary; without PHP the CI run of the last pushed commit has to cover the endpoint.
run_checks() {
  "${NODE:-node}" scripts/check.js || return 1
  if command -v "${PHP:-php}" >/dev/null 2>&1; then
    "${PHP:-php}" scripts/check-php.php || return 1
  else
    echo "note: no PHP CLI here - make sure CI is green for the current main before you confirm"
  fi
}

[ $# -eq 1 ] || die "usage: $0 X.Y.Z"
version="${1#v}"
printf '%s' "$version" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' || die "not a version: $1"
tag="v$version"
notes="docs/release-notes/$tag.md"

cd "$(git rev-parse --show-toplevel)"
[ "$(git rev-parse --abbrev-ref HEAD)" = main ] || die "not on main"
[ -z "$(git status --porcelain --untracked-files=no -- . ":!$notes")" ] || die "working tree has uncommitted changes"
git fetch --quiet --tags origin
git rev-parse -q --verify "refs/tags/$tag" >/dev/null && die "tag $tag exists already"
[ "$(git rev-list --count HEAD..origin/main)" -eq 0 ] || die "main is behind origin/main – pull first"

[ -f "$notes" ] || die "$notes is missing (sections: see AGENTS.md, Release)"
grep -Eq '^## (Upgrade notes|Beim Update beachten)' "$notes" || die "$notes has no '## Upgrade notes' section"
grep -q '{{' "$notes" && die "$notes still contains placeholders"

command -v "${NODE:-node}" >/dev/null 2>&1 || die "Node.js is missing (or set NODE=/path/to/node)"
run_checks || die "checks failed"

last=$(git tag --list 'v[0-9]*.[0-9]*.[0-9]*' --sort=-v:refname | head -n 1)
printf 'Release %s (previous: %s)\n\n' "$tag" "${last:-none}"
sed -n '/^## \(Upgrade notes\|Beim Update beachten\)/,$p' "$notes" | sed '/^<!--/,/-->/d'
printf '\nCommit, tag and push %s? [y/N] ' "$tag"
read -r answer </dev/tty
case "$answer" in [yY]*) ;; *) echo "aborted"; exit 1 ;; esac

set_version "$version"
if ! "${NODE:-node}" scripts/check.js; then
  # shellcheck disable=SC2086  # VERSION_FILES is a list
  git checkout -- $VERSION_FILES
  die "checks failed after setting the version"
fi
# shellcheck disable=SC2086  # VERSION_FILES is a list
git add $VERSION_FILES "$notes"
if git diff --cached --quiet; then
  # Version und Release-Notes stecken schon im letzten Commit.
  echo "Version and release notes are already committed."
else
  git commit -m "Release $tag"
fi
if [ "$ANNOTATED_TAG" = yes ]; then git tag -a "$tag" -m "Release $tag"; else git tag "$tag"; fi
git push origin main "$tag"
printf '\nPushed %s. The release workflow builds and publishes it:\n' "$tag"
printf '  https://github.com/reschcloud/ladegams/actions\n'
