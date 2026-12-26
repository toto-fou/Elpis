# SPDX-License-Identifier: MIT
"""tests/deploy/test_suivi_installation_2026_11_25.py — écran de suivi de l'installation (deploy/progress.py) : copie octet pour octet, écran entre ses repères à clé, étapes et bilan laissés au terminal, échec avec ses dernières lignes, pause le temps d'une question, sans terminal ; chaîne du journal d'install.sh, plan conforme aux étapes, secrets retirés avant l'écran."""
from __future__ import annotations

import fcntl
import json
import os
import pty
import re
import select
import struct
import subprocess
import sys
import termios
import time
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
SUIVI = REPO / "deploy/progress.py"
ENTREE, SORTIE = "\x1b[?1049h", "\x1b[?1049l"
CLE = "0123456789abcdef"
NU = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]")
ENV = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "TERM": "xterm", "LANG": "C.UTF-8"}


def R(*reperes: str, cle: str = CLE) -> str:
    """Repères d'install.sh, une ligne chacun."""
    return "".join(f"== {r} == [{cle}]\n" for r in reperes)


class Ecran:
    """Commande sous un pseudo-terminal (son /dev/tty), entrée standard par un tube ; tout ce qu'elle affiche est relevé."""

    def __init__(self, cmd: list[str], env: dict[str, str] | None = None, cwd: Path | None = None,
                 taille: tuple[int, int] = (30, 100)) -> None:
        r, self.w = os.pipe()
        self.pid, self.maitre = pty.fork()
        if self.pid == 0:
            os.dup2(r, 0)
            os.close(r)
            os.close(self.w)
            if cwd:
                os.chdir(cwd)
            os.execvpe(cmd[0], cmd, env or ENV)
        os.close(r)
        fcntl.ioctl(self.maitre, termios.TIOCSWINSZ, struct.pack("HHHH", *taille, 0, 0))
        self.brut = b""

    @property
    def vu(self) -> str:
        return self.brut.decode("utf-8", "replace")

    def ecrire(self, texte: "str | bytes") -> None:
        os.write(self.w, texte.encode() if isinstance(texte, str) else texte)

    def lire(self, delai: float = 0.05) -> str:
        while select.select([self.maitre], [], [], delai)[0]:
            try:
                d = os.read(self.maitre, 65536)
            except OSError:
                break
            if not d:
                break
            self.brut += d
        return self.vu

    def attendre(self, cond, delai: float = 10) -> str:
        fin = time.monotonic() + delai
        while time.monotonic() < fin:
            if cond(self.lire()):
                return self.vu
        raise AssertionError(f"attente vaine : {self.vu[-2000:]!r}")

    def fermer(self) -> int:
        os.close(self.w)
        fin = time.monotonic() + 15
        while time.monotonic() < fin:
            self.lire()
            pid, etat = os.waitpid(self.pid, os.WNOHANG)
            if pid:
                self.lire()
                os.close(self.maitre)
                return os.waitstatus_to_exitcode(etat)
        os.kill(self.pid, 9)
        raise AssertionError("progress.py ne s'arrête pas à la fin de son entrée")


def _suivi(tmp_path: Path, taille: tuple[int, int] = (30, 100), env: dict[str, str] | None = None) -> Ecran:
    (tmp_path / "key").write_text(CLE, encoding="utf-8")
    return Ecran([sys.executable, "-I", str(SUIVI), "--log", "/var/log/essai.log", "--ack-dir", str(tmp_path)],
                 taille=taille, env=env)


def _apres(vu: str, marque: str) -> str:
    """Ce qui suit la dernière MARQUE, sans séquences de couleur."""
    return NU.sub("", vu[vu.rindex(marque) + len(marque):])


# Avant le plan : recopie octet pour octet (autre encodage compris), une invite sans fin de ligne passe aussitôt.
def test_copie_octet_pour_octet_sans_attendre_la_fin_de_ligne(tmp_path):
    e = _suivi(tmp_path, env={**ENV, "LANG": "C", "LC_ALL": "C"})
    e.ecrire(b"avant \xe9t\xe9 \xe2\x80\x94\n  Choix [1] : ")
    e.attendre(lambda v: "Choix [1] : " in v)
    e.ecrire("2\n== Ceci == n'est pas un repère\n")
    assert e.fermer() == 0
    assert b"avant \xe9t\xe9 \xe2\x80\x94\r\n" in e.brut and "== Ceci == n'est pas un repère" in e.vu and ENTREE not in e.vu


