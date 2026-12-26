# SPDX-License-Identifier: MIT
"""tests/deploy/test_comptes_separes_2026_11_21.py — un compte par service : refus sans repli, unités d'une version précédente, comptes et groupes, droits posés sans suivre de lien, unités rendues, doctor ; « service install » joué sans root sur une base de comptes factice."""
from __future__ import annotations

import getpass
import grp
import json
import os
import re
import shutil
import stat
import subprocess
import sys
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
MOI = getpass.getuser()
GROUPE = grp.getgrgid(os.getgid()).gr_name
DOCKER = any(g.gr_name == "docker" for g in grp.getgrall())

# Base de comptes factice (group, passwd de $SYS_PREFIX/etc) et commandes système simulées, tracées dans $FAUX/trace.
TALONS = r"""
FAUX="$SYS_PREFIX/etc"
trace() { printf '%s\n' "$*" >> "$FAUX/trace"; }
getent() { [ -f "$FAUX/$1" ] || return 2; if [ $# -ge 2 ]; then grep -E "^$2:" "$FAUX/$1"; else cat "$FAUX/$1"; fi; }
_groupe_de_gid() { awk -F: -v g="$1" '$3 == g { print $1 }' "$FAUX/group"; }
id() {
    local o="" l
    case "${1:-}" in -u|-un|-gn|-nG|-Gn) o="$1"; shift ;; esac
    if [ $# -eq 0 ]; then case "$o" in -u) echo "${FAUX_UID:-0}" ;; -un) echo root ;; *) command id $o ;; esac; return; fi
    l="$(grep -E "^$1:" "$FAUX/passwd")" || return 1
    case "$o" in
        -u) cut -d: -f3 <<< "$l" ;;
        -gn) _groupe_de_gid "$(cut -d: -f4 <<< "$l")" ;;
        -nG) { _groupe_de_gid "$(cut -d: -f4 <<< "$l")"
               awk -F: -v u="$1" '{ n = split($4, m, ","); for (i = 1; i <= n; i++) if (m[i] == u) print $1 }' "$FAUX/group"; } | paste -sd' ' ;;
        *) echo "uid=$(cut -d: -f3 <<< "$l")($1)" ;;
    esac
}
useradd() {
    trace useradd "$@"; local g="" h="" s=""
    while [ $# -gt 1 ]; do case "$1" in --gid) g="$2"; shift 2 ;; --home-dir) h="$2"; shift 2 ;; --shell) s="$2"; shift 2 ;; *) shift ;; esac; done
    echo "$1:x:$((900 + $(wc -l < "$FAUX/passwd"))):$(awk -F: -v g="$g" '$1 == g { print $3 }' "$FAUX/group")::$h:$s" >> "$FAUX/passwd"
}
groupadd() { trace groupadd "$@"; echo "${*: -1}:x:$((800 + $(wc -l < "$FAUX/group"))):" >> "$FAUX/group"; }
_membres() { awk -F: -v OFS=: -v g="$1" -v m="$2" '$1 == g { $4 = m } { print }' "$FAUX/group" > "$FAUX/g.tmp" && mv "$FAUX/g.tmp" "$FAUX/group"; }
gpasswd() { trace gpasswd "$@"; [ "$1" = -M ] && _membres "$3" "$2"; }
usermod() {
    trace usermod "$@"
    case "$1" in
        -aG) _membres "$2" "$(awk -F: -v g="$2" -v u="$3" '$1 == g { print ($4 == "" ? u : $4 "," u) }' "$FAUX/group")" ;;
        -g) awk -F: -v OFS=: -v u="$3" -v g="$(awk -F: -v g="$2" '$1 == g { print $3 }' "$FAUX/group")" '$1 == u { $4 = g } { print }' \
                "$FAUX/passwd" > "$FAUX/p.tmp" && mv "$FAUX/p.tmp" "$FAUX/passwd" ;;
    esac
}
runuser() {
    trace runuser "$@"; local u=""; [ "$1" = -u ] && u="$2"
    while [ "$1" != -- ]; do shift; done; shift
    case "$u $* " in elpis-*" ${FAUX_REFUS:-//} "*) return 1 ;; esac
    "$@"
}
chown() { trace chown "$@"; }; systemctl() { trace systemctl "$@"; [ "$1 ${FAUX_INACTIF:-}" != "is-active 1" ]; }; systemd-tmpfiles() { trace systemd-tmpfiles "$@"; }
# Unités, /run/<préfixe> et tmpfiles du vrai système : jamais effacés par un essai (une instance active y vit), tracés seulement.
rm() { case " $* " in *" /etc/"*|*" /run/"*) trace rm "$@" ;; *) command rm "$@" ;; esac; }
find() { case "${1:-}" in /etc/*|/run/*) trace find "$@" ;; *) command find "$@" ;; esac; }
setsid() { [ "${1:-}" = -w ] && shift; "$@"; }; sysctl() { trace sysctl "$@"; }
install() { trace install "$@"; }; sudo() { :; }; docker() { :; }
load_runtime() { SANDBOX_DIR="$ROOT/user_sandboxes"; CHART_DIR="$ROOT/user_db/run/charts"; NODE=/bin/true; }
need_core() { :; }
# Données gardées dans le code : service install n'y déplace rien ici (déplacement : test_data_move_2026_12_22).
move_data() { :; }; move_allowed() { :; }
node_bin() { echo /bin/true; }
_render_units() {
    trace render "$ACCOUNT_MODE" "$2"; separate_paths; UNITS_WANTS=(); DB_DIR="$ROOT/user_db"; WRITE_PATHS=""
    printf '[Service]\nUser=elpis-main\nEnvironment="ELPIS_COMPTES=separes"\n' > "$SYS_PREFIX/etc/systemd/system/elpis-main.service"
}
audit_setup() { trace audit_setup "$1" "$ACCOUNT_MODE"; mkdir -p "$SYS_PREFIX/etc/elpis"; }
stash_secrets() { trace stash_secrets "$@"; }
cmd_stop() { trace cmd_stop "$STOP_ACCOUNTS"; }
# Dossiers créés ici appartiennent au compte des essais : il tient le rôle de root pour safe_directory.
eval "$(declare -f safe_directory | sed '1s/^safe_directory/dossier_sur_vrai/')"
safe_directory() { dossier_sur_vrai "$1" "$2" "$3" "$4" "${5:-} $MOI"; }
"""


@pytest.fixture
def depot(tmp_ouvert):
    r = tmp_ouvert / "elpis"
    for d in ("deploy/node", "apps/core/dist", "apps/toolhost/dist", "venv/bin", "user_db/run", "logs"):
        (r / d).mkdir(parents=True)
    for f in ("elpis", ".env.example", "deploy/node/node.env", "deploy/node/runtime.sh", "deploy/node/relance.sh", "deploy/apt-prerequisites.sh",
              "deploy/apt-prerequisites.txt", "deploy/droits.py"):
        shutil.copy2(REPO / f, r / f)
    shutil.copytree(REPO / "deploy/systemd", r / "deploy/systemd")
    (r / "venv/bin/python").symlink_to(sys.executable)
    (r / "config.json").write_text("{}", encoding="utf-8")
    for f in ("apps/core/dist/main.mjs", "apps/toolhost/dist/main.mjs"):
        (r / f).write_text("", encoding="utf-8")
    etc = tmp_ouvert / "sys/etc"
    (etc / "systemd/system").mkdir(parents=True)
    (tmp_ouvert / "sys/var/lib").mkdir(parents=True)
    (etc / "group").write_text(f"root:x:0:\n{GROUPE}:x:{os.getgid()}:\ndocker:x:115:\nsyslog:x:110:\n", encoding="utf-8")
    (etc / "passwd").write_text(f"root:x:0:0::/root:/bin/bash\n{MOI}:x:{os.getuid()}:{os.getgid()}::/nonexistent-{MOI}:/bin/bash\n",
                                encoding="utf-8")
    (etc / "trace").write_text("", encoding="utf-8")
    return r


def _executable(chemin: Path, texte: str) -> Path:
    chemin.write_text(texte, encoding="utf-8")
    chemin.chmod(0o755)
    return chemin


def _sys(depot: Path) -> Path:
    return depot.parent / "sys"


def _env(depot: Path, **env: str) -> dict[str, str]:
    e = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "HOME": str(depot), "LANG": "C.UTF-8", "MOI": MOI,
         "ELPIS_PREFIXE_SYSTEME": str(_sys(depot)), "SUDO_USER": MOI, **env}
    return {k: v for k, v in e.items() if v != ""}


def _harnais(depot: Path, corps: str, talons: str = TALONS, **env: str) -> subprocess.CompletedProcess:
    """Le script entier sans son aiguillage final (variables et fonctions telles quelles), puis TALONS et CORPS."""
    texte = (depot / "elpis").read_text(encoding="utf-8")
    texte = texte[:texte.rindex('\ncase "${1:-}" in\n')]
    h = depot / "harnais"
    h.write_text(texte + "\n" + talons + "\n" + corps + "\n", encoding="utf-8")
    return subprocess.run(["bash", str(h)], env=_env(depot, **env), capture_output=True, text=True, timeout=120,
                          cwd=str(depot), stdin=subprocess.DEVNULL)


