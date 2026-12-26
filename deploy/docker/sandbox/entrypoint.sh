#!/bin/sh
# SPDX-License-Identifier: MIT
# entrypoint.sh — Entrypoint of the elpis/sandbox container
#
# Phase 1 (ROOT, a few brief milliseconds):
#   If the ELPIS_ALLOWLIST variable holds IPs/CIDRs, iptables OUTPUT is
#   configured to let ONLY those destinations through.
#
# Phase 2:
#   Switch to UID 10001 (non-root) through setpriv and exec the CMD.
#
# Security note (vs 1.1.1)
# ------------------------
#   The 1.2.0 image is deliberately more permissive: user 10001 has
#   `sudo` NOPASSWD and the container no longer runs with --read-only or
#   no-new-privileges (see packages/sandbox/src/container.ts). In practice,
#   inside ITS container, the user/the LLM can do anything (chmod +x, apt,
#   system pip, start a service...). The isolation that matters stays in
#   place:
#     - no Docker socket mounted (no DinD escape),
#     - Docker's default seccomp + AppArmor active,
#     - 1 container per user, partitioned /work volume,
#     - network cut unless a profile says otherwise,
#     - memory / CPU / PIDs limits.
#   iptables is frozen after the drop: net_admin is explicitly removed
#   from the BOUNDING SET with ``setpriv --bounding-set=-net_admin`` (see
#   below). Without this removal, the user, who has sudo NOPASSWD, could
#   run ``sudo iptables -F`` (root reacquires the bounding set caps) and
#   break the allowlist. Once net_admin is out of the bounding set, even
#   root can no longer change the netns netfilter. (see audit CRIT-2)
#
# Expected environment variables (optional):
#   ELPIS_ALLOWLIST       - list of IPs/CIDRs separated by spaces.
#                           E.g. "10.1.2.3 10.0.0.0/24"
#   ELPIS_ALLOWLIST_PORTS - list of TCP ports separated by commas
#                           (e.g. "443,80"). If not empty, each allowlist
#                           entry is ACCEPTed ONLY on these TCP dports
#                           (instead of all ports/protocols).
#   ELPIS_DNS             - resolver IPs separated by spaces: ACCEPTed on
#                           53/udp+tcp whatever the port restriction (the
#                           host also passes --dns to the container).
#   ELPIS_DEBUG           - if "1", traces the iptables commands on stdout
#

set -eu

log() { printf '[entrypoint] %s\n' "$*" >&2; }

# ─── iptables configuration ──────────────────────────────────────────
ELPIS_DEBUG="${ELPIS_DEBUG:-0}"

if [ -n "${ELPIS_ALLOWLIST:-}" ]; then
    log "Allowlist detected: $ELPIS_ALLOWLIST"

    if ! command -v iptables >/dev/null 2>&1; then
        log "ERROR: iptables is not installed in the image"
        exit 64
    fi

    # Quick check that iptables works (NET_ADMIN cap OK?)
    if ! iptables -L OUTPUT -n >/dev/null 2>&1; then
        log "ERROR: iptables refuses to run. Is --cap-add=NET_ADMIN missing from the container?"
        exit 65
    fi

    [ "${ELPIS_DEBUG:-0}" = "1" ] && set -x

    # Loopback OK (otherwise things like curl localhost break)
    iptables -A OUTPUT -o lo -j ACCEPT

    # Return connections (RELATED, ESTABLISHED)
    iptables -A OUTPUT -m state --state RELATED,ESTABLISHED -j ACCEPT

    # Explicit DNS resolvers: port 53 only, BEFORE the allowlist loop
    # (independent of the port restriction below).
    for ip in ${ELPIS_DNS:-}; do
        case "$ip" in
            -*|*\;*|*\&*|*\|*)
                log "WARNING: suspicious DNS entry ignored: $ip"
                continue ;;
        esac
        iptables -A OUTPUT -d "$ip" -p udp --dport 53 -j ACCEPT
        iptables -A OUTPUT -d "$ip" -p tcp --dport 53 -j ACCEPT
    done

    # Optional TCP port restriction (ELPIS_ALLOWLIST_PORTS, csv).
    # Non-numeric tokens are ignored with a warning (defense in depth:
    # the host already validates 1..65535 on the admin side).
    ports=""
    if [ -n "${ELPIS_ALLOWLIST_PORTS:-}" ]; then
        for p in $(printf '%s' "$ELPIS_ALLOWLIST_PORTS" | tr ',' ' '); do
            case "$p" in
                ''|*[!0-9]*)
                    log "WARNING: suspicious port ignored: $p"
                    continue ;;
            esac
            ports="$ports $p"
        done
    fi

    # ACCEPT for each IP/CIDR of the allowlist: all ports/protocols by
    # default, restricted to the listed TCP dports if $ports is not empty.
    count=0
    for ip in $ELPIS_ALLOWLIST; do
        case "$ip" in
            -*|*\;*|*\&*|*\|*)
                log "WARNING: suspicious allowlist entry ignored: $ip"
                continue ;;
        esac
        if [ -n "$ports" ]; then
            for p in $ports; do
                iptables -A OUTPUT -d "$ip" -p tcp --dport "$p" -j ACCEPT
            done
        else
            iptables -A OUTPUT -d "$ip" -j ACCEPT
        fi
        count=$((count + 1))
    done
    [ -n "$ports" ] && log "TCP port restriction:$ports"

    # REJECT (with icmp host-unreachable, for clarity on the app side)
    iptables -A OUTPUT -j REJECT --reject-with icmp-host-unreachable

    # ─── IPv6: block everything except loopback/established ───────────
    # The allowlist is strictly IPv4/CIDR. Without ip6tables rules, all
    # IPv6 traffic left WITHOUT a filter (Docker IPv6 bridge, AAAA
    # resolver...), a complete bypass of the allowlist (audit CRIT-3). So
    # all IPv6 egress is REJECTed by default. (Allowing IPv6 would need
    # extending ELPIS_ALLOWLIST + these rules: not supported for now.)
    if command -v ip6tables >/dev/null 2>&1 && ip6tables -L OUTPUT -n >/dev/null 2>&1; then
        ip6tables -A OUTPUT -o lo -j ACCEPT
        ip6tables -A OUTPUT -m state --state RELATED,ESTABLISHED -j ACCEPT
        ip6tables -A OUTPUT -j REJECT --reject-with icmp6-adm-prohibited
        log "IPv6 egress blocked (IPv4-only allowlist)"
    else
        log "WARNING: ip6tables unavailable: IPv6 not filtered"
    fi

    set +x
    log "Allowlist applied: $count IP(s) allowed"
