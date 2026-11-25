#!/bin/bash
# SPDX-License-Identifier: MIT
# tools/lot-to-pr.sh — temporary: lot/<id> from main with the lot's diff minus tests, staged; never commits or pushes. Usage: lot-to-pr.sh <lot-branch> <base> (MAIN_BRANCH overrides "main").
set -euo pipefail
[ "$#" -eq 2 ] || { echo "usage: $0 <lot-branch> <base>" >&2; exit 2; }
lot="$1"; base="$2"; main="${MAIN_BRANCH:-main}"
id="${lot#*/}"
git rev-parse --verify --quiet "$lot^{commit}" >/dev/null || { echo "unknown lot branch: $lot" >&2; exit 1; }
git rev-parse --verify --quiet "$base^{commit}" >/dev/null || { echo "unknown base: $base" >&2; exit 1; }
git rev-parse --verify --quiet "$main^{commit}" >/dev/null || { echo "unknown main branch: $main" >&2; exit 1; }
[ -z "$(git status --porcelain --untracked-files=no)" ] || { echo "working tree is not clean" >&2; exit 1; }
if git rev-parse --verify --quiet "refs/heads/lot/$id" >/dev/null; then echo "branch lot/$id already exists" >&2; exit 1; fi
git switch -c "lot/$id" "$main"
patch="$(mktemp)"
trap 'rm -f "$patch"' EXIT
git diff -M "$base" "$lot" -- . ':!**/test/**' ':!tests/**' ':!**/vecteurs/**' >"$patch"
if [ ! -s "$patch" ]; then echo "the lot has no change outside tests" >&2; exit 1; fi
if ! git apply --index -3 "$patch"; then
  echo "the patch does not apply cleanly on $main: resolve the conflicts, then commit" >&2
  exit 1
fi
echo "lot/$id ready on $main: $(git diff --cached --numstat | wc -l) file(s) staged, nothing committed, nothing pushed"
