# SPDX-License-Identifier: MIT
# deploy/prerequis-apt.sh — lit deploy/prerequis-apt.txt, y cherche les paquets absents (dpkg-query) et ceux que proposent les dépôts (apt-cache) ; installe les absents par apt-get ; sourcé par install.sh et elpis.

PREREQUIS_APT="${PREREQUIS_APT:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/prerequis-apt.txt}"

# Groupes du fichier, dans l'ordre.
prerequis_groupes() { awk '/^# /{ print $2 }' "$PREREQUIS_APT"; }

# Systèmes dont le fichier connaît les noms (Debian 12 et 13, Ubuntu 24.04) ; ailleurs, seul le socle est portable.
prerequis_os_connu() {
    # unreadable os-release: ID empty, so the system counts as unknown
    ( . "${PREREQUIS_OS_RELEASE:-/etc/os-release}" 2>/dev/null
      case "${ID:-}:${VERSION_ID:-}" in debian:12|debian:13|ubuntu:24.04) exit 0 ;; *) exit 1 ;; esac )
}

# Groupes donnés dont les noms valent sur ce système : tous sur un système connu, le socle seul ailleurs.
apt_groupes() {
    local g
    for g in "$@"; do { [ "$g" = socle ] || prerequis_os_connu; } && echo "$g"; done
}

# Rôle d'un groupe : le texte de son en-tête après « — ».
prerequis_role() { awk -v g="$1" '/^# / && $2 == g { sub(/^# [^ ]+ — /, ""); print; exit }' "$PREREQUIS_APT"; }

# Lignes de paquets des groupes donnés (« a | b » pour des alternatives), dans l'ordre du fichier, sans doublon.
prerequis_lignes() {
    awk -v groupes=" $* " '
        /^##/ || /^[[:space:]]*$/ { next }
        /^# / { g = $2; next }
        index(groupes, " " g " ") { gsub(/^[[:space:]]+|[[:space:]]+$/, ""); gsub(/[[:space:]]*[|][[:space:]]*/, " | "); if (!vu[$0]++) print }
    ' "$PREREQUIS_APT"
}

# Lignes des groupes donnés dont aucune alternative n'est installée.
prerequis_manquants() {
    local lignes=() noms=() parts=() l a ok installes
    mapfile -t lignes < <(prerequis_lignes "$@")
    [ "${#lignes[@]}" -gt 0 ] || return 0
    for l in "${lignes[@]}"; do read -ra parts <<< "${l//|/ }"; noms+=("${parts[@]}"); done
    # unknown package: dpkg-query errors, the installed list just stays shorter
    installes=" $(dpkg-query -W -f='${Package}\t${db:Status-Status}\n' "${noms[@]}" 2>/dev/null \
        | awk -F'\t' '$2 == "installed" { printf "%s ", $1 }')"
    for l in "${lignes[@]}"; do
        ok=0
        read -ra parts <<< "${l//|/ }"
        for a in "${parts[@]}"; do case "$installes" in *" $a "*) ok=1; break ;; esac; done
        [ "$ok" -eq 1 ] || printf '%s\n' "$l"
    done
}

# « a | b » → « a (ou b) », pour les messages.
prerequis_libelle() { local l="${1// | / ou }"; [ "$l" = "$1" ] && echo "$1" || echo "${1%% *} (ou ${l#* ou })"; }

# Paquet à installer pour chaque ligne donnée : la première alternative que proposent les dépôts apt, « !ligne » si aucune.
prerequis_choix() {
    local noms=() parts=() l a choisi dispo
    for l in "$@"; do read -ra parts <<< "${l//|/ }"; noms+=("${parts[@]}"); done
    [ "${#noms[@]}" -gt 0 ] || return 0
    # unknown package: no candidate, the alternative is tried
    dispo=" $(LC_ALL=C apt-cache policy "${noms[@]}" 2>/dev/null \
        | awk '/^[^ ].*:$/ { p = substr($0, 1, length($0) - 1) } /^  Candidate:/ && $2 != "(none)" { printf "%s ", p }')"
    for l in "$@"; do
        choisi="!$l"
        read -ra parts <<< "${l//|/ }"
        for a in "${parts[@]}"; do case "$dispo" in *" $a "*) choisi="$a"; break ;; esac; done
        printf '%s\n' "$choisi"
    done
}

# Commande apt qui installe les lignes données : l'alternative que proposent les dépôts, sinon la première (sans sudo en root).
prerequis_commande() {
    local c cmd="sudo apt install --no-install-recommends" vus=" "
    [ "$(id -u)" -ne 0 ] || cmd="${cmd#sudo }"
    while IFS= read -r c; do
        case "$c" in "!"*) c="${c#!}"; c="${c%% *}" ;; esac
        case "$vus" in *" $c "*) ;; *) vus+="$c "; cmd+=" $c" ;; esac
    done < <(prerequis_choix "$@")
    echo "$cmd"
}

# apt-get sans question, sous sudo s'il le faut ; le verrou de dpkg (mises à jour automatiques du premier démarrage) est attendu 5 min.
apt_get() {
    $SUDO env DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1 apt-get -y -q -o DPkg::Lock::Timeout=300 \
        -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold "$@"
}

# apt-get update, réessayé 5 min tant que les listes sont verrouillées (DPkg::Lock::Timeout n'y vaut pas : mises à jour automatiques du premier démarrage).
apt_mettre_a_jour() {
    local essai sortie rc
    for essai in $(seq 30); do
        sortie="$(apt_get update 2>&1)"; rc=$?
        printf '%s\n' "$sortie"
        [ "$rc" -eq 0 ] && return 0
        case "$sortie" in *"/var/lib/apt/lists/lock"*) ;; *) return "$rc" ;; esac
        [ "$essai" -eq 1 ] && info "Listes apt verrouillées (mise à jour automatique en cours ?) : attente, 5 min au plus…"
        sleep 10
    done
    return 1
}

# Installe les lignes données : apt-get update la première fois, puis la première alternative que proposent les dépôts.
APT_A_JOUR=0; APT_MAJ_KO=0; APT_INTROUVABLES=()
apt_installer() {
    local choix=() paquets=() c
    if [ "$APT_A_JOUR" -eq 0 ]; then
        info "apt-get update…"
        if ! apt_mettre_a_jour; then
            APT_MAJ_KO=1
            warn "apt-get update a échoué : listes de paquets déjà présentes utilisées."
        fi
        APT_A_JOUR=1
    fi
    mapfile -t choix < <(prerequis_choix "$@")
    for c in "${choix[@]}"; do
        case "$c" in
            "!"*) APT_INTROUVABLES+=("$(prerequis_libelle "${c#!}")") ;;
            *) case " ${paquets[*]} " in *" $c "*) ;; *) paquets+=("$c") ;; esac ;;
        esac
    done
    [ "${#paquets[@]}" -gt 0 ] || return 1
    info "apt-get install ${paquets[*]}"
    apt_get install --no-install-recommends "${paquets[@]}"
}

# Installs the .deb files of the offline package (fonts of the Office pages) that are not there yet; without the apt sources, which would send apt to the network first.
apt_from_package() {
    compgen -G "$1/apt/*.deb" >/dev/null || return 0
    apt_get install --no-install-recommends --no-upgrade -o Dir::Etc::sourcelist=/dev/null -o Dir::Etc::sourceparts=/dev/null "$1"/apt/*.deb
}
