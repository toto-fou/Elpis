#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# deploy/node/relance.sh — runs a core command and relaunches it when it exits with the restart code (75), otherwise returns its code.
set -u

RESTART_CODE=75
RELAUNCH_PAUSE="${ELPIS_PAUSE_RELANCE:-1}"
[ "$#" -gt 0 ] || { echo "usage: relance.sh COMMAND [ARGUMENT...]" >&2; exit 2; }

child=""; stop=0; interrupted=0

# Passes the signal received to the child, once (HUP to the core alone, TERM and INT to its group); TERM and INT prevent any relaunch.
forward() {
    interrupted=1
    [ "$1" = HUP ] || stop=1
    [ -n "$child" ] || return 0
    if [ "$1" = HUP ]; then kill -s HUP "$child" 2>/dev/null || true; return 0; fi  # child already gone is fine
    kill -s "$1" -- "-$child" 2>/dev/null || kill -s "$1" "$child" 2>/dev/null || true  # child already gone is fine
}
trap 'forward TERM' TERM
trap 'forward INT' INT
trap 'forward HUP' HUP

# If the launcher is killed (SIGKILL), the core receives SIGTERM instead of staying orphaned.
parent_death=()
command -v setpriv >/dev/null 2>&1 && parent_death=(setpriv --pdeathsig TERM)

rc=0
while [ "$stop" -eq 0 ]; do
    # The child has its own group: the group signal sent to the launcher reaches it only once, through forward.
    ( exec setsid ${parent_death[@]+"${parent_death[@]}"} "$@" ) &
    child=$!
    [ "$stop" -eq 0 ] || forward TERM
    while :; do
        interrupted=0
        wait "$child"; rc=$?
        [ "$interrupted" -eq 1 ] || break
    done
    child=""
    [ "$rc" -eq "$RESTART_CODE" ] && [ "$stop" -eq 0 ] || break
    echo "[relaunch] $(date '+%F %T') the core asks for a restart (code $rc): relaunching in ${RELAUNCH_PAUSE} s" >&2
    sleep "$RELAUNCH_PAUSE" & pause=$!
    wait "$pause" 2>/dev/null || true  # a signal interrupts the wait: exit status is irrelevant
    kill "$pause" 2>/dev/null || true  # sleep already finished is fine
done
[ "$stop" -eq 1 ] && [ "$rc" -eq "$RESTART_CODE" ] && rc=0
echo "[relaunch] $(date '+%F %T') the core stopped (code $rc, stop requested: $stop): no relaunch" >&2
exit "$rc"
