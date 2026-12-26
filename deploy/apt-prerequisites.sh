# SPDX-License-Identifier: MIT
# deploy/apt-prerequisites.sh — reads deploy/apt-prerequisites.txt, finds the missing packages in it (dpkg-query) and those the repositories offer (apt-cache); installs the missing ones with apt-get; sourced by install.sh, elpis and make_release.sh.

PREREQUIS_APT="${PREREQUIS_APT:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/apt-prerequisites.txt}"

# Groups of the file, in order.
prerequisite_groups() { awk '/^# /{ print $2 }' "$PREREQUIS_APT"; }

# Systems whose package names the file knows (Debian 12 and 13, Ubuntu 24.04); elsewhere, only the base is portable.
prerequisite_os_known() {
    # unreadable os-release: ID empty, so the system counts as unknown
    ( . "${PREREQUIS_OS_RELEASE:-/etc/os-release}" 2>/dev/null
      case "${ID:-}:${VERSION_ID:-}" in debian:12|debian:13|ubuntu:24.04) exit 0 ;; *) exit 1 ;; esac )
}

# Given groups whose names hold on this system: all on a known system, the base alone elsewhere.
apt_groups() {
    local g
    for g in "$@"; do { [ "$g" = base ] || prerequisite_os_known; } && echo "$g"; done
}

# Role of a group: the text of its header after "—".
prerequisite_role() { awk -v g="$1" '/^# / && $2 == g { sub(/^# [^ ]+ — /, ""); print; exit }' "$PREREQUIS_APT"; }

# Package lines of the given groups ("a | b" for alternatives), in file order, without duplicates.
prerequisite_lines() {
    awk -v groups=" $* " '
        /^##/ || /^[[:space:]]*$/ { next }
        /^# / { g = $2; next }
        index(groups, " " g " ") { gsub(/^[[:space:]]+|[[:space:]]+$/, ""); gsub(/[[:space:]]*[|][[:space:]]*/, " | "); if (!seen[$0]++) print }
    ' "$PREREQUIS_APT"
}

# Lines of the given groups with no alternative installed.
prerequisite_missing() {
    local lines=() names=() parts=() l a ok installed
    mapfile -t lines < <(prerequisite_lines "$@")
    [ "${#lines[@]}" -gt 0 ] || return 0
    for l in "${lines[@]}"; do read -ra parts <<< "${l//|/ }"; names+=("${parts[@]}"); done
    # unknown package: dpkg-query errors, the installed list just stays shorter
    installed=" $(dpkg-query -W -f='${Package}\t${db:Status-Status}\n' "${names[@]}" 2>/dev/null \
        | awk -F'\t' '$2 == "installed" { printf "%s ", $1 }')"
    for l in "${lines[@]}"; do
        ok=0
        read -ra parts <<< "${l//|/ }"
        for a in "${parts[@]}"; do case "$installed" in *" $a "*) ok=1; break ;; esac; done
        [ "$ok" -eq 1 ] || printf '%s\n' "$l"
    done
}

# "a | b" → "a (or b)", for messages.
prerequisite_label() { local l="${1// | / or }"; [ "$l" = "$1" ] && echo "$1" || echo "${1%% *} (or ${l#* or })"; }

# Package to install for each given line: the first alternative the apt repositories offer, "!line" if none.
prerequisite_choice() {
    local names=() parts=() l a chosen available
    for l in "$@"; do read -ra parts <<< "${l//|/ }"; names+=("${parts[@]}"); done
    [ "${#names[@]}" -gt 0 ] || return 0
    # unknown package: no candidate, the alternative is tried
    available=" $(LC_ALL=C apt-cache policy "${names[@]}" 2>/dev/null \
        | awk '/^[^ ].*:$/ { p = substr($0, 1, length($0) - 1) } /^  Candidate:/ && $2 != "(none)" { printf "%s ", p }')"
    for l in "$@"; do
        chosen="!$l"
        read -ra parts <<< "${l//|/ }"
        for a in "${parts[@]}"; do case "$available" in *" $a "*) chosen="$a"; break ;; esac; done
        printf '%s\n' "$chosen"
    done
}

# apt command that installs the given lines: the alternative the repositories offer, otherwise the first (no sudo as root).
prerequisite_command() {
    local c cmd="sudo apt install --no-install-recommends" seen=" "
    [ "$(id -u)" -ne 0 ] || cmd="${cmd#sudo }"
    while IFS= read -r c; do
        case "$c" in "!"*) c="${c#!}"; c="${c%% *}" ;; esac
        case "$seen" in *" $c "*) ;; *) seen+="$c "; cmd+=" $c" ;; esac
    done < <(prerequisite_choice "$@")
    echo "$cmd"
}

# apt-get without questions, under sudo if needed; the dpkg lock (automatic updates of the first boot) is awaited for 5 min.
apt_get() {
    $SUDO env DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1 apt-get -y -q -o DPkg::Lock::Timeout=300 \
        -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold "$@"
}

# apt-get update, retried for 5 min while the lists are locked (DPkg::Lock::Timeout does not apply there: automatic updates of the first boot).
apt_update() {
    local attempt output rc
    for attempt in $(seq 30); do
        output="$(apt_get update 2>&1)"; rc=$?
        printf '%s\n' "$output"
        [ "$rc" -eq 0 ] && return 0
        case "$output" in *"/var/lib/apt/lists/lock"*) ;; *) return "$rc" ;; esac
        [ "$attempt" -eq 1 ] && info "apt lists locked (automatic update running?): waiting, 5 min at most…"
        sleep 10
    done
    return 1
}

# Installs the given lines: apt-get update the first time, then the first alternative the repositories offer.
APT_UPDATED=0; APT_UPDATE_FAILED=0; APT_NOT_FOUND=()
apt_install() {
    local choices=() packages=() c
    if [ "$APT_UPDATED" -eq 0 ]; then
        info "apt-get update…"
        if ! apt_update; then
            APT_UPDATE_FAILED=1
            warn "apt-get update failed: package lists already present used."
        fi
        APT_UPDATED=1
    fi
    mapfile -t choices < <(prerequisite_choice "$@")
    for c in "${choices[@]}"; do
        case "$c" in
            "!"*) APT_NOT_FOUND+=("$(prerequisite_label "${c#!}")") ;;
            *) case " ${packages[*]} " in *" $c "*) ;; *) packages+=("$c") ;; esac ;;
        esac
    done
    [ "${#packages[@]}" -gt 0 ] || return 1
    info "apt-get install ${packages[*]}"
    apt_get install --no-install-recommends "${packages[@]}"
}

# Installs the .deb files of the offline package (fonts of the Office pages) that are not there yet; without the apt sources, which would send apt to the network first.
apt_from_package() {
    compgen -G "$1/apt/*.deb" >/dev/null || return 0
    apt_get install --no-install-recommends --no-upgrade -o Dir::Etc::sourcelist=/dev/null -o Dir::Etc::sourceparts=/dev/null "$1"/apt/*.deb
}
