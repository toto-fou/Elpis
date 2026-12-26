#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# ─────────────────────────────────────────────────────────────────────
#  load_image.sh — Loads a sandbox image from its .tar.gz archive
#                  and purges the earlier elpis/sandbox versions.
#
#  Why: the .tar.gz archives are no longer committed (see .gitignore).
#  On the server, this script loads the new image into the Docker daemon
#  and cleans up the old versions so they do not fill the disk.
#
#  Usage
#  -----
#    ./load_image.sh                       Loads the MOST RECENT .tar.gz
#                                          of the current folder (auto-detected).
#    ./load_image.sh elpis-sandbox-1.8.1.tar.gz   Loads that exact archive.
#    ./load_image.sh /path/to/archive.tar.gz
#
#  Safety: an old version still referenced by a container (even stopped)
#  is NOT removed: recreate the containers first, then rerun.
# ─────────────────────────────────────────────────────────────────────
set -euo pipefail
cd "$(dirname "$0")"

# ─── 1. Resolve the archive ──────────────────────────────────────────
TAR="${1:-}"
if [[ -z "$TAR" ]]; then
    TAR=$(ls -1t elpis-sandbox-*.tar.gz 2>/dev/null | head -1 || true)  # no archive: reported on the next line
    [[ -n "$TAR" ]] || { echo "✗ No elpis-sandbox-*.tar.gz archive in $(pwd)" >&2; exit 1; }
    echo "ℹ Archive auto-detected: $TAR"
fi
[[ -f "$TAR" ]] || { echo "✗ Archive not found: $TAR" >&2; exit 1; }
command -v docker >/dev/null 2>&1 || { echo "✗ docker is not in PATH" >&2; exit 1; }

# ─── 2. Load the image (docker load checks the archive itself, then every layer) ───
echo "═══ docker load -i $TAR ($(du -h "$TAR" | cut -f1)) ═══"
LOAD_OUT=$(docker load -i "$TAR") || { echo "✗ Archive refused by docker load (corrupted or incomplete?): $TAR" >&2; exit 1; }
echo "$LOAD_OUT"
# docker load prints "Loaded image: elpis/sandbox:X.Y.Z"
NEW_TAG=$(printf '%s\n' "$LOAD_OUT" | sed -n 's/^Loaded image: //p' | head -1)
[[ -n "$NEW_TAG" ]] || { echo "✗ Cannot determine the loaded tag." >&2; exit 1; }
echo "✓ Active image: $NEW_TAG"

# ─── 3. Purge the earlier versions (same repo, different tag) ────────
REPO="${NEW_TAG%:*}"           # elpis/sandbox
echo "═══ Purging the earlier versions of $REPO ═══"
PURGED=0; KEPT=0
while read -r OLD; do
    [[ -z "$OLD" || "$OLD" == "$NEW_TAG" || "$OLD" == *":<none>" ]] && continue
    # Do NOT break an image used by a container (even stopped).
    if [[ -n "$(docker ps -a --filter "ancestor=$OLD" --format '{{.Names}}')" ]]; then
        echo "  ⚠ $OLD is referenced by a container → kept (recreate the containers, then rerun)"
        KEPT=$((KEPT+1)); continue
    fi
    if docker rmi "$OLD" >/dev/null 2>&1; then
        echo "  ✓ removed: $OLD"; PURGED=$((PURGED+1))
    else
        echo "  ⚠ could not remove $OLD (in use?) → kept"; KEPT=$((KEPT+1))
    fi
done < <(docker images "$REPO" --format '{{.Repository}}:{{.Tag}}')

echo "═══ Done: $NEW_TAG loaded · $PURGED removed · $KEPT kept ═══"
docker images "$REPO"