def _trace(depot: Path) -> list[str]:
    return (_sys(depot) / "etc/trace").read_text(encoding="utf-8").splitlines()


def _mode(p: Path) -> str:
    return oct(p.stat().st_mode & 0o7777)[2:]


def _unite_bloc4(depot: Path) -> None:
    (_sys(depot) / "etc/systemd/system/elpis-main.service").write_text(f"[Service]\nUser={MOI}\n", encoding="utf-8")


def _etat(depot: Path) -> None:
    """Installation d'un compte unique (bloc 4) : secrets 0600, bac avec son /work, son dossier d'agent et le miroir de son magasin de skills, un lien piège."""
    db = depot / "user_db"
    for nom in ("app.db", ".session_secret", ".vault.key", ".local_mcp_token", ".backup_ssh_key", ".backup_known_hosts",
                ".db_password"):
        (db / nom).write_text("x", encoding="utf-8")
        (db / nom).chmod(0o600)
    (db / "browser-relay-ca").mkdir(mode=0o700)
    (db / "browser-relay-ca/ca.key").write_text("k", encoding="utf-8")
    (db / "browser-relay-ca/ca.key").chmod(0o600)
    cible = depot.parent / "cible"
    cible.write_text("secret de l'hôte", encoding="utf-8")
    cible.chmod(0o644)
    (db / "lien").symlink_to(cible)
    bac = depot / "user_sandboxes/alice"
    (bac / "work/projet").mkdir(parents=True)
    (bac / "work/projet/f").write_text("w", encoding="utf-8")
    (bac / "work/projet/f").chmod(0o600)
    (bac / ".elpis-agent").mkdir()
    (bac / ".elpis-agent").chmod(0o1777)
    bac.chmod(0o700)
    (bac / "skills").mkdir()
    (bac / "skills/s.md").write_text("s", encoding="utf-8")
    (bac / "skills/s.md").chmod(0o644)
    (depot / "user_skills/alice").mkdir(parents=True)
    (depot / "user_sandboxes").chmod(0o700)
    (depot / "mcp.json").write_text("{}", encoding="utf-8")
    (depot / "mcp.json").chmod(0o600)
    (db / "run/chat_runs").mkdir(parents=True)
    (db / "run/chat_runs").chmod(0o2770)
    (db / "run/chat_runs/tour.json").write_text("{}", encoding="utf-8")
    (db / "run/chat_runs/tour.json").chmod(0o660)
    (depot / "backups").mkdir()
    (depot / "backups").chmod(0o2770)
    (depot / "backups/backup_complet.zip").write_text("z", encoding="utf-8")
    (depot / "backups/backup_complet.zip").chmod(0o660)


INSTALLE_SEPARE = 'closed_directory() { return 1; }\nMOI="$MOI"\ncmd_service install'


def test_installation_separee_comptes_groupes_et_droits(depot):
    _unite_bloc4(depot)
    _etat(depot)
    r = _harnais(depot, INSTALLE_SEPARE)
    assert r.returncode == 0, r.stdout + r.stderr
    t = _trace(depot)
    for g in ("elpis-donnees", "elpis-cle", "elpis-journal"):
        assert f"groupadd --system {g}" in t
    for s, maison in (("main", "/nonexistent"), ("admin", "/nonexistent"), ("toolhost", "/var/lib/elpis-toolhost")):
        assert (f"useradd --system --gid elpis-donnees --home-dir {maison} --no-create-home --shell /usr/sbin/nologin "
                f"elpis-{s}") in t
        assert f"usermod -aG elpis-journal elpis-{s}" in t
    assert "gpasswd -M elpis-admin,elpis-main elpis-cle" in t
    assert f"usermod -aG elpis-donnees {MOI}" in t
    assert not any(l.startswith("usermod -aG docker") for l in t), t
    assert f"render separes {MOI}" in t and "audit_setup elpis-main separes" in t
    assert any(l.startswith("runuser -u elpis-main -- test -r ") for l in t)
    assert "systemctl restart elpis.target" in t
    assert "one per service (elpis-main, elpis-admin, elpis-toolhost); operator " in r.stdout
    db = depot / "user_db"
    attendus = {"user_db": "2771", "user_db/app.db": "660", "user_db/.session_secret": "640", "user_db/.vault.key": "640",
                "user_db/.local_mcp_token": "640", "user_db/.db_password": "640", "user_db/.backup_ssh_key": "640",
                "user_db/.backup_known_hosts": "660", "backups/backup_complet.zip": "600", "user_db/run/chat_runs": "700",
                "user_db/run/chat_runs/tour.json": "600",
                "user_db/browser-relay-ca": "700", "user_db/browser-relay-ca/ca.key": "600", "user_sandboxes": "2750",
                "user_sandboxes/alice": "2750", "user_sandboxes/alice/skills/s.md": "640",
                "user_sandboxes/alice/work/projet/f": "600", "user_sandboxes/alice/.elpis-agent": "1707", "logs": "2770",
                "backups": "700", "mcp.json": "640", "config.json": "640"}
    assert {p: _mode(depot / p) for p in attendus} == attendus
    assert _mode(depot.parent / "cible") == "644" and (db / "lien").is_symlink()
    conf = _sys(depot) / "etc/elpis/config"
    assert (depot / "config.json").is_symlink() and os.readlink(depot / "config.json") == str(conf / "config.json")
    assert _mode(conf) == "2750" and _mode(conf / "config.json") == "640"
    assert "stash_secrets" in t
    secret = (db / ".session_secret").read_text(encoding="utf-8")
    assert re.fullmatch(r"ELPIS_[0-9a-f]{64}", secret), secret
    assert _mode(_sys(depot) / "var/lib/elpis-toolhost") == "700"
    assert re.search(r"^elpis-cle:x:\d+:elpis-admin,elpis-main$", (_sys(depot) / "etc/group").read_text(), re.M)


@pytest.mark.parametrize("folder,env", [("elpis/user_db/memoire", {}), ("moved", {"APP_MEMORY_DIR": "{parent}/moved"})])
def test_memory_readable_by_the_console_never_written_by_its_group(depot, folder, env):
    _unite_bloc4(depot)
    _etat(depot)
    memory = depot.parent / folder / "alice/memory"
    memory.mkdir(parents=True)
    (memory / "MEMORY.md").write_text("likes tea", encoding="utf-8")
    (memory / "MEMORY.md").chmod(0o600)
    (memory / ".journal.jsonl").write_text("{}", encoding="utf-8")
    (memory / ".journal.jsonl").chmod(0o664)
    folders = ('eval "$(declare -f _render_units | sed \'s/WRITE_PATHS=""/WRITE_PATHS="$(_paths_outside_repo "$DB_DIR")"/\')"\n')
    r = _harnais(depot, folders + INSTALLE_SEPARE, **{k: v.format(parent=depot.parent) for k, v in env.items()})
    assert r.returncode == 0, r.stdout + r.stderr
    assert [_mode(memory / f) for f in ("MEMORY.md", ".journal.jsonl")] == ["640", "640"], r.stderr
    assert _mode(memory) == "2770"


def test_reinstallation_separee_ne_change_rien(depot):
    _unite_bloc4(depot)
    _etat(depot)
    assert _harnais(depot, INSTALLE_SEPARE).returncode == 0
    contenu = [depot / p for p in ("user_db/app.db", "user_db/.session_secret", "user_db/browser-relay-ca/ca.key",
                                   "user_sandboxes/alice/skills/s.md", "mcp.json")]
    avant = {p: p.stat().st_ctime_ns for p in contenu}
    (_sys(depot) / "etc/trace").write_text("", encoding="utf-8")
    r = _harnais(depot, INSTALLE_SEPARE)
    assert r.returncode == 0, r.stdout + r.stderr
    assert not [l for l in _trace(depot) if l.split()[0] in ("useradd", "groupadd", "gpasswd", "usermod")], _trace(depot)
    assert {p: p.stat().st_ctime_ns for p in contenu} == avant
    assert _mode(depot / "user_db") == "2771" and _mode(depot / "user_db/.session_secret") == "640"


def test_racine_fermee_refusee_sans_repli(depot):
    _unite_bloc4(depot)
    depot.parent.chmod(0o700)
    r = _harnais(depot, 'MOI="$MOI"\ncmd_service install')
    assert r.returncode != 0
    assert "One account per service is not possible" in r.stderr and "/opt/elpis" in r.stderr
    assert not [l for l in _trace(depot) if l.startswith(("render", "useradd", "groupadd", "usermod"))]


# Code illisible sous le compte de main tout juste créé : refus avant de toucher aux groupes (l'ancien compte garde sa clé) ; services relancés s'ils tournaient.
@pytest.mark.parametrize("inactif", ["", "1"])
def test_code_illisible_par_les_comptes_refuse(depot, inactif):
    _unite_bloc4(depot)
    r = _harnais(depot, INSTALLE_SEPARE, FAUX_REFUS=str(depot / "elpis"), FAUX_INACTIF=inactif)
    assert r.returncode != 0
    assert f"One account per service is not possible: {depot}/elpis is not accessible to the service accounts" in r.stderr
    t = _trace(depot)
    assert not [l for l in t if l.startswith(("render", "gpasswd", "usermod -aG"))], t
    assert ("systemctl start elpis.target" in t) is (not inactif), t