# Plan, étapes, bilan, fin : écran ouvert puis rendu ; restent les étapes (durée, avertissements) et le bilan, pas les lignes des étapes.
def test_etapes_puis_bilan_laisses_au_terminal(tmp_path):
    e = _suivi(tmp_path)
    e.ecrire("début\n" + R("Steps: Python | Interface | Démarrage"))
    e.attendre(lambda v: ENTREE in v)
    e.ecrire(R("Step: Python") + "pip install en cours\n\x1b[1;33m[ warn  ]\x1b[0m attention\n")
    e.attendre(lambda v: "pip install en cours" in _apres(v, ENTREE))
    e.ecrire(R("Step: Démarrage", "Summary") + "Installation finished.\n  Accès : http://x\n" + R("End (1)") + "après\n")
    e.attendre(lambda v: "après" in v)
    assert (tmp_path / "ack-1").exists()
    assert e.fermer() == 0
    ecran, fin = e.vu[e.vu.index(ENTREE):e.vu.rindex(SORTIE)], _apres(e.vu, SORTIE)
    assert "Elpis installation" in ecran and "pip install en cours" in ecran and "/var/log/essai.log" in ecran
    assert "✓ Python" in fin and "1 warning" in fin and "– Interface" in fin and "✓ Démarrage" in fin
    assert fin.index("Démarrage") < fin.index("Installation finished.") < fin.index("Accès : http://x") < fin.index("après")
    assert "pip install en cours" not in fin and CLE not in e.vu


# Repères sans la clé de l'installation (sortie d'un paquet qui les imite) : simple texte ; un second plan ne rouvre pas l'écran.
def test_reperes_imites_sans_effet(tmp_path):
    e = _suivi(tmp_path)
    e.ecrire(R("Steps: Python", cle="ffffffffffffffff") + "== Steps: Python ==\n")
    e.attendre(lambda v: "== Steps: Python ==" in v)
    assert ENTREE not in e.vu
    e.ecrire(R("Steps: Python", "Step: Python") + "npm\n" + R("End (7)", cle="ffffffffffffffff"))
    e.ecrire(R("Steps: Python", "Installation continues"))
    e.attendre(lambda v: "npm" in v)
    time.sleep(0.3)
    assert not (tmp_path / "ack-7").exists() and e.vu.count(ENTREE) == 1
    e.ecrire(R("Summary", "End (1)"))
    e.attendre(lambda v: SORTIE in v)
    assert e.fermer() == 0
    assert e.vu.count(SORTIE) == 1


# Entrée close au milieu d'une étape (die, Ctrl-C) : étape en échec, ses dernières lignes et le journal au terminal.
def test_echec_avec_les_dernieres_lignes(tmp_path):
    e = _suivi(tmp_path)
    e.ecrire(R("Steps: Python | Interface", "Step: Python", "Step: Interface") + "rendering chunks...\n"
             "\x1b[1;31m[ error ]\x1b[0m Frontend not installed (see above).\n")
    e.attendre(lambda v: "rendering chunks" in v)
    assert e.fermer() == 0
    fin = _apres(e.vu, SORTIE)
    assert "✓ Python" in fin and "✗ Interface" in fin and "rendering chunks..." in fin
    assert "Frontend not installed" in fin and "Full log: /var/log/essai.log" in fin


# Terminal qui ne dit pas sa taille (0×0 : console série, certains su) : écran dessiné en 80×24.
def test_taille_inconnue_dessinee_en_80_sur_24(tmp_path):
    e = _suivi(tmp_path, taille=(0, 0))
    e.ecrire(R("Steps: Python", "Step: Python") + "pip\n")
    e.attendre(lambda v: "Elpis installation" in v and "pip" in v)
    assert e.fermer() == 0


# Ligne sans fin (barre de progression, sortie binaire) : montrée telle qu'elle avance, jamais plus de 64 Kio en attente.
def test_ligne_sans_fin_bornee(tmp_path):
    e = _suivi(tmp_path)
    e.ecrire(R("Steps: Image", "Step: Image") + "téléchargement 42 %")
    e.attendre(lambda v: "téléchargement 42 %" in v)
    debut = time.monotonic()
    for _ in range(512):
        e.ecrire(b"x" * 65536)
        e.lire(0)
    e.ecrire(b"\n" + R("Summary", "End (1)").encode())
    e.attendre(lambda v: (tmp_path / "ack-1").exists(), delai=20)
    assert time.monotonic() - debut < 3
    assert e.fermer() == 0