else
    log "No allowlist (ELPIS_ALLOWLIST empty): network left as is"
fi

# ─── Persistent HOME preparation ─────────────────────────────────────
# /work is the mounted volume. The pip user-site is guaranteed to exist
# there (PYTHONUSERBASE=/work/.python-user) so that a `pip install --user`
# done by the user survives container recreations.
#
# IMPORTANT — ownership and permissions:
# A single UID writes to /work: the container's (10001). The host no
# longer touches it (the sandbox agent works under that UID). At boot:
#   1. chown -R 10001:10001 /work (best effort: an inherited root file may
#      resist);
#   2. /work as 0755;
#   3. umask 0022 in /etc/profile + /etc/bash.bashrc (the app also forces
#      `umask 0022` around each exec and in the terminal).
mkdir -p /work/.python-user /work/.local/bin /work/.npm-global || log "mkdir of the /work user folders failed."

# Best-effort chown: if /work holds hundreds of MB the -R may take a few
# seconds. That is OK: it happens at container boot, amortized by `sleep infinity`.
chown -R 10001:10001 /work 2>/dev/null || log "chown of /work incomplete: inherited files keep their owner."  # one line, not one per file
chmod 0755 /work || log "chmod of /work failed."

# Umask of the shells started through `docker exec` (sh -l, interactive bash).
for f in /etc/profile /etc/bash.bashrc; do
    [ -f "$f" ] || continue
    sed -i '/^umask 000[02]$/d' "$f"
    grep -q '^umask 0022' "$f" || echo 'umask 0022' >> "$f"
done

# ─── Drop privileges and exec CMD ────────────────────────────────────
# Switch to UID 10001. The user keeps `sudo` (NOPASSWD) in case it needs
# to become root again occasionally inside the container.
#
# SECURITY (audit CRIT-2): cap_net_admin is REMOVED from the bounding set.
# Without that, since the container gets --cap-add=NET_ADMIN (allowlist_ip
# mode) and the user has sudo NOPASSWD, a simple ``sudo iptables -F OUTPUT``
# regained NET_ADMIN (root reacquires the bounding set caps) and wiped the
# allowlist. With it out of the bounding set, EVEN root (through sudo) can
# no longer touch netfilter, so the allowlist cannot be broken from the
# inside. sudo and the container's other caps stay (the intended
# "permissive inside the container" model; ``ping`` goes through the
# unprivileged ICMP sockets, not net_raw). Dropping a cap that is absent
# from the bounding set (none/bridge modes) has no effect.
log "Dropping privileges → UID 10001 (sudo NOPASSWD, without net_admin)"
# Mask of the main process only (idle): shells take /etc/profile's (0022)
# and the agent, started by docker exec, its own.
umask 0002
# NB: setpriv (util-linux) expects capability names WITHOUT the "cap_" prefix
# (``net_admin``, not ``cap_net_admin``, which gives "unknown capability").
exec setpriv --reuid=10001 --regid=10001 --init-groups \
     --bounding-set=-net_admin -- "$@"
