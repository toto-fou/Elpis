#!/bin/bash
# SPDX-License-Identifier: MIT
# =====================================================================
#  install_caddy.sh — Elpis TLS front end, entirely server side
#
#  Usage:  sudo ./install_caddy.sh [extra-san ...]
#          (optional arguments: floating IP, internal DNS alias, ...)
#          sudo ./install_caddy.sh --cert FILE --key FILE
#          (certificate from the customer's PKI, fullchain: leaf then
#          intermediates, instead of the local CA; rerun with new files
#          to renew)
#
#  It does everything:
#    1. installs caddy from the vendored .deb files in ./debs/ if present
#       (bundle made by fetch_caddy_debs.sh, fully offline, installs only
#       what is missing on the target), otherwise from apt online;
#    2. detects the machine's IPs (hostname -I, IPv4) and its hostname;
#    3. generates a STABLE local CA (10 years, never regenerated) and a
#       signed server certificate (10 years, SANs = detected IPs + args),
#       reissued ONLY when the SAN list changes: a stable certificate is
#       what makes the browser exception "Accept the Risk" permanent
#       (one click per machine and port, never again);
#    4. installs the catch-all Caddyfile (plain copy, no sed);
#    (with --cert: Caddy validates the given certificate and key, which
#    are installed instead; no local CA is generated.)
#    5. validates and restarts Caddy (admin API off: no reload).
#
#  Client side: type the IP (http or https), accept the warning ONCE,
#  done. Importing http://<ip>/ca.crt is optional, only to remove the
#  first warning (clean padlock).
#
#  Machine without internet: run fetch_caddy_debs.sh on a connected
#  machine BEFORE copying the folder: the .deb files travel with it and
#  this script uses them by itself. openssl ships with Debian.
# =====================================================================
set -euo pipefail

CADDYFILE=/etc/caddy/Caddyfile
PKI_DIR=/etc/caddy/elpis-pki
SCRIPT_DIR="$(dirname "$(readlink -f "$0")")"
TEMPLATE="$SCRIPT_DIR/Caddyfile.template"
DEBS_DIR="$SCRIPT_DIR/debs"

if [ "$(id -u)" -ne 0 ]; then
    echo "Error: run this script with sudo (it writes /etc/caddy and calls systemctl)." >&2
    exit 1
fi

# ── 0. Arguments; the customer's certificate is copied to a private folder and checked ──
CERT=""; KEY=""; STAGE=""; declare -a EXTRAS=()
while [ $# -gt 0 ]; do
    case "$1" in
        --cert|--key)
            [ $# -ge 2 ] || { echo "Error: $1 expects a file." >&2; exit 2; }
            if [ "$1" = "--cert" ]; then CERT="$2"; else KEY="$2"; fi
            shift ;;
        -*)      echo "Error: unknown option: $1" >&2; exit 2 ;;
        *)       EXTRAS+=("$1") ;;
    esac
    shift
done

refuse() { echo "Error: $*" >&2; exit 1; }
trap '[ -z "$STAGE" ] || rm -rf -- "$STAGE"' EXIT

if [ -n "$CERT$KEY" ]; then
    [ -n "$CERT" ] && [ -n "$KEY" ] || refuse "--cert and --key go together."
    [ "${#EXTRAS[@]}" -eq 0 ] || refuse "SANs given as arguments do not apply to a provided certificate."
    STAGE="$(mktemp -d)"
    cat -- "$CERT" > "$STAGE/fullchain.pem" || refuse "unreadable file: $CERT"
    cat -- "$KEY" > "$STAGE/server.key" || refuse "unreadable file: $KEY"
    openssl x509 -in "$STAGE/fullchain.pem" -noout -checkend 0 >/dev/null 2>&1 \
        || refuse "$CERT is not a readable PEM certificate, or it has expired."
fi

# ── 1. Caddy package: vendored .deb files first (offline), apt as fallback ─
# fetch_caddy_debs.sh (connected machine) makes the .deb files; they travel with the app folder, like the Python wheels.
if command -v caddy >/dev/null 2>&1; then
    echo "--- caddy already installed: $(caddy version) ---"
