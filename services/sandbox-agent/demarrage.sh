#!/bin/sh
# SPDX-License-Identifier: MIT
# services/sandbox-agent/demarrage.sh — start of an account's container: network filter per ELPIS_NET_MODE, then privilege drop and command.
set -euf
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
export PATH
# Root step under a clean environment: only PATH and the filter variables pass, so no other variable diverts iptables or its libraries.
if [ "${1:-}" != "--environnement-propre" ]; then
    exec env -i PATH="$PATH" ELPIS_NET_MODE="${ELPIS_NET_MODE:-}" ELPIS_ALLOWLIST="${ELPIS_ALLOWLIST:-}" \
        ELPIS_ALLOWLIST_PORTS="${ELPIS_ALLOWLIST_PORTS:-}" ELPIS_DNS="${ELPIS_DNS:-}" ELPIS_BLOCKED="${ELPIS_BLOCKED:-}" \
        /bin/sh "$0" --environnement-propre "$@"
fi
shift

log() { printf '[demarrage] %s\n' "$*" >&2; }

# IPv4 address or network with a decimal prefix, no leading zero in the octets: any other entry is ignored.
ipv4() {
    case "$1" in ''|*[!0-9./]*|*/*/*) return 1 ;; esac
    case "$1" in
        */*) case "${1#*/}" in ''|*[!0-9]*|???*) return 1 ;; esac; [ "${1#*/}" -le 32 ] || return 1 ;;
    esac
    ifs=$IFS; IFS=.; set -- ${1%%/*}; IFS=$ifs
    [ "$#" -eq 4 ] || return 1
    for o in "$@"; do
        case "$o" in ''|0?*|????*) return 1 ;; esac
        [ "$o" -le 255 ] || return 1
    done
    return 0
}

mode="${ELPIS_NET_MODE:-}"
# Without an explicit mode, a non-empty list means allowlist.
if [ -z "$mode" ] && [ -n "${ELPIS_ALLOWLIST:-}" ]; then mode=allowlist; fi

case "$mode" in
    allowlist|blocklist)
        # Refuse everything first: a failure midway leaves the network closed.
        iptables -P OUTPUT DROP
        v6=1
        if ! ip6tables -P OUTPUT DROP 2>/dev/null; then
            # IPv6 present but not filterable: stop; kernel without IPv6: nothing to filter.
            if [ -e /proc/net/if_inet6 ]; then log "ip6tables indisponible : IPv6 non filtrable"; exit 65; fi
            v6=0
        fi
        # Blocklist: every range must be readable, else stop (an ignored range would stay open).
        refused=""
        if [ "$mode" = blocklist ]; then
            for net in ${ELPIS_BLOCKED:-}; do
                if ! ipv4 "$net"; then log "plage refusée illisible : $net"; exit 65; fi
                refused="$refused $net"
            done
            if [ -z "$refused" ]; then log "liste de refus vide"; exit 65; fi
        fi
        # TCP ports in batches of 15 (multiport limit).
        batches=""; batch=""; n=0
        for p in $(printf '%s' "${ELPIS_ALLOWLIST_PORTS:-}" | tr ',' ' '); do
            case "$p" in ''|*[!0-9]*|??????*) log "port ignoré : $p"; continue ;; esac
            if [ "$p" -lt 1 ] || [ "$p" -gt 65535 ]; then log "port ignoré : $p"; continue; fi
            batch="${batch:+$batch,}$p"; n=$((n + 1))
            if [ "$n" -eq 15 ]; then batches="$batches $batch"; batch=""; n=0; fi
        done
        if [ -n "$batch" ]; then batches="$batches $batch"; fi
        # Ports asked but none valid: no destination, rather than all ports.
        destinations="${ELPIS_ALLOWLIST:-}"
        if [ -n "${ELPIS_ALLOWLIST_PORTS:-}" ] && [ -z "$batches" ]; then
            log "aucun port valide : aucune destination ouverte"
            destinations=""
        fi
        # Rules applied at once: all or nothing.
        {
            echo '*filter'
            echo ':INPUT ACCEPT [0:0]'
            echo ':FORWARD ACCEPT [0:0]'
            echo ':OUTPUT DROP [0:0]'
            echo '-A OUTPUT -o lo -j ACCEPT'
            echo '-A OUTPUT -m state --state RELATED,ESTABLISHED -j ACCEPT'
            for ip in ${ELPIS_DNS:-}; do
                if ! ipv4 "$ip"; then log "résolveur ignoré : $ip"; continue; fi
                echo "-A OUTPUT -d $ip -p udp --dport 53 -j ACCEPT"
                echo "-A OUTPUT -d $ip -p tcp --dport 53 -j ACCEPT"
            done
            if [ "$mode" = blocklist ]; then
                for net in $refused; do echo "-A OUTPUT -d $net -j REJECT --reject-with icmp-host-unreachable"; done
                echo '-A OUTPUT -j ACCEPT'
            else
                for ip in $destinations; do
                    if ! ipv4 "$ip"; then log "destination ignorée : $ip"; continue; fi
                    if [ -n "$batches" ]; then
                        for q in $batches; do echo "-A OUTPUT -d $ip -p tcp -m multiport --dports $q -j ACCEPT"; done
                    else
                        echo "-A OUTPUT -d $ip -j ACCEPT"
                    fi
                done
                echo '-A OUTPUT -j REJECT --reject-with icmp-host-unreachable'
            fi
            echo 'COMMIT'
        } | iptables-restore
        if [ "$v6" -eq 1 ]; then
            ip6tables -A OUTPUT -o lo -j ACCEPT
            ip6tables -A OUTPUT -m state --state RELATED,ESTABLISHED -j ACCEPT
            ip6tables -A OUTPUT -j REJECT --reject-with icmp6-adm-prohibited
        fi
        if [ "$mode" = blocklist ]; then log "protections appliquées"; else log "liste blanche appliquée"; fi
        ;;
    ''|open)
        log "réseau du profil, sans filtre"
        ;;
    *)
        log "mode réseau inconnu : $mode"
        exit 64
        ;;
esac

# Working folder of the browser service: to its own account, closed to the agent's.
if [ -d /var/lib/elpis-browser ]; then
    chown 10002:10002 /var/lib/elpis-browser
    chmod 0700 /var/lib/elpis-browser
fi

# Account folders created under its UID: root follows no link in /work; the command writes to /dev/null, not to the container log.
exec setpriv --reuid=10001 --regid=10001 --clear-groups --bounding-set=-net_admin -- \
    /bin/sh -c 'mkdir -p /work/.python-user /work/.local/bin /work/.npm-global 2>/dev/null; exec "$@" >/dev/null 2>&1' demarrage "$@"