# Journal déplacé (installation standard) : le chemin annoncé par install.sh à son plan remplace celui du départ.
def test_chemin_du_journal_annonce_au_plan(tmp_path):
    (tmp_path / "log").write_text("/opt/elpis/logs/install.log", encoding="utf-8")
    e = _suivi(tmp_path)
    e.ecrire(R("Steps: Python", "Step: Python") + "pip\n")
    e.attendre(lambda v: "/opt/elpis/logs/install.log" in v)
    assert e.fermer() == 0
    assert "Full log: /opt/elpis/logs/install.log" in _apres(e.vu, SORTIE)


# Repère Fin hors bilan (nettoyage d'install.sh après une erreur) : échec aussi, et acquitté.
def test_fin_hors_bilan_vaut_echec(tmp_path):
    e = _suivi(tmp_path)
    e.ecrire(R("Steps: Base de données", "Step: Base de données") + "Base inutilisable\n" + R("End (3)"))
    e.attendre(lambda v: (tmp_path / "ack-3").exists() and SORTIE in v)
    assert e.fermer() == 0
    assert "✗ Base de données" in _apres(e.vu, SORTIE) and "Base inutilisable" in _apres(e.vu, SORTIE)


# Question à l'écran : terminal rendu (acquitté), rien d'écrit le temps de la question ; la suite rouvre l'écran avec le plan revu.
def test_pause_le_temps_d_une_question(tmp_path):
    e = _suivi(tmp_path)
    e.ecrire(R("Steps: Base de données | Navigateur | Image de la sandbox", "Step: Base de données", "Question on screen (1)"))
    e.attendre(lambda v: (tmp_path / "ack-1").exists() and SORTIE in v)
    avant = len(e.lire())
    e.ecrire("[ warn  ] Base de données : refusée\n")
    time.sleep(0.4)
    assert len(e.lire()) == avant
    e.ecrire(R("Installation continues", "Steps: Base de données | Image de la sandbox", "Step: Image de la sandbox"))
    e.attendre(lambda v: v.count(ENTREE) == 2)
    e.ecrire(R("Summary", "End (2)"))
    e.attendre(lambda v: (tmp_path / "ack-2").exists() and v.count(SORTIE) == 2)
    assert e.fermer() == 0
    fin = _apres(e.vu, SORTIE)
    assert "✓ Base de données" in fin and "1 warning" in fin and "✓ Image de la sandbox" in fin and "Navigateur" not in fin


# Sans terminal (pas de /dev/tty) : lignes recopiées, étapes en titres, repères acquittés et jamais affichés.
def test_sans_terminal_tout_est_recopie(tmp_path):
    (tmp_path / "key").write_text(CLE, encoding="utf-8")
    r = subprocess.run([sys.executable, "-I", str(SUIVI), "--ack-dir", str(tmp_path)], capture_output=True, text=True,
                       input=R("Steps: Python", "Step: Python") + "pip\n" + R("Summary") + "fin\n" + R("End (1)"),
                       env=ENV, timeout=30, start_new_session=True)
    assert r.returncode == 0, r.stderr
    assert "── Python ──" in r.stdout and "pip" in r.stdout and "fin" in r.stdout and CLE not in r.stdout
    assert (tmp_path / "ack-1").exists()


def _bloc_journal() -> str:
    texte = (REPO / "install.sh").read_text(encoding="utf-8")
    return texte[texte.index("start_logging() {"):texte.index("# Rerun of the standard installation from its folder")]


