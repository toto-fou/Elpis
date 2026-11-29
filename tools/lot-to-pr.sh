#!/bin/bash
# SPDX-License-Identifier: MIT
# tools/lot-to-pr.sh — temporary: lot/<id> from main with the lot's diff minus tests, staged; never commits or pushes. Usage: lot-to-pr.sh <lot-branch> <base> (MAIN_BRANCH overrides "main").
set -euo pipefail
[ "$#" -eq 2 ] || { echo "usage: $0 <lot-branch> <base>" >&2; exit 2; }
lot="$1"; base="$2"; main="${MAIN_BRANCH:-main}"
id="${lot#*/}"
for ref in "$lot" "$base" "$main"; do
  git rev-parse --verify --quiet "$ref^{commit}" >/dev/null || { echo "unknown ref: $ref" >&2; exit 1; }
done
[ -z "$(git status --porcelain --untracked-files=no)" ] || { echo "working tree is not clean" >&2; exit 1; }
if git rev-parse --verify --quiet "refs/heads/lot/$id" >/dev/null; then echo "branch lot/$id already exists" >&2; exit 1; fi
original="$(git branch --show-current)"
[ -n "$original" ] || original="$(git rev-parse HEAD)"
patch="$(mktemp)"
trap 'rm -f "$patch"' EXIT
# Tests, the test-only vitest/pytest files and the blame-ignore list (its commits exist only here) are absent from main; packages/*/src/test.ts exists there and stays.
git diff --binary -M "$base" "$lot" -- . ':!**/test/**' ':!tests/**' ':!**/vecteurs/**' ':!vitest*.mts' ':!**/vitest*.mts' ':!pytest.ini' ':!tools/codemod/**' ':!tools/lot-to-pr.sh' ':!.git-blame-ignore-revs' >"$patch"
[ -s "$patch" ] || { echo "the lot has no change outside tests" >&2; exit 1; }
# Dry run on a scratch index holding main's tree: nothing changes in the repository when it fails.
scratch="$(mktemp -u)"
trap 'rm -f "$patch" "$scratch"' EXIT
if ! GIT_INDEX_FILE="$scratch" bash -c 'git read-tree "$0" && git apply --cached --3way "$1"' "$main" "$patch"; then
  echo "the patch does not apply cleanly on $main; nothing was changed" >&2
  exit 1
fi
git switch -q -c "lot/$id" "$main"
if ! git apply --index -3 "$patch"; then
  git reset -q --hard
  git switch -q "$original"
  git branch -q -D "lot/$id"
  echo "the patch failed on $main; back on $original, lot/$id removed" >&2
  exit 1
fi
# main has no tests: its suppression file keeps only the entries of files it holds.
if git diff --cached --quiet -- eslint-suppressions.json; then :; else
  node -e 'const fs=require("fs");const d=JSON.parse(fs.readFileSync("eslint-suppressions.json","utf8"));fs.writeFileSync("eslint-suppressions.json",JSON.stringify(Object.fromEntries(Object.entries(d).filter(([f])=>fs.existsSync(f))),null,2)+"\n")'
  git add eslint-suppressions.json
fi
echo "lot/$id ready on $main: $(git diff --cached --numstat | wc -l) file(s) staged, nothing committed, nothing pushed"
