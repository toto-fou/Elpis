# SPDX-License-Identifier: MIT
# deploy/node/runtime.sh — shipped Node.js runtime: the official archive without npm, npx or corepack, and its fingerprint; sourced by installer.sh, make_release.sh and elpis.

# Name of the shipped runtime archive, in the offline package (node/).
runtime_archive() { local va="NODE_ASSET_$1"; [ -n "${!va:-}" ] && echo "${!va%.tar.gz}-sans-npm.tar.gz"; }

# LICENSE of the archive (standard input) without the npm and corepack sections; HdrHistogram under its BSD-2-Clause option.
runtime_license() {
    awk '
        /^- .*, located at .*, is licensed as follows:$/ {
            skip = ($0 ~ /, located at deps\/(npm|corepack), /)
            histo = ($0 ~ /, located at deps\/histogram, /)
            cut = 0
            if (histo) { print "- HdrHistogram, located at deps/histogram, is used under its BSD 2-Clause License option:"; next }
        }
        skip { next }
        histo && cut == 0 && /^  """$/ { print; cut = 1; next }
        histo && cut == 1 { if ($0 ~ /Beginning of "BSD 2-Clause License" text/) cut = 2; next }
        histo && cut == 2 && /^[[:space:]]*$/ { cut = 3; next }
        { print }
    '
}

# Removes npm, npx and corepack from an extracted official archive; its LICENSE keeps only what remains.
runtime_strip() {
    rm -rf "$1/lib/node_modules/npm" "$1/lib/node_modules/corepack" "$1/bin/npm" "$1/bin/npx" "$1/bin/corepack"
    rmdir "$1/lib/node_modules" "$1/lib" 2>/dev/null || true  # non-empty folder is kept on purpose
    runtime_license < "$1/LICENSE" > "$1/LICENSE.stripped" && mv "$1/LICENSE.stripped" "$1/LICENSE" && chmod 644 "$1/LICENSE"
}

# Fingerprint of a runtime: SHA-256 of the sorted list of its contents, its executables and its links.
runtime_fingerprint() {
    [ -d "$1" ] || return 1
    ( cd "$1" && {
        find . -type f -print0 | LC_ALL=C sort -z | xargs -0r sha256sum
        find . -type f -perm -u+x | LC_ALL=C sort | sed 's/^/x /'
        find . -type l -printf 'l %p -> %l\n' | LC_ALL=C sort
    } ) | sha256sum | cut -d' ' -f1
}