# Chaîne d'install.sh (filtre, journal, écran) sous un terminal : journal complet, repères à clé compris ; écran ouvert puis rendu, fin attendue.
def test_chaine_du_journal_d_install_sh(tmp_path):
    journal = tmp_path / "install.log"
    journal.touch()
    script = tmp_path / "essai.sh"
    script.write_text(f'ROOT="{REPO}"; INTERACTIVE=1; PLAIN=0\n' + _bloc_journal() +
                      f'start_logging "{journal}"\nprintf "invite \\033]52;c;QQ==\\007 fin\\n"\n'
                      'echo "== Steps: Faux ==" ; PROGRESS=1; progress_marker "Steps: Python"; progress_step Python; echo "pip"\n'
                      'progress_summary; echo "Installation finished."; progress_end; echo "rc=$?"\n'
                      '[ -e "$PROGRESS_ACK/ack-1" ] && echo acquitte\nrm -rf -- "$PROGRESS_ACK"\n'
                      'exec >/dev/null 2>&1; wait\n', encoding="utf-8")
    e = Ecran(["bash", str(script)], cwd=tmp_path)
    assert e.fermer() == 0
    assert "acquitte" in e.vu, e.vu[-2000:]
    texte = journal.read_text(encoding="utf-8")
    assert re.search(r"== Step: Python == \[[0-9a-f]{16}\]", texte) and "pip" in texte and "52;c" not in texte
    assert "Installation finished." in texte and "== Steps: Faux ==" in e.vu
    assert e.vu.count(ENTREE) == 1 and "✓ Python" in _apres(e.vu, SORTIE) and "rc=0" in e.vu


# Log filters started from a private copy, removed when they end: the clone moved while python3 is still starting loses nothing (before: deploy/droits.py gone, install.sh killed at its next output).
def test_journal_garde_quand_le_depot_est_deplace(tmp_path):
    depot = tmp_path / "depot"
    (depot / "deploy").mkdir(parents=True)
    for nom in ("droits.py", "progress.py", "tui.py"):
        (depot / "deploy" / nom).write_bytes((REPO / "deploy" / nom).read_bytes())
    lent = tmp_path / "bin"
    lent.mkdir()
    (lent / "python3").write_text(f'#!/bin/sh\nsleep 0.5\nexec "{sys.executable}" "$@"\n', encoding="utf-8")
    (lent / "python3").chmod(0o755)
    journal, temp = tmp_path / "install.log", tmp_path / "temp"
    temp.mkdir()
    script = (f'ROOT="{depot}"; INTERACTIVE=0; PLAIN=1\n' + _bloc_journal() + f'start_logging "{journal}"\n'
              f'mv "{depot}" "{tmp_path}/ailleurs"\necho "après le déplacement"\nexec >/dev/null 2>&1; wait\n')
    r = subprocess.run(["bash", "-c", script], capture_output=True, text=True, timeout=30,
                       env={**ENV, "PATH": f"{lent}:{ENV['PATH']}", "TMPDIR": str(temp)})
    assert r.returncode == 0, r.stderr
    assert "après le déplacement" in journal.read_text(encoding="utf-8"), r.stdout + r.stderr
    assert not any(temp.iterdir())   # the copy is gone with its filter


# Plan annoncé = étapes de la suite, dans l'ordre où elles passent (install_core à sa place).
def test_plan_conforme_aux_etapes():
    texte = (REPO / "install.sh").read_text(encoding="utf-8")
    debut = texte[texte.index("progress_plan() {"):]
    plan = [n for m in re.finditer(r"\bplan\+?=\((.*)\)", debut[:debut.index("\n}\n")])
            for n in re.findall(r'"([^"]+)"', m.group(1))]
    core = re.search(r"^install_core\(\) \{\n(.*?)^\}", texte, re.S | re.M)
    assert core and plan
    suite = texte[texte.index("\nprogress_start\n"):].replace(core.group(0), "")
    suite = suite.replace("\ninstall_core\n", "\n" + core.group(1) + "\n", 1)
    assert re.findall(r'progress_step "([^"]+)"', suite) == plan


# Nettoyage : Ctrl-C ignoré, réponses (secrets) retirées avant d'attendre l'écran ; mot de passe que configure écrirait sur /dev/tty : écran rendu.
def test_secrets_avant_l_ecran():
    texte = (REPO / "install.sh").read_text(encoding="utf-8")
    nettoyage = texte[texte.index("cleanup() {"):]
    nettoyage = nettoyage[:nettoyage.index("\n}\n")]
    assert nettoyage.index("trap '' INT") < nettoyage.index('rm -rf -- "${ANSWERS%/*}"') < nettoyage.index("progress_end")
    assert '[ "${ADMIN_PASSWORD_KNOWN:-0}" = 1 ] || progress_text\n        "$ROOT/elpis" configure --answers "$ANSWERS"' in texte