elif compgen -G "$DEBS_DIR/*.deb" >/dev/null; then
    echo "--- Installing caddy from the vendored .deb files ($DEBS_DIR) ---"
    declare -a _to_install=()
    for _deb in "$DEBS_DIR"/*.deb; do
        _pkg="$(dpkg-deb -f "$_deb" Package)"
        # A vendored dependency is installed only when ABSENT from the
        # target: never downgrade a base library already there (libc6...).
        if [ "$_pkg" = "caddy" ] || ! dpkg -s "$_pkg" >/dev/null 2>&1; then
            _to_install+=("$_deb")
        else
            echo "    $_pkg already present: .deb skipped."
        fi
    done
    dpkg -i "${_to_install[@]}" || true  # dpkg errors shown above; the caddy check below decides
    dpkg --configure -a || true  # same: caddy check below decides
    if ! command -v caddy >/dev/null 2>&1; then
        echo "Offline installation failed (see the dpkg errors above)." >&2
        echo "Regenerate the bundle on a connected machine: fetch_caddy_debs.sh" >&2
        exit 1
    fi
    echo "--- caddy installed: $(caddy version) ---"
else
    echo "--- No vendored .deb: installing through apt (online) ---"
    if ! apt-get install -y caddy; then
        echo "apt failed and there is no offline bundle. On a connected machine:" >&2
        echo "    deploy/caddy/fetch_caddy_debs.sh    # vendors into deploy/caddy/debs/" >&2
        echo "then copy the folder and rerun this script." >&2
        exit 1
    fi
fi

# ── 2. SANs: detected IPs + hostname + arguments ─────────────────────
declare -a SANS=("IP:127.0.0.1" "DNS:localhost")
for ip in $(hostname -I 2>/dev/null || true); do  # no hostname -I: only 127.0.0.1 and localhost in the SANs
    if [[ "$ip" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
        SANS+=("IP:$ip")
    fi
done
_hn="$(hostname 2>/dev/null || true)"  # no hostname: no DNS SAN
[ -n "$_hn" ] && SANS+=("DNS:$_hn")
for extra in "${EXTRAS[@]}"; do
    if [[ "$extra" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
        SANS+=("IP:$extra")
    else
        SANS+=("DNS:$extra")
    fi
done
# Deduplicate keeping the order, then the list "IP:a,DNS:b,..."
SAN_LIST="$(printf '%s\n' "${SANS[@]}" | awk '!seen[$0]++' | paste -sd, -)"

# ── 3. Server certificate ────────────────────────────────────────────
mkdir -p "$PKI_DIR"
chmod 755 "$PKI_DIR"
MARKER="$PKI_DIR/client-pki"

# Local PKI: stable CA (never touched) and server certificate reissued only when the SANs change.
pki_local() {
    echo "Certificate SANs: $SAN_LIST"
    if [ ! -f "$PKI_DIR/ca.crt" ] || [ ! -f "$PKI_DIR/ca.key" ]; then
        echo "--- Generating the local CA (10 years) ---"
        openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes \
            -keyout "$PKI_DIR/ca.key" -out "$PKI_DIR/ca.crt" -days 3650 \
            -subj "/CN=Elpis Local CA/O=Elpis" \
            -addext "basicConstraints=critical,CA:TRUE" \
            -addext "keyUsage=critical,keyCertSign,cRLSign"
    else
        echo "--- Existing local CA kept ---"
    fi

    _needs_leaf=1
    if [ -f "$PKI_DIR/server.crt" ]; then
        # unreadable cert: empty SANs, so the leaf is reissued
        _current="$(openssl x509 -in "$PKI_DIR/server.crt" -noout -ext subjectAltName 2>/dev/null \
            | tail -n +2 | tr -d ' \n' \
            | sed 's/IPAddress:/IP:/g')"
        _wanted="$(echo "$SAN_LIST" | tr -d ' ')"
        if [ "$_current" = "$_wanted" ]; then
            _needs_leaf=0
            echo "--- Existing server certificate kept (SANs unchanged) ---"
        else
            echo "--- SANs changed (before: ${_current:-none}) → reissuing the server certificate ---"
        fi
    fi
    if [ "$_needs_leaf" = "1" ]; then
        echo "--- Issuing the server certificate (10 years) ---"
        openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes \
            -keyout "$PKI_DIR/server.key" -out "$PKI_DIR/server.csr" -subj "/CN=Elpis"
        printf 'subjectAltName=%s\nbasicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n' \
            "$SAN_LIST" > "$PKI_DIR/ext.cnf"
        openssl x509 -req -in "$PKI_DIR/server.csr" \
            -CA "$PKI_DIR/ca.crt" -CAkey "$PKI_DIR/ca.key" -CAcreateserial \
            -days 3650 -out "$PKI_DIR/server.crt" -extfile "$PKI_DIR/ext.cnf"
        cat "$PKI_DIR/server.crt" "$PKI_DIR/ca.crt" > "$PKI_DIR/fullchain.pem"
        rm -f "$PKI_DIR/server.csr" "$PKI_DIR/ext.cnf"
    fi

    chown root:caddy "$PKI_DIR/server.key" || echo "[warn] chown root:caddy refused on server.key: Caddy may not be able to read the key." >&2
    chmod 640 "$PKI_DIR/server.key"
    chmod 600 "$PKI_DIR/ca.key"
    chmod 644 "$PKI_DIR/ca.crt" "$PKI_DIR/server.crt" "$PKI_DIR/fullchain.pem"
}

# Customer certificate: key and fullchain as 0640 root:caddy, put in place by rename.
pki_client() {
    local n
    chown root:root "$PKI_DIR"
    for n in fullchain.pem server.key; do
        rm -f -- "$PKI_DIR/$n.new"
        (umask 077; cp -- "$STAGE/$n" "$PKI_DIR/$n.new")
        chown root:caddy "$PKI_DIR/$n.new" || echo "[warn] chown root:caddy refused on $n: Caddy may not be able to read it." >&2
        chmod 640 "$PKI_DIR/$n.new"
    done
    for n in fullchain.pem server.key; do mv -f -- "$PKI_DIR/$n.new" "$PKI_DIR/$n"; done
    rm -f -- "$MARKER"
    : > "$MARKER"
}

if [ -n "$CERT" ]; then
    # Caddy reads the copies: it rejects a key that does not match or an unsupported curve.
    sed "s#$PKI_DIR#$STAGE#g" "$TEMPLATE" > "$STAGE/Caddyfile"
    _err="$(caddy validate --config "$STAGE/Caddyfile" --adapter caddyfile 2>&1)" \
        || refuse "Caddy rejects this certificate or key: $(printf '%s\n' "$_err" | tail -n 1)"
    pki_client
elif [ -f "$MARKER" ]; then
    echo "--- Customer certificate kept (--cert to renew it) ---"
    [ "${#EXTRAS[@]}" -eq 0 ] || echo "Note: SANs ignored, the customer certificate stays in place."
else
    pki_local
fi

# ── 4. Caddyfile (catch-all, plain copy) ─────────────────────────────
if [ -f "$CADDYFILE" ]; then
    cp -- "$CADDYFILE" "${CADDYFILE}.bak.$(date +%Y%m%d%H%M%S)"
    echo "Backup: ${CADDYFILE}.bak.*"
fi
rm -f -- "$CADDYFILE.new"
cp -- "$TEMPLATE" "$CADDYFILE.new"

# ── 5. Validation, then restart ──────────────────────────────────────
caddy validate --config "$CADDYFILE.new" --adapter caddyfile
mv -f -- "$CADDYFILE.new" "$CADDYFILE"
# admin off: no reload possible, so a change means a restart
systemctl enable caddy
systemctl restart caddy
if [ -f "$MARKER" ]; then
    [ ! -e "$PKI_DIR/ca.crt" ] || echo "--- Local CA removed (replaced by the customer certificate) ---"
    rm -f -- "$PKI_DIR/ca.crt" "$PKI_DIR/ca.key" "$PKI_DIR/ca.srl" "$PKI_DIR/server.crt"
fi

_first_ip="$(printf '%s\n' "${SANS[@]}" | grep '^IP:' | grep -v 127.0.0.1 | head -1 | cut -d: -f2)"
_first_ip="${_first_ip:-<server-ip>}"
echo ""
echo "==============================================================="
echo "  TLS front end in place. Client side: NOTHING to install."
echo "    • Main app:      https://${_first_ip}/   (or just ${_first_ip}, redirected)"
echo "    • Admin console: https://${_first_ip}:8443/admin"
echo ""
if [ ! -f "$MARKER" ]; then
  echo "  First connection: the browser shows a warning"
  echo "  (unknown local certificate) → \"Advanced\" → \"Accept the Risk and Continue\"."
  echo "  One click per machine and per port: the certificate is stable"
  echo "  for 10 years, the warning will not come back."
  echo ""
  echo "  Optional (removes even this first warning): import"
  echo "  http://${_first_ip}/ca.crt in the browser (see README.md)."
else
  echo "  Your PKI certificate is in place: machines that trust"
  echo "  your authority show no warning. To renew it,"
  echo "  rerun with --cert/--key."
fi
echo ""
echo "  Then turn on HTTPS mode in the admin console"
echo "  (Users & access › HTTPS access)."
echo "==============================================================="