# Dossier de .env hors des données sous un dossier fermé aux autres comptes : refus avant de toucher aux groupes, services relancés.
def test_dossier_de_l_env_sous_un_dossier_ferme_refuse(depot):
    _unite_bloc4(depot)
    ferme = depot.parent / "ferme"
    (ferme / "bacs").mkdir(parents=True)
    (depot / ".env").write_text(f"APP_SANDBOX_DIR={ferme}/bacs\n", encoding="utf-8")
    (depot / ".env").chmod(0o600)
    ferme.chmod(0o700)
    r = _harnais(depot, 'MOI="$MOI"\ncmd_service install')
    assert r.returncode != 0
    assert f"One account per service is not possible: {ferme} is not accessible to the service accounts" in r.stderr, r.stdout + r.stderr
    t = _trace(depot)
    assert not [l for l in t if l.startswith(("render", "gpasswd", "usermod -aG"))] and "systemctl start elpis.target" in t, t


# Aperçu : .env lu même sans ELPIS_DATA_DIR, son dossier sous un dossier fermé signalé comme l'installation le refuserait.
def test_apercu_signale_un_dossier_de_l_env_ferme(depot):
    ferme = depot.parent / "ferme"
    (ferme / "bacs").mkdir(parents=True)
    (depot / ".env").write_text(f"APP_SANDBOX_DIR={ferme}/bacs\n", encoding="utf-8")
    (depot / ".env").chmod(0o600)
    ferme.chmod(0o700)
    r = _apercu(depot)
    assert r.returncode == 0 and f"{ferme} is not accessible to the service accounts: sudo ./elpis service install will refuse" in r.stderr, \
        r.stdout + r.stderr


# Aperçu sous root, dépôt fermé : unités montrées avec l'avertissement, jamais un service démarré.
def test_apercu_sans_demarrer_les_services(depot):
    _unite_bloc4(depot)
    depot.parent.chmod(0o700)
    r = _harnais(depot, 'MOI="$MOI"\ncmd_service print')
    assert r.returncode == 0 and "/elpis service install will refuse" in r.stderr, r.stdout + r.stderr
    assert not [l for l in _trace(depot) if l.startswith("systemctl")], _trace(depot)


# Valeurs refusées dans les unités (mémoire dans le dossier des sandboxes) : arrêt avant d'arrêter les services.
def test_valeurs_des_unites_refusees_avant_tout_arret(depot):
    _unite_bloc4(depot)
    (depot / ".env").write_text("APP_MEMORY_DIR=user_sandboxes/memoire\n", encoding="utf-8")
    (depot / ".env").chmod(0o600)
    r = _harnais(depot, INSTALLE_SEPARE)
    assert r.returncode != 0 and "is inside the sandboxes folder" in r.stderr, r.stdout + r.stderr
    assert not [l for l in _trace(depot) if l.startswith("systemctl")], _trace(depot)


# Unités d'une version précédente : sandbox-dir demande d'abord le passage à un compte par service, rien n'est déplacé.
def test_dossier_des_bacs_apres_le_passage_a_un_compte_par_service(depot):
    _unite_bloc4(depot)
    (depot / "user_sandboxes/alice").mkdir(parents=True)
    r = _harnais(depot, f'cmd_sandbox_dir "{depot.parent}/bacs"')
    assert r.returncode != 0 and "sudo ./elpis service install first" in r.stderr, r.stdout + r.stderr
    assert (depot / "user_sandboxes/alice").is_dir() and not (depot.parent / "bacs").exists()


# sandbox-dir sous un compte par service : nouveau dossier, ou autre dossier de .env, sous un dossier fermé aux autres comptes : refus, rien n'est arrêté ni déplacé.
@pytest.mark.parametrize("cible,autre", [("ferme/bacs", ""), ("ouvert/bacs", "ferme/skills")])
def test_dossier_des_bacs_sous_un_dossier_ferme_refuse(depot, cible, autre):
    _unite(depot, "main", "elpis-main", "separes")
    (depot / "user_sandboxes/alice").mkdir(parents=True)
    ferme = depot.parent / "ferme"
    (ferme / "skills").mkdir(parents=True)
    ferme.chmod(0o700)
    r = _harnais(depot, f'cmd_sandbox_dir "{depot.parent / cible}"', APP_SKILLS_DIR=str(depot.parent / autre) if autre else "")
    assert r.returncode != 0 and f"{ferme} does not let the service accounts through" in r.stderr, r.stdout + r.stderr
    assert (depot / "user_sandboxes/alice").is_dir() and not (depot.parent / cible / "alice").exists()
    assert not [l for l in _trace(depot) if l.startswith("systemctl")], _trace(depot)


def test_config_deja_rangee_puis_fichier_remis_a_sa_place(depot):
    _unite_bloc4(depot)
    (depot / "config.json.bak").write_text("{}", encoding="utf-8")
    assert _harnais(depot, INSTALLE_SEPARE).returncode == 0
    conf = _sys(depot) / "etc/elpis/config"
    assert (conf / "config.json.bak").is_file() and not (depot / "config.json.bak").exists() and _mode(conf / "config.json.bak") == "600"
    inode = (conf / "config.json").stat().st_ino
    r = _harnais(depot, INSTALLE_SEPARE)
    assert r.returncode == 0 and "lien" not in r.stderr and (conf / "config.json").stat().st_ino == inode
    (depot / "config.json").unlink()
    (depot / "config.json").write_text('{"modifie": true}', encoding="utf-8")
    r = _harnais(depot, INSTALLE_SEPARE)
    assert r.returncode == 0, r.stdout + r.stderr
    assert "replaced its link (edited in place, it wins)" in r.stderr
    assert (depot / "config.json").is_symlink() and (conf / "config.json").read_text() == '{"modifie": true}'


def test_secret_de_session_garde_si_donne_par_l_environnement(depot):
    _unite_bloc4(depot)
    _etat(depot)
    assert _harnais(depot, INSTALLE_SEPARE, APP_SESSION_SECRET="s" * 48).returncode == 0
    assert (depot / "user_db/.session_secret").read_text(encoding="utf-8") == "x"


def test_config_jamais_deplacee_dans_un_lien(depot):
    _unite_bloc4(depot)
    conf, autre = _sys(depot) / "etc/elpis/config", depot.parent / "autre"
    conf.mkdir(parents=True)
    autre.mkdir()
    (conf / "config.json.bak").symlink_to(autre)
    (depot / "config.json.bak").write_text("{}", encoding="utf-8")
    r = _harnais(depot, INSTALLE_SEPARE)
    assert r.returncode == 0, r.stdout + r.stderr
    assert list(autre.iterdir()) == [] and not (conf / "config.json.bak").is_symlink() and _mode(conf / "config.json.bak") == "600"


FAUX_CONFIGURE = """import json, os, sys
with open(os.environ["JOURNAL"], "a", encoding="utf-8") as f:
    f.write(" ".join(sys.argv[1:]) + "\\n")
if os.environ.get("CODE"):
    sys.exit(int(os.environ["CODE"]))
print(json.dumps({"app.session_secret": "s" * 48, "app.encryption_key": "cle"}))
"""


def test_secrets_de_config_ecrits_par_root_sans_lien_suivi(depot):
    (depot / "deploy/configure.py").write_text(FAUX_CONFIGURE, encoding="utf-8")
    (depot / "config.json.bak").write_text('{"app": {"session_secret": "ancien"}}', encoding="utf-8")
    journal, cible = depot.parent / "journal", depot.parent / "cible"
    cible.write_text("hôte", encoding="utf-8")
    corps = (f'PY="{sys.executable}"; ACCOUNT_MODE=separes; DB_DIR="$ROOT/user_db"\n'
             'stash_secrets; echo "rc=$?"')
    talons = TALONS.replace('stash_secrets() { trace stash_secrets "$@"; }\n', "")
    # Sous la console (app_console), seul l'environnement construit passe : .env compris.
    (depot / ".env").write_text(f"JOURNAL={journal}\n", encoding="utf-8")
    (depot / ".env").chmod(0o600)
    r = _harnais(depot, corps, talons)
    assert "rc=0" in r.stdout, r.stderr
    db = depot / "user_db"
    assert {f: (db / f).read_text(encoding="utf-8") for f in (".session_secret", ".encryption_key")} == {
        ".session_secret": "s" * 48 + "\n", ".encryption_key": "cle\n"}
    assert _mode(db / ".encryption_key") == "600"
    # En deux temps : valeurs données sans être retirées, puis retirées une fois écrites et vérifiées par root.
    assert journal.read_text(encoding="utf-8").splitlines() == [
        "--ranger-secrets --sortie - --garder",
        "--ranger-secrets --retirer app.session_secret app.encryption_key"]
    assert any(l.startswith("runuser -u elpis-admin -- ") for l in _trace(depot)) and not (depot / "config.json.bak").exists()
    (db / ".encryption_key").unlink()
    (db / ".encryption_key").symlink_to(cible)
    journal.unlink()
    r = _harnais(depot, corps, talons)
    assert "rc=1" in r.stdout and "secrets left in config.json" in r.stderr and not journal.exists()
    assert cible.read_text(encoding="utf-8") == "hôte"
    (db / ".encryption_key").unlink()
    (depot / ".env").write_text(f"JOURNAL={journal}\nCODE=2\n", encoding="utf-8")
    r = _harnais(depot, corps, talons)
    assert "rc=1" in r.stdout and "code 2" in r.stderr and not (db / ".encryption_key").exists()