# Relance de l'installation standard : Ctrl-C rendu avant exec (ignoré par le nettoyage, il le resterait dans la relance).
def test_ctrl_c_rendu_a_la_relance():
    texte = (REPO / "install.sh").read_text(encoding="utf-8")
    relance = texte[texte.index("move_to_standard_dir() {"):]
    relance = relance[:relance.index("\n}\n")]
    assert relance.index("cleanup; trap - EXIT INT") < relance.index("exec bash")
    r = subprocess.run(["bash", "-c", "trap '' INT; trap - EXIT INT; exec grep SigIgn /proc/self/status"],
                       capture_output=True, text=True, timeout=30)
    assert int(r.stdout.split()[1], 16) & 2 == 0, r.stdout


# Écran impossible à préparer (dossier, clé) : rien de posé, rien de laissé.
def test_preparation_tout_ou_rien(tmp_path):
    corps = _bloc_journal() + ('od() { echo abc; }\nprogress_prepare; echo "rc=$? [$PROGRESS_ACK][$PROGRESS_KEY]"\n'
                               'unset -f od; progress_prepare; echo "rc=$? ${#PROGRESS_KEY}"; [ -s "$PROGRESS_ACK/key" ] && echo cle\n')
    r = subprocess.run(["bash", "-c", corps], capture_output=True, text=True, timeout=30,
                       env={**ENV, "TMPDIR": str(tmp_path)})
    assert "rc=1 [][]" in r.stdout and "rc=0 16" in r.stdout and "cle" in r.stdout, r.stdout + r.stderr
    assert len(list(tmp_path.iterdir())) == 1


# Repère collé à une ligne inachevée (Ctrl-C pendant une barre de progression) : reconnu, le début de ligne gardé.
def test_repere_colle_a_une_ligne_inachevee(tmp_path):
    e = _suivi(tmp_path)
    e.ecrire(R("Steps: Python", "Step: Python") + "\r━━ 45 %")
    e.attendre(lambda v: "━━ 45 %" in v)
    e.ecrire(R("End (1)"))
    e.attendre(lambda v: (tmp_path / "ack-1").exists() and SORTIE in v)
    assert e.fermer() == 0
    fin = _apres(e.vu, SORTIE)
    assert "✗ Python" in fin and "━━ 45 %" in fin and CLE not in e.vu


# Suite en texte (mot de passe que configure écrirait sur /dev/tty) : écran quitté, étapes passées laissées, la suite recopiée sans écran.
def test_suite_en_texte(tmp_path):
    e = _suivi(tmp_path)
    e.ecrire(R("Steps: Python | Configuration | Démarrage", "Step: Python", "Step: Configuration") + "conf\n"
             + R("Text (1)"))
    e.attendre(lambda v: (tmp_path / "ack-1").exists() and SORTIE in v)
    e.ecrire("Mot de passe affiché\n" + R("Step: Démarrage") + "services\n" + R("Summary") + "Installation finished.\n"
             + R("End (2)"))
    e.attendre(lambda v: (tmp_path / "ack-2").exists() and "Installation finished." in v)
    assert e.fermer() == 0
    fin = _apres(e.vu, SORTIE)
    assert e.vu.count(ENTREE) == 1 and "✓ Python" in fin and "▸ Configuration" in fin and "· Démarrage" in fin
    assert fin.index("▸ Configuration") < fin.index("Mot de passe affiché") < fin.index("── Démarrage ──")
    assert fin.index("── Démarrage ──") < fin.index("services") < fin.index("Installation finished.") and CLE not in e.vu


# Réponses de l'assistant : mot de passe administrateur connu d'avance (saisi ou généré) ou non (réinstallation, champ vide).
def test_mot_de_passe_connu_exporte(tmp_path):
    for reponses, connu in (({"admin_password": "x" * 12}, "1"), ({}, "0")):
        f = tmp_path / f"r{connu}.json"
        f.write_text(json.dumps({"install": {"DB_MODE": "sqlite"}, "answers": reponses, "admin_generated": ""}),
                     encoding="utf-8")
        f.chmod(0o600)
        r = subprocess.run([sys.executable, str(REPO / "deploy/wizard.py"), "export-sh", str(f)],
                           capture_output=True, text=True, timeout=30)
        assert r.returncode == 0 and f"ADMIN_PASSWORD_KNOWN={connu}" in r.stdout.splitlines(), r.stdout + r.stderr