def test_lien_de_config_illisible_message_clair(depot):
    (depot / "config.json").unlink()
    (depot / "config.json").symlink_to(depot.parent / "absent/config.json")
    r = _harnais(depot, "load_instance", talons="")
    assert r.returncode != 0 and "config.json is unreadable for this account" in r.stderr and "elpis-donnees" in r.stderr


def test_dossier_ferme_premier_dossier_sans_traversee(tmp_path):
    ferme = tmp_path / "ferme"
    (ferme / "ouvert").mkdir(parents=True)
    ferme.chmod(0o700)
    (ferme / "ouvert").chmod(0o755)
    try:
        r = _harnais_simple(f'closed_directory "{ferme}/ouvert"; echo "rc=$?"; closed_directory /usr/bin; echo "rc=$?"')
    finally:
        ferme.chmod(0o755)
    assert r.stdout.splitlines() == [str(ferme), "rc=0", "rc=1"]


def _harnais_simple(corps: str) -> subprocess.CompletedProcess:
    texte = (REPO / "elpis").read_text(encoding="utf-8").splitlines()
    noms = [m[1] for l in texte if (m := re.match(r"^([a-z_]+)\(\) \{", l))]
    sortie = []
    for nom in noms:
        debut = next(i for i, l in enumerate(texte) if l.startswith(f"{nom}() {{"))
        fin = debut if texte[debut].rstrip().endswith("}") and texte[debut].count("{") == texte[debut].count("}") \
            else next(i for i in range(debut + 1, len(texte)) if texte[i] == "}")
        sortie.extend(texte[debut:fin + 1])
    # Script par l'entrée standard : toutes les fonctions dépassent la taille permise d'un argument (128 Kio).
    return subprocess.run(["bash", "-s"], input="set -uo pipefail\n" + "\n".join(sortie) + "\n" + corps, capture_output=True,
                          text=True, timeout=60, env={"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "LANG": "C.UTF-8"})


@pytest.mark.parametrize("comptes,membres,primaire,attendu", [
    ("elpis-main elpis-admin", "elpis-admin,elpis-main", "", 0),
    ("elpis-main elpis-admin", "elpis-admin,elpis-main,intrus", "", 1),
    ("elpis-main elpis-admin", "elpis-main", "intrus", 1),
    ("seul", "", "", 0),
])
def test_groupe_propre_a_plusieurs_comptes(depot, comptes, membres, primaire, attendu):
    etc = _sys(depot) / "etc"
    with (etc / "group").open("a", encoding="utf-8") as f:
        f.write(f"elpis-cle:x:984:{membres}\n")
    if primaire:
        with (etc / "passwd").open("a", encoding="utf-8") as f:
            f.write(f"{primaire}:x:1500:984::/nonexistent:/usr/sbin/nologin\n")
    r = _harnais(depot, f'group_exclusive elpis-cle "{comptes}"; echo "rc=$?"')
    assert f"rc={attendu}" in r.stdout, r.stdout + r.stderr


def _unite(depot: Path, service: str, compte: str, mode: str | None) -> None:
    ligne = f'Environment="ELPIS_COMPTES={mode}"\n' if mode else ""
    (_sys(depot) / f"etc/systemd/system/elpis-{service}.service").write_text(f"[Service]\nUser={compte}\n{ligne}", encoding="utf-8")


def test_comptes_et_mode_des_unites_installees(depot):
    r = _harnais(depot, 'echo "[$(service_accounts)] [$(installed_mode)]"')
    assert "[] []" in r.stdout
    for s in ("main", "admin", "toolhost"):
        _unite(depot, s, f"elpis-{s}", "separes")
    r = _harnais(depot, 'echo "[$(service_accounts)] [$(installed_mode)]"')
    assert "[elpis-main elpis-admin elpis-toolhost] [separes]" in r.stdout
    _unite_bloc4(depot)
    r = _harnais(depot, 'echo "[$(installed_mode)] [$(service_accounts)]"')
    assert f"[legacy] [{MOI}" in r.stdout


@pytest.mark.parametrize("mode,niveau,texte,bad", [
    ("separes", "[ ok  ]", "service accounts: one per service (elpis-main, elpis-admin, elpis-toolhost)", None),
    ("unique", "[warn ]", "a single account (units from an earlier version): sudo ./elpis service install", 1),
])
def test_doctor_mode_des_comptes(depot, mode, niveau, texte, bad):
    _unite(depot, "main", "elpis-main" if mode == "separes" else MOI, mode)
    r = _harnais(depot, 'core_cmd() { :; }; bad=0; doctor_accounts; echo "bad=$bad"', talons="")
    sortie = r.stdout + r.stderr
    assert any(niveau in l and texte in l for l in sortie.splitlines()), sortie
    if bad is not None:
        assert f"bad={bad}" in r.stdout
    else:
        assert "permissions: " in r.stderr and "expected 2771 root elpis-donnees" in r.stderr


def test_doctor_unites_d_une_version_precedente_dossier_ferme(depot):
    _unite(depot, "main", MOI, "repli")
    depot.parent.chmod(0o700)
    r = _harnais(depot, 'core_cmd() { :; }; bad=0; doctor_accounts; echo "bad=$bad"', talons="")
    assert "/opt/elpis" in r.stdout + r.stderr and "bad=1" in r.stdout, r.stdout + r.stderr


# Dossiers de .env hors du dépôt et des données : chaque dossier existant au-dessus, jusqu'à « / » ou à un autre dossier de .env (ici celui de la base) ;
# ni le dossier lui-même, ni un dossier absent, ni un dossier ouvert au groupe des données.
def test_dossier_env_ferme_dossiers_au_dessus(depot):
    hors = depot.parent / "hors"
    (hors / "prive/bacs").mkdir(parents=True)
    (hors / "prive/bacs").chmod(0o750)
    env = {"APP_SANDBOX_DIR": f"{hors}/prive/bacs", "APP_DB_PATH": f"{hors}/app.db", "APP_SKILLS_DIR": f"{hors}/absent/skills"}
    corps = 'DATA_GROUP="$(id -gn)"; r="$(closed_env_directory)"; echo "rc=$? [$r]"'
    assert "rc=1 []" in _harnais(depot, corps, talons="", **env).stdout
    (hors / "prive").chmod(0o750)
    assert "rc=1 []" in _harnais(depot, corps, talons="", **env).stdout
    (hors / "prive").chmod(0o700)
    r = _harnais(depot, corps, talons="", **env)
    assert f"rc=0 [{hors}/prive]" in r.stdout, r.stdout + r.stderr


# Doctor sous un compte par service : dossier de .env sous un dossier fermé, un problème ; groupe des données pas encore pris par la session : vérifications sautées, sans compter.
def test_doctor_dossier_de_l_env_ferme_et_session_sans_le_groupe(depot):
    _unite(depot, "main", "elpis-main", "separes")
    ferme = depot.parent / "ferme"
    (ferme / "bacs").mkdir(parents=True)

    def doctor(session: str) -> tuple[str, int]:
        talon = 'id() { case "${1:-}" in -nG) echo "$MOI elpis-donnees" ;; -Gn) echo "$MOI ' + session + '" ;; *) command id "$@" ;; esac; }\n'
        r = _harnais(depot, talon + 'core_cmd() { :; }; bad=0; doctor_accounts; echo "bad=$bad"', talons="",
                     APP_SANDBOX_DIR=f"{ferme}/bacs")
        return r.stdout + r.stderr, int(re.search(r"bad=(\d+)", r.stdout).group(1))

    sortie, bad = doctor("elpis-donnees")
    sortie_sans, bad_sans = doctor("")
    assert "not yet taken by this session" in sortie_sans and "not yet taken" not in sortie and bad_sans == bad, sortie_sans
    ferme.chmod(0o700)
    sortie_ferme, bad_ferme = doctor("elpis-donnees")
    assert f"folder {ferme} closed to the service accounts" in sortie_ferme and bad_ferme == bad + 1, sortie_ferme


# config.json, lien dans un dossier que ce compte n'ouvre pas : sous un compte par service, sauté (sudo ./elpis doctor le vérifie) ; sans unités,
# ou fichier absent d'un dossier ouvert, un problème.
@pytest.mark.skipif(os.geteuid() == 0, reason="root lit un dossier 0000")
@pytest.mark.parametrize("mode,dossier,niveau,bad", [("separes", 0o000, "[elpis]", 0), ("", 0o000, "[warn ]", 1), ("separes", 0o755, "[warn ]", 1)])
def test_doctor_config_illisible_pour_ce_compte(depot, mode, dossier, niveau, bad):
    conf = depot.parent / "conf"
    conf.mkdir()
    (depot / "config.json").unlink()
    (depot / "config.json").symlink_to(conf / "config.json")
    conf.chmod(dossier)
    try:
        r = _harnais(depot, f'ACCOUNT_MODE={mode}\ncheck() {{ echo "check $1"; }}; bad=0; doctor_config; echo "bad=$bad"', talons="")
    finally:
        conf.chmod(0o755)
    sortie = r.stdout + r.stderr
    assert any(niveau in l and "config.json: " in l for l in sortie.splitlines()) and f"bad={bad}" in r.stdout, sortie


def test_doctor_cles_du_mode_separe(depot):
    for s in ("main", "admin", "toolhost"):
        _unite(depot, s, f"elpis-{s}", "separes")
    etc = _sys(depot) / "etc/elpis"
    etc.mkdir()
    for nom in ("audit.key", "vault.key"):
        (etc / nom).write_text("k" * 64, encoding="utf-8")
        (etc / nom).chmod(0o440)
    talons = ('account_can_read() { echo "lit $1 $2" >> "$SYS_PREFIX/lus"; return 0; }\n'
              'group_exclusive() { echo "propre $1 [$2]" >> "$SYS_PREFIX/lus"; return 0; }\nvault_core() { :; }\n'
              f'stat() {{ case "$*" in *" -- "*.key) echo "440 root {GROUPE}" ;; *) command stat "$@" ;; esac; }}')
    r = _harnais(depot, 'bad=0; doctor_audit_key "elpis-main elpis-admin elpis-toolhost" syslog; doctor_vault; echo "bad=$bad"',
                 talons=talons)
    vus = (_sys(depot) / "lus").read_text(encoding="utf-8").splitlines()
    assert f"propre {GROUPE} [elpis-main elpis-admin elpis-toolhost syslog]" in vus
    assert f"propre {GROUPE} [elpis-main elpis-admin]" in vus
    for c in ("elpis-main", "elpis-admin", "elpis-toolhost"):
        assert f"lit {c} {etc}/audit.key" in vus
    assert f"lit elpis-toolhost {etc}/vault.key" not in vus and f"lit elpis-admin {etc}/vault.key" in vus
    assert "bad=0" in r.stdout, r.stdout + r.stderr


def test_doctor_sauvegardes_privees_au_mode_seul(depot):
    _unite(depot, "main", "elpis-main", "separes")
    corps = 'core_cmd() { :; }; bad=0; doctor_accounts; echo "bad=$bad"'
    (depot / "backups").mkdir()
    (depot / "backups").chmod(0o700)
    r = _harnais(depot, corps, talons="")
    assert f"{depot}/backups" not in r.stderr, r.stderr
    (depot / "backups").chmod(0o2770)
    (depot / "user_sandboxes").mkdir()
    (depot / "user_sandboxes").chmod(0o2770)
    r = _harnais(depot, corps, talons="")
    assert f"permissions: {depot}/backups is 2770 " in r.stderr and "(expected 700: sudo ./elpis service install)" in r.stderr
    assert f"permissions: {depot}/user_sandboxes is 2770 " in r.stderr and "(expected 2750 elpis-toolhost elpis-donnees" in r.stderr


def test_vault_core_sous_la_console_en_mode_separe(depot):
    _unite(depot, "main", "elpis-main", "separes")
    talons = ('id() { [ "$*" = -u ] && echo 0 || command id "$@"; }\nsetsid() { [ "$1" = -w ] && shift; "$@"; }\n'
              'runuser() { echo "runuser $*"; env | grep -E "^(ELPIS_GROUPE_DONNEES|USER|APP_SANDBOX_DIR)=" | sort; }')
    r = _harnais(depot, 'NODE=/bin/node; vault_core vault status', talons=talons)
    lignes = r.stdout.splitlines()
    assert lignes[0] == f"runuser -u elpis-admin -- /bin/node {depot}/apps/core/dist/exploitation.mjs vault status", r.stderr
    assert {"ELPIS_GROUPE_DONNEES=elpis-donnees", "USER=elpis-admin", f"APP_SANDBOX_DIR={depot}/user_sandboxes"} <= set(lignes)


def test_audit_setup_du_mode_separe(depot, tmp_path):
    for s in ("main", "admin", "toolhost"):
        _unite(depot, s, f"elpis-{s}", "separes")
    audit = _sys(depot) / "var/lib/elpis/audit"
    audit.mkdir(parents=True)
    (audit / "audit-2026-01-01.jsonl").write_text("{}\n", encoding="utf-8")
    (audit / "audit-2026-01-01.jsonl").chmod(0o640)
    faux = tmp_path / "bin"
    faux.mkdir()
    _executable(faux / "id", '#!/bin/bash\n[ "$*" = "-u elpis-main" ] && { echo 999; exit 0; }\nexec /usr/bin/id "$@"\n')
    r = subprocess.run(["bash", str(depot / "elpis"), "audit", "setup"], capture_output=True, text=True, timeout=60,
                       env=_env(depot, PATH=f"{faux}:{os.environ.get('PATH', '/usr/bin:/bin')}"), cwd=str(depot),
                       stdin=subprocess.DEVNULL)
    assert r.returncode == 0, r.stdout + r.stderr
    assert "Security log in place (one account per service)." in r.stdout
    s = _sys(depot)
    assert {p: _mode(s / p) for p in ("var/lib/elpis/audit", "var/log/elpis", "etc/elpis", "etc/elpis/audit.key",
                                      "var/lib/elpis/audit/audit-2026-01-01.jsonl")} == {
        "var/lib/elpis/audit": "2770", "var/log/elpis": "2770", "etc/elpis": "751", "etc/elpis/audit.key": "440",
        "var/lib/elpis/audit/audit-2026-01-01.jsonl": "660"}


def _apercu(depot: Path, **env: str) -> subprocess.CompletedProcess:
    node = _executable(depot / "faux-node", '#!/bin/sh\n[ "$1" = -v ] && { echo v24.21.0; exit 0; }\nexit 0\n')
    e = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "HOME": str(depot), "LANG": "C.UTF-8", "ELPIS_USER": MOI,
         "ELPIS_NODE": str(node), **env}
    return subprocess.run(["bash", str(depot / "elpis"), "service", "print"], env={k: v for k, v in e.items() if v != ""},
                          capture_output=True, text=True, timeout=120, cwd=str(depot), stdin=subprocess.DEVNULL)


def _unites(depot: Path, **env: str) -> dict[str, str]:
    r = _apercu(depot, **env)
    assert r.returncode == 0, r.stderr
    return {m[1]: m[2] for m in re.finditer(r"^### (\S+)\n(.*?)(?=^### |\Z)", r.stdout, re.S | re.M)}


def test_unites_du_mode_separe(depot):
    u = _unites(depot)
    for s in ("main", "admin", "toolhost"):
        lignes = u[f"elpis-{s}.service"].splitlines()
        assert f"User=elpis-{s}" in lignes and f"UMask={'0027' if s == 'toolhost' else '0007'}" in lignes, s
        assert ('Environment="ELPIS_GROUPE_CLE=elpis-cle"' in lignes) is (s != "toolhost"), s
        assert 'Environment="ELPIS_COMPTES=separes"' in lignes and 'Environment="ELPIS_GROUPE_DONNEES=elpis-donnees"' in lignes
        assert ("SupplementaryGroups=docker" in lignes) is (s == "toolhost" and DOCKER), s
    for s in ("main", "admin"):
        lignes = u[f"elpis-{s}.service"].splitlines()
        assert "ReadWritePaths=/run/elpis" in lignes, s
        for d in ("user_db", "logs", "user_skins", "user_skills"):
            assert f"ReadWritePaths=-{depot}/{d}" in lignes, (s, d)
        for d in ("apps/core/systems", "apps/core/skills", "system_prompts", "skills"):
            assert not any(l.startswith(f"ReadWritePaths=-{depot}/{d}") for l in lignes), (s, d)
        assert not any(l.startswith(f"ReadWritePaths=-{depot}/user_sandboxes") for l in lignes), s
        assert [l for l in lignes if l.startswith("ReadOnlyPaths=")] == [
            f"ReadOnlyPaths=-{depot}/user_db/file_history", f"ReadOnlyPaths=-{depot}/user_sandboxes/.office-cache"], s
        assert f"ReadWritePaths=-{depot}/backups" not in lignes, s
        assert ("ReadWritePaths=-/etc/elpis/config" in lignes) is (s == "admin"), s
        assert not any(l in (f"ReadWritePaths={depot}", f"ReadWritePaths=-{depot}") for l in lignes), s
    assert u["tmpfiles.d/elpis.conf"].strip().splitlines()[-1] == "d /run/elpis 2770 root elpis-donnees -"
    assert f"InaccessiblePaths=-{depot}/user_db/.session_secret -{depot}/user_db/.encryption_key" \
        in u["elpis-toolhost.service"].splitlines()
    assert [s for s in ("main", "admin", "toolhost")
            if f"InaccessiblePaths=-{depot}/user_db/memoire" in u[f"elpis-{s}.service"].splitlines()] == ["toolhost"]


def test_moved_memory_closed_to_the_tool_host_unless_it_holds_its_folders(depot):
    for memory, closed in ((f"{depot.parent}/memory", True), (f"{depot.parent}/data", False)):
        u = _unites(depot, APP_MEMORY_DIR=memory, APP_SANDBOX_DIR=f"{depot.parent}/data/sandboxes")
        assert (f"InaccessiblePaths=-{memory}" in u["elpis-toolhost.service"].splitlines()) is closed, memory


def test_navigateurs_des_bacs_donnes_a_l_hote_d_outils(depot):
    (depot / "services/browser/node_modules").mkdir(parents=True)
    u = _unites(depot, PLAYWRIGHT_BROWSERS_PATH="/srv/navigateurs")
    assert 'Environment="PLAYWRIGHT_BROWSERS_PATH=/srv/navigateurs"' in u["elpis-toolhost.service"].splitlines()
    assert "PLAYWRIGHT" not in u["elpis-main.service"]


def _cache_playwright(depot: Path) -> Path:
    """Service navigateur installé, cache de Playwright dans la maison de l'opérateur (programme 0700, marqueur 0600)."""
    (depot / "services/browser/node_modules").mkdir(parents=True)
    maison = depot.parent / "maison"
    cache = maison / ".cache/ms-playwright"
    shell = cache / "chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell"
    shell.parent.mkdir(parents=True)
    _executable(shell, "#!/bin/sh\n").chmod(0o700)
    (cache / "chromium_headless_shell-1255/INSTALLATION_COMPLETE").write_text("", encoding="utf-8")
    (cache / "chromium_headless_shell-1255/INSTALLATION_COMPLETE").chmod(0o600)
    (cache / ".links").mkdir()
    passwd = _sys(depot) / "etc/passwd"
    passwd.write_text(passwd.read_text(encoding="utf-8").replace(f"/nonexistent-{MOI}", str(maison)), encoding="utf-8")
    return cache


def test_navigateurs_hors_de_portee_copies_pour_l_hote_d_outils(depot):
    _unite_bloc4(depot)
    cache = _cache_playwright(depot)
    copie = _sys(depot) / "var/lib/elpis-toolhost/ms-playwright"
    corps = INSTALLE_SEPARE + '\necho "nav=$(_browsers "$MOI")"'
    r = _harnais(depot, corps, FAUX_REFUS=str(cache))
    assert r.returncode == 0, r.stdout + r.stderr
    assert f"render separes {MOI}" in _trace(depot) and f"nav={copie}" in r.stdout
    assert f"Playwright browsers copied to {copie}" in r.stdout
    shell = "chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell"
    marqueur = "chromium_headless_shell-1255/INSTALLATION_COMPLETE"
    assert {p: _mode(copie / p) for p in (".", ".links", "chromium_headless_shell-1255", shell, marqueur)} == {
        ".": "755", ".links": "755", "chromium_headless_shell-1255": "755", shell: "755", marqueur: "644"}
    assert any(l.startswith("chown -R elpis-toolhost:elpis-donnees -- ") for l in _trace(depot))
    assert not [p for p in (_sys(depot) / "var/lib").iterdir() if p.name.startswith(".")]
    avant = (copie / shell).stat().st_ctime_ns
    r = _harnais(depot, corps, FAUX_REFUS=str(cache))
    assert "copied" not in r.stdout and f"nav={copie}" in r.stdout and (copie / shell).stat().st_ctime_ns == avant
    (cache / "ffmpeg-1011").mkdir()
    r = _harnais(depot, corps, FAUX_REFUS=str(cache))
    assert "copied" in r.stdout and (copie / "ffmpeg-1011").is_dir() and (copie / shell).is_file()
    r = _harnais(depot, corps)
    assert f"nav={cache}" in r.stdout and "copied" not in r.stdout
    r = _harnais(depot, corps, FAUX_REFUS=str(cache), PLAYWRIGHT_BROWSERS_PATH=str(cache))
    assert r.returncode == 0 and f"nav={cache}" in r.stdout and "copied" not in r.stdout
    assert f"PLAYWRIGHT_BROWSERS_PATH ({cache}) is out of reach of elpis-toolhost" in r.stderr


def test_dossiers_d_etat_acceptes_ou_refuses_pour_root(depot):
    hors, maison, srv = depot.parent / "hors", depot.parent / "maison", depot.parent / "srv"
    for d in (hors, maison, srv, _sys(depot) / "etc/elpis/config"):
        d.mkdir(parents=True)
    (depot.parent / "lien").symlink_to(hors)
    passwd = _sys(depot) / "etc/passwd"
    passwd.write_text(passwd.read_text(encoding="utf-8").replace(f"/nonexistent-{MOI}", str(maison)), encoding="utf-8")
    # D'après le seul chemin (rien n'est lu sur le disque) : chemin_etat_sur.
    attendus = {f"{depot}": "non", f"{depot}/deploy": "non", f"{depot}/user_db/memoire": "oui", f"{depot}/logs": "oui",
                f"{depot.parent}": "non", "/": "non", f"{maison}": "non", f"{_sys(depot)}/etc/elpis/config": "non",
                f"{depot}/user_db/../deploy": "non", f"{depot.parent}/lien": "oui", f"{hors}": "oui",
                f"{depot.parent}/absent": "oui", f"{srv}": "oui"}
    corps = ("".join(f'state_path_is_safe "{c}" && echo "oui {c}" || echo "non {c}"\n' for c in attendus)
             + f'state_path_is_safe "{depot}/deploy" || true')
    r = _harnais(depot, corps)
    assert {l.split(" ", 1)[1]: l.split(" ", 1)[0] for l in r.stdout.splitlines() if l[:4] in ("oui ", "non ")} == attendus
    assert r.stderr.count(f"Folder {depot}/deploy refused (inside the repository") == 1, r.stderr
    # Sur le disque, au moment même (deploy/droits.py) : lien et dossier absent hors du dépôt refusés, l'ancien dossier MCP voisin compris.
    corps = "".join(f'data_directory "{c}" 2770 "" && echo "oui {c}" || echo "non {c}"\n'
                    for c in (f"{depot.parent}/lien", f"{depot.parent}/absent", f"{depot.parent}/mcp_custom_servers"))
    r = _harnais(depot, corps)
    assert [l for l in r.stdout.splitlines() if l[:4] in ("oui ", "non ")] == [
        f"non {depot.parent}/lien", f"non {depot.parent}/absent", f"non {depot.parent}/mcp_custom_servers"], r.stderr
    assert not (depot.parent / "mcp_custom_servers").exists() and not (depot.parent / "absent").exists()


def test_ecritures_des_unites_sans_dossier_refuse(depot):
    corps = ('SANDBOX_DIR="$ROOT/user_sandboxes"; CHART_DIR="$ROOT/user_db/run/charts"\n'
             '_service_write_paths main "$(printf \'main admin\\t%s\' "$ROOT/deploy")"')
    lignes = _harnais(depot, corps).stdout.splitlines()
    assert f"ReadWritePaths=-{depot}/user_db" in lignes and not any(f"{depot}/deploy" in l for l in lignes), lignes
    assert not any("user_sandboxes" in l for l in lignes), lignes


def test_chemins_de_config_hors_des_dossiers_surs_sans_effet_sous_root(depot):
    _unite_bloc4(depot)
    _etat(depot)
    victime = depot.parent / "victime"
    victime.mkdir()
    victime.chmod(0o755)
    (victime / "f").write_text("v", encoding="utf-8")
    (victime / "f").chmod(0o644)
    (victime / ".encryption_key").symlink_to(depot.parent / "cible")
    avant = {d: _mode(d) for d in (depot / "deploy", depot / "deploy/node", victime, victime / "f")}
    # Chemins de config.json : ni droits ni écritures sous un compte par service (seuls .env et les défauts comptent).
    (depot / "config.json").write_text(json.dumps({"mcp": {"servers_dir": str(victime)}, "skins": {"dir": f"{depot}/deploy"},
                                                   "office_preview": {"cache_dir": str(victime)}}), encoding="utf-8")
    rendu = ('_render_units() { trace render "$ACCOUNT_MODE" "$2"; separate_paths; UNITS_WANTS=(); DB_DIR="$ROOT/user_db"\n'
             '    WRITE_PATHS="$(_paths_outside_repo "$DB_DIR")"\n'
             """    printf '[Service]\nUser=elpis-main\nEnvironment="ELPIS_COMPTES=separes"\n' > "$SYS_PREFIX/etc/systemd/system/elpis-main.service"; }\n""")
    r = _harnais(depot, INSTALLE_SEPARE.replace("cmd_service install", rendu + "cmd_service install"))
    assert r.returncode == 0, r.stdout + r.stderr
    assert {d: _mode(d) for d in avant} == avant
    assert (depot.parent / "cible").read_text(encoding="utf-8") == "secret de l'hôte" and not (victime / ".session_secret").exists()
    assert str(victime) not in r.stderr and not (depot.parent / "mcp_custom_servers").exists()


def test_retrait_des_services_rend_les_dossiers_d_etat(depot):
    _unite_bloc4(depot)
    _etat(depot)
    assert _harnais(depot, INSTALLE_SEPARE).returncode == 0
    r = _harnais(depot, 'MOI="$MOI"\ncmd_service remove')
    assert r.returncode == 0, r.stdout + r.stderr
    attendus = {"user_db": "700", "user_db/.session_secret": "600",
                "user_sandboxes": "700", "user_sandboxes/alice": "750", "user_sandboxes/alice/.elpis-agent": "1707",
                "user_sandboxes/alice/work/projet/f": "600", "logs": "700", "user_db/run/chat_runs": "700"}
    assert {p: _mode(depot / p) for p in attendus} == attendus
    conf = _sys(depot) / "etc/elpis/config"
    assert (depot / "config.json").is_symlink() and _mode(conf) == "700" and _mode(conf / "config.json") == "600"



# poser_droits tracé : l'ordre des étapes de root se lit dans la trace.
TRACE_DROITS = ('eval "$(declare -f apply_permissions | sed \'1s/^apply_permissions/poser_droits_vrai/\')"\n'
                'apply_permissions() { trace droits "$@"; poser_droits_vrai "$@"; }\n')


def test_installeur_garde_les_dossiers_d_etat_sous_des_unites_separees(tmp_path):
    unites, faux, racine = tmp_path / "unites", tmp_path / "bin", tmp_path / "elpis"
    for d in (unites, faux, racine / "user_db/run", racine / "logs", racine / "user_skins", racine / "user_sandboxes/alice/work",
              racine / "apps/core"):
        d.mkdir(parents=True)
    _executable(faux / "chown", '#!/bin/sh\nprintf \'%s\\n\' "$*" >> "$JOURNAL"\n')
    texte = (REPO / "install.sh").read_text(encoding="utf-8").replace("/etc/systemd/system", str(unites)).splitlines()
    sortie = []
    for nom in ("separate_units_installed", "chown_repo"):
        debut = next(i for i, l in enumerate(texte) if l.startswith(f"{nom}() {{"))
        fin = debut if texte[debut].rstrip().endswith("}") else next(i for i in range(debut + 1, len(texte)) if texte[i] == "}")
        sortie.extend(texte[debut:fin + 1])
    journal = tmp_path / "journal"
    env = {"PATH": f"{faux}:{os.environ.get('PATH', '/usr/bin:/bin')}", "JOURNAL": str(journal)}
    lancer = lambda: subprocess.run(["bash", "-c", "\n".join(sortie) + f'\nROOT="{racine}"; DATA_DIR="$ROOT"; APP_USER="{MOI}"; chown_repo'],  # noqa: E731
                                    env=env, capture_output=True, text=True, timeout=60)
    lancer()
    vus = journal.read_text(encoding="utf-8")
    assert f"-h {MOI}: " in vus and f"{racine}/user_db/run" in vus and f"{MOI}: {racine}/user_sandboxes" in vus
    journal.unlink()
    (unites / "elpis-main.service").write_text('[Service]\nEnvironment="ELPIS_COMPTES=separes"\n', encoding="utf-8")
    lancer()
    vus = journal.read_text(encoding="utf-8")
    assert f"-h {MOI} " in vus and f"{racine}/apps/core" in vus and f"{MOI}:" not in vus
    assert not any(d in vus for d in ("/user_db", "/logs", "/user_skins", "/user_sandboxes")), vus


def test_sauvegarde_et_mise_a_jour_sous_root_en_mode_separe(depot):
    _unite(depot, "main", "elpis-main", "separes")
    talons = TALONS + """
need_ops() { :; }
app_console() { echo "console $*" >&2; printf 'ARCHIVE'; return 3; }
"""
    r = _harnais(depot, "cmd_backup full", talons=talons, FAUX_UID="1000")
    assert r.returncode != 0 and "run sudo ./elpis backup full" in r.stderr and "console " not in r.stderr
    r = _harnais(depot, 'cmd_backup full; echo "rc=$?"', talons=talons)
    assert "rc=3" in r.stdout, r.stderr
    assert f"console --raw --env ELPIS_SAUVEGARDE_SUR_SORTIE=1 /bin/true {depot}/apps/core/dist/exploitation.mjs backup full" in r.stderr
    archive = next((depot / "backups").glob("backup_full_*_incomplete.zip"))
    assert archive.read_bytes() == b"ARCHIVE" and _mode(archive) == "600" and _mode(depot / "backups") == "700"
    assert f"chown -- {MOI}:{GROUPE} {depot}/backups/." in "\n".join(_trace(depot))
    r = _harnais(depot, "cmd_backup full --dest /tmp", talons=talons)
    assert r.returncode != 0 and "--dest refused" in r.stderr
    maj = TALONS + 'git() { case "$*" in *pull*) return 1 ;; esac; }\nsudo() { echo "sudo $*"; }\nload_runtime() { :; }\n'
    r = _harnais(depot, "cmd_upgrade", talons=maj, FAUX_UID="1000")
    assert f"sudo {depot}/elpis backup full" in r.stdout and "core " not in r.stdout, r.stdout + r.stderr
    r = _harnais(depot, "cmd_upgrade", talons=maj + 'as_root() { echo "root $*"; }\nas_owner() { "$@"; }\n')
    assert f"root {depot}/elpis backup full" in r.stdout and "sudo " not in r.stdout, r.stdout + r.stderr


def test_compte_de_service_existant_hors_comptes_systeme_refuse(depot):
    _unite_bloc4(depot)
    passwd = _sys(depot) / "etc/passwd"
    passwd.write_text(passwd.read_text(encoding="utf-8") + "elpis-admin:x:1500:1500::/srv/admin:/bin/bash\n", encoding="utf-8")
    r = _harnais(depot, INSTALLE_SEPARE)
    assert r.returncode != 0 and "elpis-admin already exists but is not a system account without a shell" in r.stderr
    assert not [l for l in _trace(depot) if l.startswith("render")]


def test_apercu_des_unites_la_ou_l_installation_refuserait(depot):
    depot.parent.chmod(0o700)
    r = _apercu(depot)
    assert r.returncode == 0 and "/elpis service install will refuse" in r.stderr and "User=elpis-main" in r.stdout, r.stdout + r.stderr


def _droits(*args: str, entree: str | None = None) -> subprocess.CompletedProcess:
    return subprocess.run([sys.executable, "-I", str(REPO / "deploy/droits.py"), *args], capture_output=True, text=True,
                          timeout=60, input=entree)


@pytest.mark.parametrize("spec,mode,dossier,attendu", [
    ("g+rwX,o-rwx", 0o600, False, 0o660), ("g+rwX,o-rwx", 0o755, False, 0o770), ("g+rwXs,o-rwx", 0o700, True, 0o2770),
    ("g+rwX", 0o644, False, 0o664), ("u+rwX,g+rX,g-w,o-rwx", 0o664, False, 0o640), ("0640", 0o777, False, 0o640),
    ("-", 0o600, False, 0o600), ("g+s", 0o644, False, 0o644),
])
def test_droits_modes_symboliques(spec, mode, dossier, attendu):
    sys.path.insert(0, str(REPO / "deploy"))
    try:
        import droits
    finally:
        sys.path.pop(0)
    assert droits.modes(spec, mode, dossier) == attendu


def test_droits_sans_lien_suivi_ni_lien_physique_ni_sauf(tmp_path):
    d = tmp_path / "d"
    (d / "sous/work").mkdir(parents=True)
    (d / "f").write_text("f", encoding="utf-8")
    (d / "f").chmod(0o600)
    (d / "sous/work/w").write_text("w", encoding="utf-8")
    (d / "sous/work/w").chmod(0o600)
    cible = tmp_path / "cible"
    cible.write_text("c", encoding="utf-8")
    cible.chmod(0o600)
    (d / "lien").symlink_to(cible)
    (d / "double").write_text("x", encoding="utf-8")
    (d / "double").chmod(0o600)
    os.link(d / "double", tmp_path / "double2")
    r = _droits("arbre", str(d), GROUPE, "g+rwX,o-rwx", "g+rwXs,o-rwx", "--sauf", "work")
    assert r.returncode == 1 and "several hard links" in r.stderr
    assert {p: _mode(d / p) for p in ("f", "sous", "sous/work", "sous/work/w", "double")} == {
        "f": "660", "sous": "2770", "sous/work": _mode(d / "sous/work"), "sous/work/w": "600", "double": "600"}
    assert _mode(cible) == "600"
    avant = (d / "f").stat().st_ctime_ns
    os.unlink(tmp_path / "double2")
    assert _droits("arbre", str(d), GROUPE, "g+rwX,o-rwx", "g+rwXs,o-rwx", "--sauf", "work").returncode == 0
    assert (d / "f").stat().st_ctime_ns == avant



@pytest.mark.parametrize("mode,membres,cede", [(0o755, [], True), (0o775, [], True), (0o775, ["autre"], False), (0o777, [], False)])
def test_dossier_de_root_cede_sous_un_parent_du_seul_compte(tmp_path, monkeypatch, capfd, mode, membres, cede):
    sys.path.insert(0, str(REPO / "deploy"))
    try:
        import droits
    finally:
        sys.path.pop(0)
    parent = tmp_path / "depot"
    (parent / "user_db/run").mkdir(parents=True)
    parent.chmod(mode)
    moi, vrai = droits.pwd.getpwnam(MOI), droits.pwd.getpwuid
    # Rôle de root simulé : user_db « à root », groupe du dépôt privé à ce compte, sauf MEMBRES.
    monkeypatch.setattr(droits, "IS_ROOT", True)
    monkeypatch.setattr(droits.pwd, "getpwuid", lambda uid: vrai(0) if uid == moi.pw_uid else vrai(uid))
    monkeypatch.setattr(droits.pwd, "getpwall", lambda: [moi])
    monkeypatch.setattr(droits.grp, "getgrgid", lambda gid: droits.grp.struct_group((MOI, "x", gid, membres)))
    try:
        assert droits.folder([str(parent / "user_db"), "00700", MOI, GROUPE]) is cede
    finally:
        parent.chmod(0o755)
    assert (_mode(parent / "user_db") == "700") is cede
    assert ("refused" in capfd.readouterr().err) is not cede


def test_cle_rendue_par_inode_et_jamais_sur_plusieurs_liens(tmp_path, monkeypatch, capfd):
    sys.path.insert(0, str(REPO / "deploy"))
    try:
        import droits
    finally:
        sys.path.pop(0)
    db, cle = tmp_path / "db", b"cle-en-service\n"
    db.mkdir()
    vrai = os.replace

    # Un compte qui écrit le dossier remet son propre fichier, de même contenu et ouvert à tous, juste après le renommage.
    def echange(src, dst, *, src_dir_fd=None, dst_dir_fd=None):
        vrai(src, dst, src_dir_fd=src_dir_fd, dst_dir_fd=dst_dir_fd)
        (db / "autre").write_bytes(cle)
        (db / "autre").chmod(0o666)
        vrai(db / "autre", db / dst)

    monkeypatch.setattr(droits.os, "replace", echange)
    assert droits._place_plain(str(db / ".encryption_key"), cle, "-", "-", 0o600, "encryption.key") is False
    assert "replaced by another file right after writing" in capfd.readouterr().err
    monkeypatch.setattr(droits.os, "replace", vrai)
    (db / ".encryption_key").unlink()
    (db / ".encryption_key").write_bytes(cle)
    os.link(db / ".encryption_key", tmp_path / "lien")
    assert droits._place_plain(str(db / ".encryption_key"), cle, "-", "-", 0o600, "encryption.key", True) is False
    assert "several links" in capfd.readouterr().err
    os.unlink(tmp_path / "lien")
    assert droits._place_plain(str(db / ".encryption_key"), cle, "-", "-", 0o600, "encryption.key") is True
    assert _mode(db / ".encryption_key") == "600"


def test_droits_secret_cree_garde_remplace_refuse(tmp_path):
    assert _droits("secret", str(tmp_path), ".s").returncode == 0
    texte = (tmp_path / ".s").read_text(encoding="ascii")
    assert re.fullmatch(r"ELPIS_[0-9a-f]{64}", texte) and _mode(tmp_path / ".s") == "600"
    assert _droits("secret", str(tmp_path), ".s").returncode == 0 and (tmp_path / ".s").read_text() == texte
    (tmp_path / ".court").write_text("court", encoding="utf-8")
    assert _droits("secret", str(tmp_path), ".court").returncode == 0 and len((tmp_path / ".court").read_text()) == 70
    cible = tmp_path / "cible"
    cible.write_text("c", encoding="utf-8")
    (tmp_path / ".lien").symlink_to(cible)
    r = _droits("secret", str(tmp_path), ".lien")
    assert r.returncode == 1 and "link or special file" in r.stderr and cible.read_text() == "c"


def test_droits_retirent_setuid_et_setgid_des_fichiers(tmp_path):
    (tmp_path / "f").write_text("x", encoding="utf-8")
    os.chmod(tmp_path / "f", 0o6755)
    assert _droits("arbre", str(tmp_path), "-", "g+w", "-").returncode == 0
    assert _mode(tmp_path / "f") == "775"


def test_droits_ranger_ecrit_les_secrets_sans_suivre_de_lien(tmp_path):
    base, cible = tmp_path / "base", tmp_path / "cible"
    base.mkdir()
    cible.write_text("hôte", encoding="utf-8")
    (base / ".encryption_key").symlink_to(cible)
    valeurs = '{"app.session_secret": "%s", "app.encryption_key": "cle", "autre": "x"}' % ("s" * 48)
    r = _droits("ranger", str(base), entree=valeurs)
    assert r.returncode == 1 and "link or special file" in r.stderr and cible.read_text(encoding="utf-8") == "hôte"
    assert (base / ".session_secret").read_text(encoding="utf-8") == "s" * 48 + "\n" and _mode(base / ".session_secret") == "600"
    assert sorted(os.listdir(base)) == [".encryption_key", ".session_secret"] and r.stdout.split() == ["app.session_secret"]
    avant = (base / ".session_secret").stat().st_ctime_ns
    (base / ".encryption_key").unlink()
    r = _droits("ranger", str(base), entree=valeurs)
    assert r.returncode == 0 and r.stdout.split() == ["app.session_secret", "app.encryption_key"]
    assert (base / ".session_secret").stat().st_ctime_ns == avant and (base / ".encryption_key").read_text(encoding="utf-8") == "cle\n"


def test_droits_fichiers_par_motif_et_comptes(tmp_path):
    (tmp_path / "a.jsonl").write_text("a", encoding="utf-8")
    (tmp_path / "b.txt").write_text("b", encoding="utf-8")
    (tmp_path / "b.txt").chmod(0o600)
    (tmp_path / "sous.jsonl").mkdir(mode=0o700)
    assert _droits("fichiers", str(tmp_path), "-", GROUPE, "0660", "*.jsonl").returncode == 0
    assert [_mode(tmp_path / n) for n in ("a.jsonl", "b.txt", "sous.jsonl")] == ["660", "600", "700"]
    assert _droits("fichiers", str(tmp_path / "absent"), "-", GROUPE, "0660", "*").returncode == 0
    (tmp_path / "e").mkdir()
    (tmp_path / "e/x").write_text("x", encoding="utf-8")
    (tmp_path / "e/x").chmod(0o600)
    assert _droits("arbre", str(tmp_path / "e"), GROUPE, "g+rw", "-", "--comptes", "personne-ici").returncode == 0
    assert _mode(tmp_path / "e/x") == "600"
    assert _droits("arbre", str(tmp_path / "e"), GROUPE, "g+rw", "-", "--comptes", MOI).returncode == 0
    assert _mode(tmp_path / "e/x") == "660"


# Installeur : compte des unités d'une version précédente gardé, rien pour des unités à un compte par service ; jamais le groupe docker au compte des services.
def test_installeur_garde_le_compte_des_unites_precedentes_sans_docker(tmp_path):
    unites = tmp_path / "unites"
    unites.mkdir()
    texte = (REPO / "install.sh").read_text(encoding="utf-8").replace("/etc/systemd/system", str(unites)).splitlines()
    sortie = []
    for nom in ("separate_units_installed", "unit_account", "docker_for_account"):
        debut = next(i for i, l in enumerate(texte) if l.startswith(f"{nom}() {{"))
        fin = debut if texte[debut].rstrip().endswith("}") else next(i for i in range(debut + 1, len(texte)) if texte[i] == "}")
        sortie.extend(texte[debut:fin + 1])
    script = "\n".join(sortie) + ('\necho "[$(unit_account)]"\n'
                                  'AFTER=service; docker_for_account; echo "service=$?"; AFTER=start; docker_for_account; echo "start=$?"')
    lancer = lambda: subprocess.run(["bash", "-c", script], capture_output=True, text=True, timeout=60,  # noqa: E731
                                    env={"PATH": os.environ.get("PATH", "/usr/bin:/bin")})
    (unites / "elpis-main.service").write_text(f"[Service]\nUser={MOI}\n", encoding="utf-8")
    r = lancer()
    assert r.stdout.splitlines() == [f"[{MOI}]", "service=1", "start=0"], r.stderr
    (unites / "elpis-main.service").write_text('[Service]\nUser=elpis-main\nEnvironment="ELPIS_COMPTES=separes"\n',
                                               encoding="utf-8")
    assert lancer().stdout.splitlines()[0] == "[]"


# Installeur sous root : ELPIS_USER, compte des unités précédentes, compte qui a lancé sudo, propriétaire du dépôt, puis pour un dépôt de root le compte qui a ouvert la session (su -) ; jamais root.
def test_installeur_compte_de_l_application_sous_root(tmp_path):
    script = (f"eval \"$(sed -n '/^application_account() {{/,/^}}/p' '{REPO}/install.sh')\"\n"
              'stat() { echo "$FAUX_PROPRIO"; }\nlogname() { [ -n "${FAUX_SESSION:-}" ] && echo "$FAUX_SESSION"; }\n'
              'echo "[$(application_account)]"')

    def compte(**env: str) -> str:
        r = subprocess.run(["bash", "-c", script], capture_output=True, text=True, timeout=60,
                           env={"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "ROOT": str(tmp_path), **env})
        return r.stdout.strip()

    assert compte(FAUX_PROPRIO="root", FAUX_SESSION="alice") == "[alice]"
    assert compte(FAUX_PROPRIO="root", FAUX_SESSION="alice", SUDO_USER="root") == "[alice]"
    assert compte(FAUX_PROPRIO="root", FAUX_SESSION="root") == "[]"
    assert compte(FAUX_PROPRIO="root") == "[]"
    assert compte(FAUX_PROPRIO="bob", FAUX_SESSION="alice") == "[bob]"
    assert compte(FAUX_PROPRIO="root", FAUX_SESSION="alice", SUDO_USER="carol") == "[carol]"
    assert compte(FAUX_PROPRIO="root", UNIT_ACCOUNT="erin", SUDO_USER="carol") == "[erin]"
    assert compte(FAUX_PROPRIO="root", ELPIS_USER="dave", UNIT_ACCOUNT="erin") == "[dave]"
