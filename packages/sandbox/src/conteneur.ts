// SPDX-License-Identifier: MIT
/** packages/sandbox/src/conteneur.ts — conteneur Docker persistant d'un compte (executors/_user_sandbox.py) : options de lancement, création, réconciliations, arrêt, purge, agent et exec. */
import { randomUUID } from "node:crypto";
import {
  chmodSync,
  closeSync,
  constants,
  existsSync,
  fchmodSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  rmSync,
  statSync,
  unlinkSync,
} from "node:fs";
import path from "node:path";

import {
  decoderUtf8,
  ErreurDecodage,
  fixedText,
  groupeDonnees,
  journalDe,
  bestEffort,
  isErrno,
  messageErreurOs,
  modePartage,
  realpathLenient,
  warnThrottled,
  safeSlice,
  integerFromText,
} from "@elpis/common";
import { config, configFile, safeSandboxName } from "@elpis/config";
import type { ExecutorsSection } from "@elpis/config";
import { hostAddressesRecent, O_PATH, viaFd } from "@elpis/security";
import type { HoteMachine } from "@elpis/security";

import { debugClass, warnClass, warnUnlessAbsent } from "./absence";
import { erreurAgent, estErreurAgent, fabriqueAgent } from "./agent";
import type { AgentBac, BacPourAgent, EtatBac } from "./agent";
import { CaptureBornee, execCaptureMaxBytes } from "./capture";
import { ensureImageLoaded } from "./chargeur-image";
import type { ImageLoadState } from "./chargeur-image";
import { DockerCli } from "./cli";
import type { CliDocker, ReponseDocker } from "./cli";
import { sousVerrouDeCycle } from "./cycle";
import { getReadinessCache } from "./disponibilite";
import { containerName, decoderRemplace, label, labelTpl } from "./docker";
import {
  CAPABILITIES_DURCIES,
  CAPABILITIES_SUDO,
  ENTREE_ROOT,
  entreePermise,
  FORMAT_ENTREE,
  optionsRacineDurcie,
  PATH_COMPTE,
  PREFIXE_NPM,
  PATH_SYSTEME,
  profilFiltre,
  RUN_SPEC,
  utilisateurDurci,
  UTILISATEUR_IMAGE,
} from "./durcissement";
import { effectiveImage } from "./image";
import {
  AGENT_MOUNT,
  AGENT_RUN_DIR,
  AGENT_SOCKET,
  agentDir,
  agentEmpreinte,
  empreinteDemarrage,
  RELAY_DIR,
  RELAY_MOUNT,
  SCRIPT_DEMARRAGE,
} from "./montages";
import {
  BROWSER_DATA,
  BROWSER_UID,
  BROWSER_USER,
  empreinteNavigateur,
  montagesNavigateur,
  MONTAGES_NAVIGATEUR,
  NOMS_HOTE,
  SCRIPT_NAVIGATEUR,
} from "./navigateur";
import { verifierMontages } from "./options-run";
import {
  configBacDepuis,
  etiquetteDomaines,
  etiquetteNetcfg,
  netcfgHash,
  profilParId,
  protectionsDe,
} from "./profils";
import {
  adressesEpinglables,
  argvCreationReseau,
  DNS_DE_GARDE,
  FORMAT_RESEAU,
  plagesRefusees,
  RESEAU_BACS,
  RESEAU_CONFORME,
  resoudreIpv4,
} from "./reseau";
import type { Avertir, ConfigBac, ProfilReseau } from "./profils";
import { estNomMisDeCote } from "./suppression";
import { ecrireMarqueur, lireMarqueur, MODES_MARKER, PERMS_MARKER_LEGACY, WORK_SUBDIR } from "./travail";

/** Capacités du conteneur quand le compte peut y devenir root ; `CAPABILITIES_DURCIES` sinon. */
export const CAPABILITIES: readonly string[] = CAPABILITIES_SUDO;
export { RUN_SPEC };
/** Refus d'entrer dans un conteneur qui garderait la main sur son filtre réseau, ou réponse d'un agent périmé ; le détail va au journal. */
export const BAC_A_RELANCER =
  "La sandbox doit être relancée. Si le problème persiste, demandez à votre administrateur.";
/** Démarrage impossible du fait de l'installation (script, réseau, démon) ; le détail va au journal. */
const DEMARRAGE_IMPOSSIBLE = "La sandbox ne peut pas démarrer. Demandez à votre administrateur.";
const FORMAT_STATUT = "{{.Id}}|{{.Name}}|{{.State.Running}}|{{.Config.Image}}|{{.State.StartedAt}}";
const FORMAT_STATS =
  '{"cpu":"{{.CPUPerc}}","mem":"{{.MemUsage}}","mem_pct":"{{.MemPerc}}",' + '"pids":"{{.PIDs}}"}';
const SCRIPT_DROITS =
  'chown "$1" /work && chmod 0755 /work || exit 1; ' +
  '[ "$2" = 1 ] || exit 0; chown -R "$1" /work && chmod -R go-w /work';
/** `timeout -k 5` dans son groupe (stdin gardé, INT/QUIT non ignorés) ; à l'échéance, le groupe et les processus marqués `ELPIS_EXEC_ID` (sortis par setsid ou setpgid) ont 5 s puis sont tués ; `$0` (autre que `--`) impose l'identifiant, que l'hôte retrouve pour tuer cet exec à l'abandon. */
export const ENVELOPPE_EXEC =
  'umask 0022; t="$1"; shift; exec 3<&0; u=$$; read -r u </proc/sys/kernel/random/uuid 2>/dev/null; [ "$0" = -- ] || u="$0"; ' +
  'env --default-signal=INT,QUIT ELPIS_EXEC_ID="$u" timeout -k 5 "$t" "$@" <&3 3<&- & p=$!; exec 3<&-; ' +
  'wait "$p" 2>/dev/null; rc=$?; if [ "$rc" -eq 124 ]; then ' +
  'm() { grep -lsxzF "ELPIS_EXEC_ID=$u" /proc/[0-9]*/environ | sed "s,^/proc/,,;s,/.*,,"; }; ' +
  'k=$(m); [ -z "$k" ] || kill -TERM $k 2>/dev/null; n=0; ' +
  'while [ "$n" -lt 5 ] && { kill -0 "-$p" 2>/dev/null || [ -n "$(m)" ]; }; do sleep 1; n=$((n + 1)); done; ' +
  'kill -KILL "-$p" $(m) 2>/dev/null; fi; exit "$rc"';

/** Tue les processus marqués `ELPIS_EXEC_ID=$1` (une retentative après 1 s si l'exec n'a pas encore démarré) : TERM, 5 s de grâce, puis KILL ; `timeout` relaie TERM à son groupe. */
const SCRIPT_TUER_EXEC =
  'u="$1"; m() { grep -lsxzF "ELPIS_EXEC_ID=$u" /proc/[0-9]*/environ | sed "s,^/proc/,,;s,/.*,,"; }; ' +
  'k=$(m); [ -n "$k" ] || { sleep 1; k=$(m); }; [ -n "$k" ] || exit 0; kill -TERM $k 2>/dev/null; n=0; ' +
  'while [ "$n" -lt 5 ] && [ -n "$(m)" ]; do sleep 1; n=$((n + 1)); done; kill -KILL $(m) 2>/dev/null; exit 0';

/** Delays and waits, adjustable by tests. */
export const reglagesBac = {
  /** Recréation reportée faute d'image : délai avant de réessayer (s). */
  configRetryS: 60,
  /** Attente après `docker run` avant de vérifier que l'entrypoint tient (ms). */
  attenteCreationMs: 800,
  /** Attente de la fin d'un `docker exec` tué (ms). */
  attenteTueMs: 2_000,
  /** Délai de l'appel qui tue dans le conteneur les processus d'un exec abandonné (s) : 1 s de retentative, 5 s de grâce, marge. */
  tuerExecS: 15,
};

/** `SandboxAdminConfig` : `ConfigBac` et l'image effective. */
export type ConfigSandbox = ConfigBac & { image: string };

/** `SandboxAdminConfig.from_dict` (image comprise). */
export function sandboxAdminConfigDepuis(section: ExecutorsSection, avertir?: Avertir): ConfigSandbox {
  return { image: effectiveImage(section.image), ...configBacDepuis(section, avertir) };
}

/** `load_admin_config` : section `executors` de config.json, relue à chaque appel. */
export function loadAdminConfig(): ConfigSandbox {
  return sandboxAdminConfigDepuis(configFile().executors);
}

/** `{{.State.ExitCode}}` as Docker prints it, a decimal integer; `null` for any other text. */
function exitCodeOf(text: string): number | null {
  return integerFromText(text.trim(), { trim: false, sign: "minus", unbounded: true }) ?? null;
}

/** `resolve_network_profile_id` : imposition de l'admin, sinon choix du compte, sinon « isolated ». */
export function resolveNetworkProfileIdReglages(reglages: {
  readonly forced_network_profile_id: string;
  readonly network_profile_id: string;
}): string {
  return reglages.forced_network_profile_id.trim() || reglages.network_profile_id.trim() || "isolated";
}

/** `ExecError` : panne d'infrastructure (démon, image, démarrage), avec les journaux du conteneur s'il a planté. */
export class ExecError extends Error {
  readonly containerLogs: string | null;

  constructor(message: string, containerLogs: string | null = null) {
    super(message);
    this.name = "ExecError";
    this.containerLogs = containerLogs;
  }
}

export interface ExecResult {
  returncode: number;
  stdout: Buffer;
  stderr: Buffer;
  duration_s: number;
  timed_out: boolean;
  executor_tag: string;
  container_id: string | null;
}

export interface OptionsExec {
  readonly workdirInContainer?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly stdin?: Buffer;
  readonly timeoutS?: number | null;
  /** `on_chunk(flux, octets)` à chaque paquet lu ; une exception y est ignorée. */
  readonly onChunk?: (flux: "stdout" | "stderr", data: Buffer) => void;
  readonly signal?: AbortSignal;
}

export type ChargeurImage = (
  image: string,
  options: { blocking?: boolean; signal?: AbortSignal },
) => Promise<ImageLoadState>;
export type ResolveurDomaines = (profil: ProfilReseau) => Promise<Record<string, string[]>>;

export interface OptionsUserSandbox {
  readonly cli?: CliDocker;
  readonly chargerImage?: ChargeurImage;
  readonly resoudreDomaines?: ResolveurDomaines;
  /** Relevé des adresses de la machine (protection « hôte »). */
  readonly machine?: () => Promise<HoteMachine>;
}

function etat(champs: Partial<EtatBac> & { exists: boolean; running: boolean }): EtatBac {
  return {
    container_id: null,
    container_name: null,
    image: null,
    started_at: null,
    error: null,
    ...champs,
  };
}

function estAnnulation(e: unknown, signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true && e === signal.reason;
}

/** `resolve_profile_domains` : domaines du profil en IPv4 triées (au mieux : un domaine irrésoluble est ignoré). */
export async function resolveProfileDomains(profil: ProfilReseau): Promise<Record<string, string[]>> {
  const resolus: Record<string, string[]> = {};
  for (const dom of profil.domains) {
    try {
      const ips = await resoudreIpv4(dom);
      if (ips.length > 0) resolus[dom] = ips;
    } catch (e) {
      journalDe("sandbox").warn(
        `[sandbox] profil ${profil.id} : domaine '${dom}' irrésoluble (${(e as Error).message}) — ignoré`,
      );
    }
  }
  return resolus;
}

/** `_racine_privee` : racine des bacs réservée au compte de service (0700), lisible du groupe des données sans qu'il l'écrive (0750, setgid gardé) quand chaque service a son compte. */
export function racinePrivee(racine: string): void {
  const voulu = modePartage(0o700, true);
  try {
    mkdirSync(racine, { recursive: true, mode: voulu });
    const st = statSync(racine);
    if (st.uid === process.getuid?.() && st.mode & 0o777 & ~voulu)
      chmodSync(racine, voulu | (st.mode & 0o2000));
  } catch (e) {
    journalDe("sandbox").warn(`[sandbox] ${racine} : droits non restreints (${(e as Error).message})`);
  }
}

/** Entrées que l'agent et le navigateur du bac recréent dans leur dossier ; laissées par un autre UID, le sticky bit les rendrait impossibles à remplacer. */
const ENTREES_AGENT = /^(?:agent\.lock|gitconfig|.*\.sock)$/u;

/** Entrées de l'agent du dossier `dossier` (ouvert sans suivre de lien) laissées par un autre compte que cet hôte et l'UID des entrées du bac (`null` : inconnu), retirées par descripteur ; un échec est journalisé. */
export function viderDossierAgent(dossier: string, uidExec: number | null): void {
  let fd: number;
  try {
    fd = openSync(dossier, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT")
      journalDe("sandbox").warn(`[sandbox] ${dossier} non relu : ${messageErreurOs(e, dossier)}`);
    return;
  }
  try {
    for (const nom of readdirSync(viaFd(fd))) {
      if (!ENTREES_AGENT.test(nom)) continue;
      try {
        const st = lstatSync(viaFd(fd, nom));
        if (st.isDirectory() || st.uid === process.geteuid?.() || st.uid === uidExec) continue;
        unlinkSync(viaFd(fd, nom));
      } catch (e) {
        journalDe("sandbox").warn(`[sandbox] ${dossier}/${nom} non retiré : ${messageErreurOs(e, nom)}`);
      }
    }
  } finally {
    closeSync(fd);
  }
}

/** Mode du dossier de l'agent : sticky, à cet hôte, au compte des bacs (« autres »), fermé au groupe (main et la console en sont). */
const MODE_DOSSIER_AGENT = 0o1707;

/** `<P>/.elpis-agent` (créé s'il manque, ouvert sans suivre de lien) en 01707 : rechmodé seulement s'il ne l'est pas et qu'il est à ce compte ; sinon détail au journal, refus sobre. */
export function dossierAgentPret(dossier: string): void {
  let motif = "";
  try {
    try {
      mkdirSync(dossier);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
    const fd = openSync(dossier, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
    try {
      const { mode, uid } = fstatSync(fd);
      if ((mode & 0o7777) !== MODE_DOSSIER_AGENT && uid === process.geteuid?.())
        fchmodSync(fd, MODE_DOSSIER_AGENT);
      else if ((mode & 0o7777) !== MODE_DOSSIER_AGENT)
        motif = `en ${(mode & 0o7777).toString(8).padStart(4, "0")} au lieu de 1707, à un autre compte (uid ${uid})`;
    } finally {
      closeSync(fd);
    }
  } catch (e) {
    motif = messageErreurOs(e, dossier);
  }
  if (!motif) return;
  journalDe("sandbox").warn(
    `[sandbox] dossier de l'agent ${dossier} ${motif} : relancez sudo ./elpis service install`,
  );
  throw new ExecError(DEMARRAGE_IMPOSSIBLE);
}

/** Dossier que seuls ce compte et root peuvent changer : à l'un d'eux, sans écriture du groupe ni des autres. */
function aCeCompte(fd: number): boolean {
  const st = fstatSync(fd);
  return (st.uid === process.geteuid?.() || st.uid === 0) && (st.mode & 0o022) === 0;
}

/** Même dossier (périphérique et inode) derrière deux descripteurs. */
function memeDossier(a: number, b: number): boolean {
  const x = fstatSync(a, { bigint: true });
  const y = fstatSync(b, { bigint: true });
  return x.dev === y.dev && x.ino === y.ino;
}

/** Motif du refus des montages de `sandboxPath` (`""` : permis), voir `exigerMontagesSurs` ; `manquants` : une entrée absente (créée ensuite) n'est pas refusée. */
export function motifMontages(sandboxPath: string, racine: string, nom?: string, manquants = false): string {
  if (groupeDonnees() === null) return "";
  const S = realpathLenient(racine);
  const P = path.posix.dirname(sandboxPath);
  const base = P.slice(P.lastIndexOf("/") + 1);
  const entree = nom ?? base;
  const dossier = O_PATH | constants.O_DIRECTORY | constants.O_NOFOLLOW;
  const absente = (e: unknown): boolean => manquants && (e as NodeJS.ErrnoException).code === "ENOENT";
  const fds: number[] = [];
  const ouvrir = (chemin: string): number | null => {
    try {
      const fd = openSync(chemin, dossier);
      fds.push(fd);
      return fd;
    } catch (e) {
      if (absente(e)) return null;
      throw e;
    }
  };
  let motif = "";
  try {
    if (path.posix.dirname(P) !== S || `${P}/${WORK_SUBDIR}` !== sandboxPath)
      return `${sandboxPath} hors de ${S}`;
    const fS = ouvrir(S);
    if (fS === null) return "";
    const fP = ouvrir(viaFd(fS, base));
    const fN = entree === base ? fP : ouvrir(viaFd(fS, entree));
    if ((fP === null) !== (fN === null) || (fP !== null && fN !== null && !memeDossier(fN, fP)))
      return `${S}/${entree} n'est pas ${P}`;
    if (!aCeCompte(fS) || (fP !== null && !aCeCompte(fP)))
      return `${S} ou ${P} modifiable par un autre compte`;
    for (const [fd, n] of [
      [fP, WORK_SUBDIR],
      [fP, AGENT_RUN_DIR],
      [fS, RELAY_DIR],
    ] as const) {
      if (fd === null) continue;
      try {
        if (!lstatSync(viaFd(fd, n)).isDirectory()) motif = `lien ou entrée inattendue sous ${S} (${n})`;
      } catch (e) {
        if (!absente(e)) throw e;
      }
    }
  } catch (e) {
    motif = `lien ou entrée inattendue sous ${S} (${(e as NodeJS.ErrnoException).code ?? String(e)})`;
  } finally {
    for (const fd of fds) closeSync(fd);
  }
  return motif;
}

/** Un compte par service : `/work` monté seulement si `<S>` et `<P>` ne peuvent être changés que par ce compte, que `<S>/<nom>` (le nom du compte, non résolu) est `<P>` même et qu'aucun lien ne mène de `<S>` à `/work`, au dossier de l'agent ni au relais (`manquants` : absents permis, avant de les créer) ; sinon détail au journal, refus sobre. */
export function exigerMontagesSurs(
  sandboxPath: string,
  racine: string = String(config.SANDBOX_DIR),
  nom?: string,
  manquants = false,
): void {
  const motif = motifMontages(sandboxPath, racine, nom, manquants);
  if (!motif) return;
  journalDe("sandbox").warn(
    `[sandbox] montages de ${sandboxPath} refusés : ${motif} : relancez sudo ./elpis service install`,
  );
  throw new ExecError(DEMARRAGE_IMPOSSIBLE);
}

/** Whether `chemin` lies strictly under `racine`, on the text (both canonical). */
function sousRacine(chemin: string, racine: string): boolean {
  return chemin !== racine && chemin.startsWith(racine.endsWith("/") ? racine : `${racine}/`);
}

export class UserSandbox implements BacPourAgent {
  readonly userId: number;
  readonly username: string;
  readonly sandboxPath: string;
  cfg: ConfigSandbox;
  networkProfileId: string | null;
  mountVerified = false;
  modesVerified = false;
  configVerified = false;
  configRetryAt = 0;
  recreationReportee = "";
  /** Dernière lecture des options du conteneur impossible : ni recréé ni tenu pour vérifié (relu plus tard). */
  private inspectionDouteuse = false;
  /** Réglages pour lesquels le conteneur a été vérifié (`attente`) : changés, il est revérifié. */
  private verifiePour = "";
  private agentClient: AgentBac | null = null;
  private readonly entreesVerifiees = new Set<string>();
  readonly cli: CliDocker;
  private readonly chargerImage: ChargeurImage;
  private readonly resoudreDomaines: ResolveurDomaines;
  private readonly machine: () => Promise<HoteMachine>;

  constructor(
    userId: number,
    username: string | null,
    sandboxPath: string,
    cfg?: ConfigSandbox | null,
    networkProfileId?: string | null,
    options: OptionsUserSandbox = {},
  ) {
    this.userId = userId;
    this.username = safeSandboxName(username);
    this.sandboxPath = sandboxPath;
    this.cfg = cfg ?? loadAdminConfig();
    this.networkProfileId = networkProfileId ?? null;
    this.cli = options.cli ?? new DockerCli();
    this.chargerImage = options.chargerImage ?? ensureImageLoaded;
    this.resoudreDomaines = options.resoudreDomaines ?? resolveProfileDomains;
    this.machine = options.machine ?? (() => hostAddressesRecent());
  }

  /** Nom du conteneur : celui du compte, ou celui du bac mis de côté (purges), qu'aucun compte ne peut porter. */
  get containerName(): string {
    return containerName(this.entreeDuCompte());
  }

  /** Profil réseau actif (résolu à chaque accès). */
  get networkProfile(): ProfilReseau {
    return profilParId(this.cfg, this.networkProfileId || "isolated");
  }

  private appel(args: readonly string[], timeoutS: number, signal?: AbortSignal): Promise<ReponseDocker> {
    return this.cli.call(args, { timeoutS, ...(signal ? { signal } : {}) });
  }

  async status(signal?: AbortSignal): Promise<EtatBac> {
    const [rc, out] = await this.appel(
      ["container", "inspect", this.containerName, "--format", FORMAT_STATUT],
      10,
      signal,
    );
    const absent = etat({ exists: false, running: false, container_name: this.containerName });
    if (rc !== 0) return absent;
    const ligne = decoderRemplace(out).trim();
    if (!ligne) return absent;
    const [cid = "", nom = "", enMarche = "", image = "", debut = ""] = [
      ...ligne.split("|"),
      "",
      "",
      "",
      "",
      "",
    ];
    return etat({
      exists: true,
      running: enMarche.toLowerCase() === "true",
      container_id: cid,
      container_name: nom.replace(/^\/+/u, ""),
      image,
      started_at: debut || null,
    });
  }

  /** IP du conteneur sur son réseau Docker ; `null` sans conteneur, arrêté ou isolé. */
  async containerIp(): Promise<string | null> {
    const [rc, out] = await this.appel(
      [
        "container",
        "inspect",
        this.containerName,
        "--format",
        "{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}",
      ],
      10,
    );
    if (rc !== 0) return null;
    return (
      decoderRemplace(out)
        .split(/\s+/u)
        .find((t) => t !== "") ?? null
    );
  }

  /** /work du conteneur monté sur `sandboxPath` (sources résolues) ; dans le doute (inspection, source absente ou introuvable) : vrai, sauf `exact`. */
  private async workMountMatches(signal?: AbortSignal, exact = false): Promise<boolean> {
    const [rc, out] = await this.appel(
      [
        "inspect",
        "--format",
        '{{range .Mounts}}{{if eq .Destination "/work"}}{{.Source}}{{end}}{{end}}',
        this.containerName,
      ],
      5,
      signal,
    );
    if (rc !== 0) return !exact;
    const source = decoderRemplace(out).trim();
    if (!source) return !exact;
    try {
      return realpathLenient(source) === realpathLenient(this.sandboxPath);
    } catch (e) {
      warnUnlessAbsent("[sandbox] work mount source not resolved", e);
      return !exact;
    }
  }

  /** Nom de `<P>` sous `<S>` : celui du bac mis de côté de ce compte s'il s'agit de lui, sinon le nom sûr du compte (jamais un nom résolu). */
  private entreeDuCompte(): string {
    const P = path.posix.dirname(this.sandboxPath);
    const nom = P.slice(P.lastIndexOf("/") + 1);
    return estNomMisDeCote(nom, this.userId) ? nom : this.username;
  }

  /** `exigerMontagesSurs` pour ce bac, sous `SANDBOX_DIR` ; `manquants` : avant de créer ce qui manque (rien n'est retiré ni créé sur un refus). */
  private exigerMontages(manquants = false): void {
    exigerMontagesSurs(this.sandboxPath, String(config.SANDBOX_DIR), this.entreeDuCompte(), manquants);
  }

  /** `<P>/.elpis-agent`, monté sur /run/elpis. */
  private dossierAgent(): string {
    return path.posix.join(path.posix.dirname(this.sandboxPath), AGENT_RUN_DIR);
  }

  /** Conteneur arrêté redémarrable tel quel : /work, dossier de l'agent et relais en place (rien qu'un docker start créerait) et /work monté sur `sandboxPath` même. */
  private async redemarrable(signal?: AbortSignal): Promise<boolean> {
    if (motifMontages(this.sandboxPath, String(config.SANDBOX_DIR), this.entreeDuCompte())) return false;
    return this.workMountMatches(signal, true);
  }

  /** UID numérique des entrées du compte (`root` : 0) ; `null` pour un nom d'utilisateur de l'image. */
  private uidExec(): number | null {
    const u = this.utilisateurExec().split(":", 1)[0] ?? "";
    if (u === "root") return 0;
    return integerFromText(u, { trim: false, sign: "none" }) ?? null;
  }

  /** /work du conteneur en marche monté sur `sandboxPath`, sinon recréé ; arbre refusé d'abord, sans rien résoudre ni retirer ; tenu pour vérifié une fois fait. */
  private async reconcileWorkMount(st: EtatBac, signal?: AbortSignal): Promise<EtatBac> {
    this.exigerMontages(true);
    if (await this.workMountMatches(signal)) {
      this.mountVerified = true;
      return st;
    }
    journalDe("sandbox").info(
      `[sandbox] ${this.containerName} : /work montait l'ancienne arbo plate → recréation sur ${this.sandboxPath}`,
    );
    const res = await sousVerrouDeCycle(
      this.userId,
      async () => {
        const cur = await this.status(signal);
        if (cur.running && !(await this.workMountMatches(signal))) {
          this.preparerArbre();
          await this.appel(["rm", "-fv", this.containerName], 10, signal);
          await this.create(signal);
        }
        return this.status(signal);
      },
      signal,
    );
    this.mountVerified = true;
    return res;
  }

  /** `_config_matches` : options de lancement, image, agent, utilisateur des entrées et config réseau du conteneur à jour ; sur incertitude, vrai sauf pour un conteneur durci (relu plus tard). */
  async configMatches(signal?: AbortSignal): Promise<boolean> {
    const profil = this.networkProfile;
    this.inspectionDouteuse = false;
    // Navigateur installé : son étiquette doit suivre les montages (sinon, rien à comparer).
    const navigateur = empreinteNavigateur();
    const champs = [
      labelTpl("netcfg"),
      labelTpl("spec"),
      "{{.Config.Image}}",
      labelTpl("agent"),
      labelTpl("entry"),
      labelTpl("durci"),
      labelTpl("exec"),
    ];
    if (navigateur) champs.push(labelTpl("browser"));
    const [rc, out] = await this.appel(
      ["inspect", "--format", champs.join("|"), this.containerName],
      5,
      signal,
    );
    if (rc !== 0) {
      this.inspectionDouteuse = true;
      return !this.durci(profil);
    }
    const [cur = "", spec = "", image = "", agent = "", entree = "", durci = "", exec = "", nav = ""] = [
      ...decoderRemplace(out).trim().split("|"),
      "",
      "",
      "",
      "",
      "",
      "",
      "",
    ];
    if (spec !== RUN_SPEC || (image && image !== this.cfg.image) || !["", agentEmpreinte()].includes(agent))
      return false;
    if (entree !== this.empreinteEntree() || durci !== (this.durci(profil) ? "1" : "0")) return false;
    if (exec !== this.utilisateurExec()) return false;
    if (navigateur && nav !== navigateur) return false;
    if (!cur || cur === "<no value>") return !this.durci(profil);
    return cur === (await this.netcfgAttendu(profil)) || (await this.refuseDeja(profil, cur, signal));
  }

  /** Profil protégé dont seules les plages de la machine ont changé : à jour tant que le conteneur refuse déjà toutes celles du moment (une adresse disparue ne le fait pas recréer). */
  private async refuseDeja(profil: ProfilReseau, etiquette: string, signal?: AbortSignal): Promise<boolean> {
    if (protectionsDe(profil).length === 0 || !etiquette.startsWith(`${netcfgHash(profil)}-`)) return false;
    let voulues: string[];
    try {
      voulues = await this.plagesDuProfil(profil);
    } catch (e) {
      warnThrottled("[sandbox] network ranges unreadable, container treated as outdated", e);
      return false;
    }
    const [rc, out] = await this.appel(
      ["inspect", "--format", "{{range .Config.Env}}{{println .}}{{end}}", this.containerName],
      5,
      signal,
    );
    if (rc !== 0) return false;
    const ligne = decoderRemplace(out)
      .split("\n")
      .find((l) => l.startsWith("ELPIS_BLOCKED="));
    const posees = new Set((ligne ?? "").slice("ELPIS_BLOCKED=".length).split(" ").filter(Boolean));
    return voulues.every((r) => posees.has(r));
  }

  /** Empreinte du script de démarrage ; illisible (installation incomplète) : détail au journal, refus sobre. */
  private empreinteEntree(): string {
    try {
      return empreinteDemarrage();
    } catch (e) {
      journalDe("sandbox").warn(`[sandbox] script de démarrage illisible : ${(e as Error).message}`);
      throw new ExecError(DEMARRAGE_IMPOSSIBLE);
    }
  }

  /** `_stale` : à recréer, et l'image configurée disponible ; sinon recréation reportée (message gardé). */
  private async stale(signal?: AbortSignal): Promise<boolean> {
    if (await this.configMatches(signal)) {
      this.recreationReportee = "";
      return false;
    }
    try {
      await this.ensureImage(signal);
    } catch (e) {
      if (!(e instanceof ExecError)) throw e;
      journalDe("sandbox").warn(
        `[sandbox] ${this.containerName} : options périmées, recréation reportée (${e.message})`,
      );
      this.configVerified = false;
      this.configRetryAt = performance.now() / 1000 + reglagesBac.configRetryS;
      this.recreationReportee =
        `image ${this.cfg.image} absente : le conteneur de la sandbox date d'une ` +
        "version précédente et ne peut pas encore être recréé (fichiers, éditeur et " +
        "git indisponibles). Construisez l'image (./install.sh --sandbox build) ou " +
        "chargez son archive (deploy/docker/sandbox/load_image.sh), puis relancez.";
      return false;
    }
    this.recreationReportee = "";
    return true;
  }

  private async reconcileConfig(st: EtatBac, signal?: AbortSignal): Promise<EtatBac> {
    const attendu = await this.attente();
    this.configVerified = true;
    this.verifiePour = attendu;
    try {
      if (!(await this.stale(signal))) {
        if (this.inspectionDouteuse) {
          this.configVerified = false;
          this.configRetryAt = performance.now() / 1000 + reglagesBac.configRetryS;
        }
        return st;
      }
    } catch (e) {
      this.configVerified = false;
      throw e;
    }
    journalDe("sandbox").info(
      `[sandbox] ${this.containerName} : options de lancement ou config réseau (profil '${this.networkProfileId || "isolated"}') périmées → recréation`,
    );
    return sousVerrouDeCycle(
      this.userId,
      async () => {
        const cur = await this.status(signal);
        if (cur.running && (await this.stale(signal))) {
          try {
            this.preparerArbre();
          } catch (e) {
            this.configVerified = false;
            throw e;
          }
          await this.appel(["rm", "-fv", this.containerName], 10, signal);
          await this.create(signal);
        }
        return this.status(signal);
      },
      signal,
    );
  }

  /** `_reconcile_work_modes` : /work à l'UID du conteneur (0755) une fois par processus, tout l'arbre une fois par compte et par propriétaire. */
  private async reconcileWorkModes(signal?: AbortSignal): Promise<void> {
    if (this.modesVerified) return;
    this.modesVerified = true;
    const marqueur = path.posix.join(path.posix.dirname(this.sandboxPath), MODES_MARKER);
    const proprietaire = this.utilisateurExec();
    const faitPour = decoderRemplace(lireMarqueur(marqueur) ?? Buffer.alloc(0)).trim();
    const tout = faitPour !== proprietaire;
    try {
      await this.exigerEntree(null, signal);
      const [rc, , err] = await this.appel(
        [
          "exec",
          ...ENTREE_ROOT,
          this.containerName,
          "sh",
          "-c",
          SCRIPT_DROITS,
          "--",
          proprietaire,
          tout ? "1" : "0",
        ],
        tout ? 600 : 30,
        signal,
      );
      if (rc !== 0) {
        journalDe("sandbox").warn(
          `[sandbox] droits de /work non repris (${this.containerName}, rc=${rc}) : ${err.length ? safeSlice(decoderRemplace(err), 0, 200) : ""}`,
        );
      } else if (tout) {
        bestEffort("[sandbox] permissions marker not written", () => ecrireMarqueur(marqueur, proprietaire));
        for (const ancien of PERMS_MARKER_LEGACY) {
          bestEffort(
            "[sandbox] legacy permissions marker not removed",
            () => unlinkSync(path.posix.join(path.posix.dirname(marqueur), ancien)),
            (e) => isErrno(e, "ENOENT"),
          );
        }
      }
    } catch (e) {
      if (estAnnulation(e, signal)) {
        this.modesVerified = false;
        throw e;
      }
      journalDe("sandbox").warn(
        `[sandbox] droits de /work non repris (${this.containerName}) : ${(e as Error).message}`,
      );
    }
  }

  /** `daemon_reachable` : (vrai, version du serveur) ou (faux, première ligne de l'erreur). */
  async daemonReachable(): Promise<[boolean, string]> {
    const [rc, out, err] = await this.appel(["version", "--format", "{{.Server.Version}}"], 5);
    if (rc === 0) return [true, decoderUtf8(out).trim()];
    return [false, decoderRemplace(err).trim().split("\n")[0] ?? ""];
  }

  /** `ensure_running` : en marche, créé ou redémarré ; création sérialisée par compte (verrou de cycle de vie). */
  async ensureRunning(signal?: AbortSignal): Promise<EtatBac> {
    if (this.configVerified && this.verifiePour !== (await this.attente())) this.oublierVerifications();
    const cache = getReadinessCache();
    if (this.mountVerified && this.configVerified && cache.confirmedRunning(this.containerName))
      return etat({ exists: true, running: true, container_name: this.containerName });
    let st = await this.status(signal);
    if (st.running) {
      if (!this.mountVerified) st = await this.reconcileWorkMount(st, signal);
      if (st.running && !this.configVerified && performance.now() / 1000 >= this.configRetryAt)
        st = await this.reconcileConfig(st, signal);
      this.refuserPerime();
      if (st.running) {
        await this.reconcileWorkModes(signal);
        cache.recordRunning(this.containerName);
      }
      return st;
    }
    return sousVerrouDeCycle(
      this.userId,
      async () => {
        const cur = await this.status(signal);
        if (cur.running) {
          await this.reconcileWorkModes(signal);
          cache.recordRunning(this.containerName);
          return cur;
        }
        const res = await this.ensureRunningLocked(cur, signal);
        if (res.running) {
          await this.reconcileWorkModes(signal);
          cache.recordRunning(this.containerName);
        }
        return res;
      },
      signal,
    );
  }

  /** `_ensure_running_locked` : conteneur arrêté redémarré (137/143 sans OOM = arrêt, pas un crash) sur son seul /work, dossier de l'agent vidé d'abord, sinon recréé ; arbre refusé : gardé tel quel ; absent : créé. */
  async ensureRunningLocked(st: EtatBac, signal?: AbortSignal): Promise<EtatBac> {
    if (st.exists) {
      this.exigerMontages(true);
      const [rcInspect, outInspect] = await this.appel(
        ["inspect", "--format", "{{.State.ExitCode}}|{{.State.OOMKilled}}", this.containerName],
        5,
        signal,
      );
      let oom = false;
      let exitCode: number;
      try {
        const texte = decoderUtf8(outInspect).trim();
        const i = texte.indexOf("|");
        const code = i < 0 ? texte : texte.slice(0, i);
        const reste = i < 0 ? "" : texte.slice(i + 1);
        exitCode = rcInspect === 0 ? (exitCodeOf(code) ?? -1) : -1;
        oom = reste.trim().toLowerCase() === "true";
      } catch (e) {
        if (!(e instanceof ErreurDecodage)) throw e;
        exitCode = -1;
      }
      if ((exitCode === 137 || exitCode === 143) && !oom) exitCode = 0;
      const perime = exitCode === 0 && (await this.stale(signal));
      if (exitCode !== 0 || perime) {
        journalDe("sandbox").info(
          `[sandbox] container ${this.containerName} en état exited (code=${exitCode}${perime ? ", options périmées" : ""}) → destroy + recreate`,
        );
        this.preparerArbre();
        await this.appel(["rm", "-fv", this.containerName], 10, signal);
        await this.create(signal);
      } else {
        this.refuserPerime();
        if (!(await this.redemarrable(signal))) {
          journalDe("sandbox").info(
            `[sandbox] container ${this.containerName} arrêté, montages à revérifier → destroy + recreate`,
          );
          this.preparerArbre();
          await this.appel(["rm", "-fv", this.containerName], 10, signal);
          await this.create(signal);
          return this.status(signal);
        }
        viderDossierAgent(this.dossierAgent(), this.uidExec());
        const [rc, , err] = await this.appel(["start", this.containerName], 15, signal);
        if (rc !== 0) {
          journalDe("sandbox").warn(
            `[sandbox ${this.containerName}] start KO, recreate: ${decoderRemplace(err)}`,
          );
          this.preparerArbre();
          await this.appel(["rm", "-fv", this.containerName], 10, signal);
          await this.create(signal);
        }
      }
    } else {
      await this.create(signal);
    }
    return this.status(signal);
  }

  /** Conteneur durci (ni sudo ni racine modifiable) : quand sudo est refusé, et toujours pour un profil filtré. */
  durci(profil: ProfilReseau): boolean {
    return !this.cfg.allow_sudo || profilFiltre(profil);
  }

  /** Utilisateur des entrées du compte : `exec_user`, jamais root dans un conteneur durci. */
  utilisateurExec(): string {
    const u = this.cfg.exec_user || UTILISATEUR_IMAGE;
    return this.durci(this.networkProfile) ? utilisateurDurci(u) : u;
  }

  /** Vérifications du conteneur oubliées (profil ou réglages changés) : options relues, droits de /work et entrées revérifiés au prochain usage. */
  oublierVerifications(): void {
    this.configVerified = false;
    this.configRetryAt = 0;
    this.modesVerified = false;
    this.entreesVerifiees.clear();
  }

  /** Ce qui décide des options et des entrées du conteneur : durcissement, réseau (plages refusées relues), image, utilisateur. */
  private async attente(): Promise<string> {
    const profil = this.networkProfile;
    const reseau = await this.netcfgAttendu(profil);
    return [this.durci(profil) ? "1" : "0", reseau, this.cfg.image, this.utilisateurExec()].join("|");
  }

  /** Plages refusées par les protections du profil, relevées à l'instant ; erreur si la machine ne se lit pas. */
  private plagesDuProfil(profil: ProfilReseau): Promise<string[]> {
    return plagesRefusees(protectionsDe(profil), this.machine);
  }

  /** Étiquette `elpis.netcfg` qu'aurait un conteneur créé à l'instant ; machine illisible pour un profil protégé : `"!"` (jamais à jour). */
  private async netcfgAttendu(profil: ProfilReseau): Promise<string> {
    if (protectionsDe(profil).length === 0) return netcfgHash(profil);
    try {
      return etiquetteNetcfg(profil, await this.plagesDuProfil(profil));
    } catch (e) {
      warnThrottled("[sandbox] machine unreadable for a protected profile, label never current", e);
      return "!";
    }
  }

  /** `_build_run_args` : argv de `docker run`, pur (domaines résolus et plages refusées par les protections fournis par l'appelant). */
  buildRunArgs(
    profil: ProfilReseau,
    resolus: Readonly<Record<string, readonly string[]>> | null = null,
    refusees: readonly string[] = [],
  ): string[] {
    const durci = this.durci(profil);
    const args = [
      "run",
      "-d",
      "--init",
      "--no-healthcheck",
      "--entrypoint",
      "/bin/sh",
      "--name",
      this.containerName,
      "--label",
      label("user_id", String(this.userId)),
      "--label",
      label("username", this.entreeDuCompte()),
      "--security-opt",
      `no-new-privileges:${durci ? "true" : "false"}`,
      "--cap-drop",
      "ALL",
      ...(durci ? CAPABILITIES_DURCIES : CAPABILITIES_SUDO).flatMap((cap) => ["--cap-add", cap]),
      ...(durci ? optionsRacineDurcie(this.cfg.memory_mb) : []),
      "--tmpfs",
      "/run:rw,size=10m,mode=755",
      "--shm-size",
      "1g",
      "--memory",
      `${this.cfg.memory_mb}m`,
      "--memory-swap",
      `${this.cfg.memory_mb}m`,
      "--ulimit",
      "core=0:0",
      "--log-driver",
      "json-file",
      "--log-opt",
      "max-size=1m",
      "--log-opt",
      "max-file=2",
      "--cpus",
      fixedText(this.cfg.cpu_quota_pct / 100, 2),
      "--pids-limit",
      String(this.cfg.pids_max),
      "-e",
      `PATH=${PATH_SYSTEME}`,
      "-e",
      "HOME=/work",
      "-e",
      "LANG=C.UTF-8",
      "-e",
      "LC_ALL=C.UTF-8",
      "-e",
      "TZ=UTC",
      "-e",
      "MOZ_HEADLESS=1",
      "-v",
      `${this.sandboxPath}:/work:rw`,
      "-v",
      `${path.posix.join(path.posix.dirname(this.sandboxPath), AGENT_RUN_DIR)}:/run/elpis:rw`,
      "-v",
      `${agentDir()}:${AGENT_MOUNT}:ro`,
      "-v",
      `${path.posix.join(path.posix.dirname(path.posix.dirname(this.sandboxPath)), RELAY_DIR)}:${RELAY_MOUNT}:ro`,
      "--workdir",
      "/work",
    ];
    if (this.cfg.runtime) args.splice(2, 0, "--runtime", this.cfg.runtime);
    args.push(
      "--label",
      label("netcfg", etiquetteNetcfg(profil, refusees)),
      "--label",
      label("spec", RUN_SPEC),
      "--label",
      label("agent", agentEmpreinte()),
      "--label",
      label("entry", this.empreinteEntree()),
      "--label",
      label("durci", durci ? "1" : "0"),
      "--label",
      label("exec", this.utilisateurExec()),
    );
    if (profil.mode === "none") args.push("--network", "none");
    else args.push("--network", RESEAU_BACS);
    if (profil.mode === "allowlist_ip") {
      args.push("--cap-add", "NET_ADMIN", "-e", "ELPIS_NET_MODE=allowlist");
      const r = resolus ?? {};
      const permis: string[] = profil.ips.map((x) => x as string);
      for (const dom of profil.domains) {
        const ips = Object.hasOwn(r, dom) ? [...(r[dom] ?? [])] : [];
        permis.push(...ips);
        if (ips.length > 0) args.push("--add-host", `${dom}:${ips[0]}`);
      }
      const vus = new Set<string>();
      const uniques = permis.filter((x) => !vus.has(x) && vus.add(x) !== undefined);
      args.push("-e", `ELPIS_ALLOWLIST=${uniques.join(" ")}`);
      if (profil.ports.length > 0) args.push("-e", `ELPIS_ALLOWLIST_PORTS=${profil.ports.join(",")}`);
      if (profil.dns.length > 0) {
        args.push("-e", `ELPIS_DNS=${profil.dns.join(" ")}`);
        for (const ip of profil.dns) args.push("--dns", ip);
      } else args.push("--dns", DNS_DE_GARDE);
      if (profil.domains.length > 0) args.push("--label", label("resolved", etiquetteDomaines(r)));
    } else if (protectionsDe(profil).length > 0)
      args.push(
        "--cap-add",
        "NET_ADMIN",
        "-e",
        "ELPIS_NET_MODE=blocklist",
        "-e",
        `ELPIS_BLOCKED=${refusees.join(" ")}`,
      );
    const navigateur = montagesNavigateur();
    if (navigateur !== null)
      args.push(...navigateur, "-v", BROWSER_DATA, "--label", label("browser", empreinteNavigateur()));
    for (const a of this.cfg.extra_run_args) args.push(a);
    args.push(this.cfg.image, SCRIPT_DEMARRAGE, "sleep", "infinity");
    return args;
  }

  /** `_ensure_image` : image présente, sinon chargée depuis son archive ; `ExecError` si elle reste indisponible. */
  private async ensureImage(signal?: AbortSignal): Promise<void> {
    const [rc] = await this.appel(["image", "inspect", this.cfg.image], 10, signal);
    if (rc === 0) return;
    const st = await this.chargerImage(this.cfg.image, { blocking: true, ...(signal ? { signal } : {}) });
    if (st.status === "loading")
      throw new ExecError(
        `Le chargement de l'image '${this.cfg.image}' est toujours en cours (${st.progress_msg}). Réessayez dans quelques instants.`,
      );
    if (st.status !== "loaded")
      throw new ExecError(`Image '${this.cfg.image}' indisponible. ${st.error || st.progress_msg}`);
  }

  /** Réseau des bacs présent (créé au besoin, course entre processus tolérée) et relu après toute création ; refus s'il n'est pas exactement celui d'Elpis (pont, sans IPv6, sans trafic entre conteneurs). */
  private async ensureReseau(signal?: AbortSignal): Promise<void> {
    const lire = async (): Promise<string | null> => {
      const [rc, out] = await this.appel(
        ["network", "inspect", RESEAU_BACS, "--format", FORMAT_RESEAU],
        10,
        signal,
      );
      return rc === 0 ? decoderRemplace(out).trim() : null;
    };
    let vu = await lire();
    let erreur = "";
    if (vu === null) {
      const [, , err] = await this.appel(argvCreationReseau(), 20, signal);
      erreur = decoderRemplace(err).trim();
      vu = await lire();
    }
    if (vu === RESEAU_CONFORME) return;
    const motif =
      vu === null
        ? `création refusée : ${safeSlice(erreur, 0, 300)}`
        : `il existe en ${vu} au lieu de ${RESEAU_CONFORME} (docker network rm ${RESEAU_BACS} une fois les bacs arrêtés : il sera recréé)`;
    journalDe("sandbox").warn(`[sandbox] réseau Docker ${RESEAU_BACS} inutilisable : ${motif}`);
    throw new ExecError("Le réseau de la sandbox est indisponible. Demandez à votre administrateur.");
  }

  /** `_create` : idempotent face à une création concurrente ; journaux du conteneur rendus si l'entrypoint plante. */
  /** Adresses résolues réduites à celles que la sandbox peut épingler (`adressesEpinglables`) ; les autres sont signalées au journal. */
  private async epinglables(
    profil: ProfilReseau,
    resolus: Record<string, string[]>,
  ): Promise<Record<string, string[]>> {
    const h = await this.machine().catch((e: unknown) => {
      warnThrottled("[sandbox] machine addresses unreadable, pinning without them", e);
      return null;
    });
    const gardes: Record<string, string[]> = {};
    for (const [dom, ips] of Object.entries(resolus)) {
      const { gardees, ecartees } = adressesEpinglables(ips, profil.ips, h);
      if (ecartees.length > 0)
        journalDe("sandbox").warn(
          `[sandbox] profil ${profil.id} : domaine '${dom}' : ${ecartees.join(", ")} non épinglée(s) (${h === null ? "machine illisible" : "adresse locale, de la machine ou de métadonnées"}) ; à ajouter aux adresses du profil pour l'autoriser`,
        );
      if (gardees.length > 0) gardes[dom] = gardees;
    }
    return gardes;
  }

  /** Arbre du bac prêt avant tout retrait ni création de conteneur : contrôle (absents permis), racine, `/work`, dossier de l'agent, relais, puis contrôle entier ; un refus laisse le conteneur en place. */
  private preparerArbre(): void {
    this.exigerMontages(true);
    if (sousRacine(this.sandboxPath, config.SANDBOX_DIR)) racinePrivee(config.SANDBOX_DIR);
    mkdirSync(this.sandboxPath, { recursive: true });
    dossierAgentPret(this.dossierAgent());
    const dossierRelais = path.posix.join(
      path.posix.dirname(path.posix.dirname(this.sandboxPath)),
      RELAY_DIR,
    );
    try {
      if (!existsSync(dossierRelais) || !statSync(dossierRelais).isDirectory()) {
        mkdirSync(dossierRelais, { mode: 0o755 });
        chmodSync(dossierRelais, 0o755);
      }
    } catch (e) {
      journalDe("sandbox").warn(
        `[sandbox] dossier du relais Git ${dossierRelais} : ${messageErreurOs(e, dossierRelais)} : relancez sudo ./elpis service install`,
      );
      throw new ExecError(DEMARRAGE_IMPOSSIBLE);
    }
    this.exigerMontages();
  }

  private async create(signal?: AbortSignal): Promise<void> {
    const pre = await this.status(signal);
    if (pre.running) return;
    if (this.cfg.unreadableKeys.length > 0) {
      journalDe("sandbox").warn(
        `[sandbox] ${this.containerName} not created: ${this.cfg.unreadableKeys.join(", ")} unreadable in config.json`,
      );
      throw new ExecError(DEMARRAGE_IMPOSSIBLE);
    }
    this.entreesVerifiees.clear();
    await this.ensureImage(signal);
    this.preparerArbre();
    if (pre.exists) await this.appel(["rm", "-fv", this.containerName], 10, signal);
    const profil = this.networkProfile;
    let resolus: Record<string, string[]> = {};
    if (profil.mode === "allowlist_ip" && profil.domains.length > 0) {
      try {
        resolus = await this.resoudreDomaines(profil);
      } catch (e) {
        journalDe("sandbox").warn(
          `[sandbox] résolution domaines profil ${profil.id} KO : ${(e as Error).message}`,
        );
      }
      resolus = await this.epinglables(profil, resolus);
    }
    if (profil.mode !== "none") await this.ensureReseau(signal);
    let refusees: string[];
    try {
      refusees = await this.plagesDuProfil(profil);
    } catch (e) {
      journalDe("sandbox").warn(
        `[sandbox] profil ${profil.id} : protection « hôte » inapplicable (${(e as Error).message})`,
      );
      throw new ExecError("La sandbox ne peut pas démarrer. Demandez à votre administrateur.");
    }
    this.exigerMontages();
    viderDossierAgent(this.dossierAgent(), this.uidExec());
    const lancement = await verifierMontages(this.buildRunArgs(profil, resolus, refusees));
    for (const r of lancement.refus)
      journalDe("sandbox").warn(
        `[sandbox] ${this.containerName} : montage d'executors.extra_run_args écarté : ${r}`,
      );
    const [rc, , err] = await this.appel(lancement.args, 60, signal);
    if (rc !== 0) {
      const texte = decoderRemplace(err).trim();
      if (texte.toLowerCase().includes("already in use")) {
        const st = await this.status(signal);
        if (st.running) {
          journalDe("sandbox").info(
            `[sandbox] ${this.containerName} déjà créé par un appel concurrent — réutilisé`,
          );
          return;
        }
      }
      journalDe("sandbox").warn(
        `[sandbox] ${this.containerName} : docker run a échoué : ${safeSlice(texte, 0, 400)}`,
      );
      throw new ExecError(DEMARRAGE_IMPOSSIBLE);
    }
    if (reglagesBac.attenteCreationMs > 0) await attendre(reglagesBac.attenteCreationMs, signal);
    const [rcEtat, outEtat] = await this.appel(
      ["inspect", "--format", "{{.State.Status}}|{{.State.ExitCode}}", this.containerName],
      5,
      signal,
    );
    if (rcEtat === 0) {
      const etatTexte = decoderUtf8(outEtat).trim();
      if (etatTexte.startsWith("exited") || etatTexte.startsWith("dead")) {
        const [rcLogs, outLogs] = await this.appel(["logs", "--tail", "30", this.containerName], 5, signal);
        const texteLogs = rcLogs === 0 ? decoderRemplace(outLogs).trim() : "(logs indisponibles)";
        journalDe("sandbox").warn(
          `[sandbox] container ${this.containerName} a crashé (état=${etatTexte}). Logs:\n${safeSlice(texteLogs, -500)}`,
        );
        throw new ExecError(
          `Container a crashé au démarrage (état=${etatTexte}).`,
          safeSlice(texteLogs, -1500),
        );
      }
    }
    journalDe("sandbox").info(
      `[sandbox] container créé : ${this.containerName} pour user_id=${this.userId} (profil=${profil.id}, mode=${String(profil.mode)})`,
    );
  }

  /** Arrêt sous le verrou de cycle de vie ; cache de disponibilité oublié. */
  async stop(): Promise<void> {
    await sousVerrouDeCycle(this.userId, () => this.appel(["stop", "-t", "5", this.containerName], 15));
    this.entreesVerifiees.clear();
    getReadinessCache().recordStopped(this.containerName);
  }

  async destroy(): Promise<void> {
    await sousVerrouDeCycle(this.userId, () => this.appel(["rm", "-fv", this.containerName], 20));
    this.entreesVerifiees.clear();
    getReadinessCache().recordStopped(this.containerName);
  }

  /** `purge` (suppression d'un compte) : processus du compte tués, /work vidé par le root du conteneur (redémarré si l'arrêt l'a stoppé, recréé s'il ne monte pas `sandboxPath` même, revérifié juste avant chaque vidage), puis conteneur retiré. */
  async purge(): Promise<void> {
    let st = await this.ensureRunning();
    if (st.running && !(await this.workMountMatches(undefined, true))) {
      journalDe("sandbox").info(
        `[sandbox] ${this.containerName} : /work ne monte pas ${this.sandboxPath} → recréation avant de le vider`,
      );
      st = await sousVerrouDeCycle(this.userId, async () => {
        this.preparerArbre();
        await this.appel(["rm", "-fv", this.containerName], 10);
        await this.create();
        return this.status();
      });
    }
    if (!st.running) throw new ExecError(`${this.containerName} : conteneur arrêté, /work non vidé`);
    await this.exigerEntree(null);
    const uidExec = this.utilisateurExec().split(":", 1)[0] ?? "";
    if (/^[0-9]+$/u.test(uidExec) && uidExec !== "0")
      await this.appel(
        ["exec", ...ENTREE_ROOT, this.containerName, "pkill", "-KILL", "-U", `${uidExec},${BROWSER_UID}`],
        15,
      );
    const vider = async (): Promise<ReponseDocker> => {
      if (!(await this.workMountMatches(undefined, true)))
        throw new ExecError(`${this.containerName} : /work ne monte pas ${this.sandboxPath}, non vidé`);
      return this.appel(
        ["exec", ...ENTREE_ROOT, this.containerName, "find", "/work", "-xdev", "-mindepth", "1", "-delete"],
        600,
      );
    };
    let [rc, , err] = await vider();
    if (rc !== 0 && decoderRemplace(err).toLowerCase().includes("is not running")) {
      if ((await this.ensureRunning()).running) [rc, , err] = await vider();
    }
    if (rc !== 0)
      throw new ExecError(
        `${this.containerName} : /work non vidé : ${safeSlice(decoderRemplace(err).trim(), 0, 300)}`,
      );
    await this.destroy();
  }

  async restart(): Promise<EtatBac> {
    await this.destroy();
    return this.ensureRunning();
  }

  /** Conteneur durci : jamais d'usage ni de redémarrage d'un conteneur dont la recréation est reportée. */
  private refuserPerime(): void {
    if (this.recreationReportee && this.durci(this.networkProfile))
      throw new ExecError(this.recreationReportee);
  }

  /** Entrée vérifiée une fois par conteneur et par utilisateur (`null` : étape root de l'hôte, jamais dans un conteneur aux options périmées dont la recréation est reportée) ; refus si le conteneur garderait la main sur son filtre réseau. */
  private async exigerEntree(execUser: string | null, signal?: AbortSignal): Promise<void> {
    const cle = execUser ?? "";
    if (execUser === null && this.recreationReportee) {
      journalDe("sandbox").warn(
        `[sandbox] ${this.containerName} : étape root écartée (options du conteneur périmées, étiquette d'utilisateur comprise, recréation reportée)`,
      );
      throw new ExecError(BAC_A_RELANCER);
    }
    if (this.entreesVerifiees.has(cle)) return;
    const [rc, out] = await this.appel(["inspect", "--format", FORMAT_ENTREE, this.containerName], 5, signal);
    if (rc !== 0 || !entreePermise(decoderRemplace(out), execUser, this.durci(this.networkProfile))) {
      journalDe("sandbox").warn(
        `[sandbox] ${this.containerName} : entrée refusée (${rc !== 0 ? "inspection impossible" : "conteneur d'avant la mise à jour, options de sécurité surchargées, ou utilisateur root ou non numérique dans un conteneur durci"})`,
      );
      throw new ExecError(BAC_A_RELANCER);
    }
    this.entreesVerifiees.add(cle);
  }

  /** Client de l'agent de ce bac (fabrique posée par la composition) ; sans fabrique : `agent_unavailable`. */
  get agent(): AgentBac {
    if (this.agentClient === null) {
      const f = fabriqueAgent();
      if (f === null) throw erreurAgent("agent_unavailable", "client de l'agent non installé");
      this.agentClient = f(this);
    }
    return this.agentClient;
  }

  /** `start_agent` : agent lancé détaché sous `exec_user`, entré directement ; `replace` : agent figé tué d'abord. */
  async startAgent(replace = false): Promise<void> {
    if (this.recreationReportee) throw new ExecError(this.recreationReportee);
    const execUser = this.utilisateurExec();
    await this.exigerEntree(execUser);
    if (replace)
      await this.appel(
        ["exec", ...ENTREE_ROOT, this.containerName, "pkill", "-KILL", "-f", `${AGENT_MOUNT}/server.py`],
        10,
      );
    const [rc, , err] = await this.appel(
      [
        "exec",
        "-d",
        "--user",
        execUser,
        "-e",
        `PATH=${PATH_COMPTE}`,
        "-e",
        `NPM_CONFIG_PREFIX=${PREFIXE_NPM}`,
        this.containerName,
        "python3",
        "-I",
        "-S",
        `${AGENT_MOUNT}/server.py`,
        "--root",
        "/work",
        "--socket",
        AGENT_SOCKET,
      ],
      15,
    );
    if (rc !== 0)
      throw new ExecError(
        `Agent non démarré dans ${this.containerName} : ${safeSlice(decoderRemplace(err).trim(), 0, 300)}`,
      );
  }

  /** Browser service of the sandbox, started under its own account; its tokens go through standard input, hence in no environment nor argument. Returns the UID of that account on this host (rootless Docker and `userns-remap` shift it). */
  async startNavigateur(
    settings: Readonly<Record<string, string>>,
    tokens: readonly string[],
  ): Promise<number> {
    if (this.recreationReportee) throw new ExecError(this.recreationReportee);
    await this.exigerEntree(BROWSER_USER);
    // Only this host can remove a socket that another account left there.
    rmSync(path.posix.join(this.dossierAgent(), NOMS_HOTE.socket), { force: true });
    const env = Object.entries({ PATH: PATH_SYSTEME, ...settings }).flatMap(([k, v]) => ["-e", `${k}=${v}`]);
    const [rc, out, err] = await this.cli.call(
      ["exec", "-i", "--user", BROWSER_USER, ...env, this.containerName, "sh", "-c", SCRIPT_NAVIGATEUR],
      { timeoutS: 15, entree: Buffer.from(`${tokens.join(" ")}\n`) },
    );
    if (rc !== 0)
      throw new ExecError(
        `Service navigateur non démarré dans ${this.containerName} : ${safeSlice(decoderRemplace(err).trim(), 0, 300)}`,
      );
    const probe = path.posix.join(this.dossierAgent(), path.posix.basename(decoderRemplace(out).trim()));
    const { uid } = lstatSync(probe);
    rmSync(probe);
    return uid;
  }

  /** Arrête le service navigateur du bac (TERM au processus du service). */
  async stopNavigateur(): Promise<void> {
    try {
      await this.exigerEntree(null);
    } catch (e) {
      warnThrottled("[sandbox] browser service not stopped, root entry unavailable", e);
      return;
    }
    await this.appel(
      ["exec", ...ENTREE_ROOT, this.containerName, "pkill", "-TERM", "-f", MONTAGES_NAVIGATEUR.bundle],
      10,
    );
  }

  /** Activité du compte poussée au bac (outils pw_* compris), sans l'attendre. */
  marquerActivite(): void {
    this.activite();
  }

  /** Activité poussée à l'agent, sans l'attendre (le GC d'inactivité lit le mtime de /work). */
  private activite(): void {
    try {
      this.agent.hello().catch(traceActivite);
    } catch (e) {
      traceActivite(e);
    }
  }

  /** `exec` : commande dans le conteneur sous l'UID du compte, sans étape root (umask 0022, `timeout` côté conteneur), sortie bornée ; avec `signal`, l'abandon tue aussi la commande dans le conteneur (le client `docker exec` tué ne l'arrête pas). */
  async exec(cmd: readonly string[], options: OptionsExec = {}): Promise<ExecResult> {
    const signal = options.signal;
    const st = await this.ensureRunning(signal);
    if (!st.running) throw new ExecError(`Container ${this.containerName} n'a pas pu démarrer`);
    if (this.recreationReportee && this.durci(this.networkProfile))
      throw new ExecError(this.recreationReportee);
    const delai = options.timeoutS || this.cfg.timeout_s;
    this.activite();
    const execUser = this.utilisateurExec();
    await this.exigerEntree(execUser, signal);
    const args = ["exec", "--user", execUser, "--workdir", options.workdirInContainer ?? "/work"];
    if (options.stdin !== undefined) args.push("-i");
    const env = new Map(Object.entries(options.env ?? {}));
    if (!env.has("PATH")) env.set("PATH", PATH_COMPTE);
    if (!env.has("GIT_CONFIG_COUNT")) {
      env.set("GIT_CONFIG_COUNT", "1");
      env.set("GIT_CONFIG_KEY_0", "safe.directory");
      env.set("GIT_CONFIG_VALUE_0", "*");
    }
    for (const [k, v] of env) args.push("-e", `${k}=${v}`);
    const idExec = signal === undefined ? null : randomUUID();
    args.push(
      this.containerName,
      "sh",
      "-c",
      ENVELOPPE_EXEC,
      idExec ?? "--",
      String(Math.trunc(delai)),
      ...cmd,
    );
    signal?.throwIfAborted();
    const t0 = performance.now();
    const proc = this.cli.lancer(args, { entree: options.stdin !== undefined });
    const max = execCaptureMaxBytes();
    const sortie = new CaptureBornee(max);
    const erreur = new CaptureBornee(max);
    const pomper = async (flux: AsyncIterable<Buffer>, nom: "stdout" | "stderr", tampon: CaptureBornee) => {
      for await (const data of flux) {
        tampon.add(data);
        if (options.onChunk === undefined) continue;
        try {
          options.onChunk(nom, data);
        } catch (e) {
          warnThrottled("[sandbox] exec chunk callback failed", e);
        }
      }
    };
    const nourrir = async (): Promise<void> => {
      if (options.stdin === undefined || proc.stdin === null) return;
      const entree = proc.stdin;
      await new Promise<void>((fin) => {
        entree.once("error", () => fin());
        entree.end(options.stdin, () => fin());
      });
    };
    let codeFin: number | null = null;
    const travaux = Promise.all([
      nourrir(),
      pomper(proc.stdout, "stdout", sortie),
      pomper(proc.stderr, "stderr", erreur),
      proc.fin.then((c) => {
        codeFin = c;
      }),
    ]);
    let timedOut = false;
    let minuterie: NodeJS.Timeout | undefined;
    let surAbandon: (() => void) | undefined;
    const issue = await new Promise<"fini" | "delai" | "annule" | { erreur: unknown }>((fin) => {
      travaux.then(
        () => fin("fini"),
        (e: unknown) => fin({ erreur: e }),
      );
      const filet = (delai + 10) * 1000;
      if (filet <= 2_147_483_647) minuterie = setTimeout(() => fin("delai"), filet);
      surAbandon = () => fin("annule");
      signal?.addEventListener("abort", surAbandon, { once: true });
    });
    clearTimeout(minuterie);
    if (surAbandon) signal?.removeEventListener("abort", surAbandon);
    if (issue !== "fini") {
      proc.tuer();
      proc.stdout.destroy();
      proc.stderr.destroy();
      await Promise.race([
        proc.fin.catch((e: unknown) => debugClass("[sandbox] exec process ended after the kill", e)),
        attendre(reglagesBac.attenteTueMs),
      ]);
      if (issue === "annule") {
        if (idExec !== null) await this.tuerExec(idExec, execUser);
        throw signal?.reason as Error;
      }
      if (issue !== "delai") throw issue.erreur;
      timedOut = true;
    } else if (codeFin === 124) timedOut = true;
    const out = sortie.value();
    const err = erreur.value();
    const rc = codeFin;
    if (rc !== null && rc !== 0 && rc !== 124) {
      const bas = decoderRemplace(err).toLowerCase();
      if (bas.includes("no such container") || bas.includes("is not running"))
        getReadinessCache().recordStopped(this.containerName);
    }
    return {
      returncode: rc ?? -1,
      stdout: out,
      stderr: err,
      duration_s: (performance.now() - t0) / 1000,
      timed_out: timedOut,
      executor_tag: `docker.user.${this.username}`,
      container_id: st.container_id,
    };
  }

  /** Tue dans le conteneur les processus de l'exec `id` (même mécanisme que le délai) ; au mieux : une panne du démon laisse la commande finir d'elle-même à son délai. */
  private async tuerExec(id: string, utilisateur: string): Promise<void> {
    try {
      await this.appel(
        ["exec", "--user", utilisateur, this.containerName, "sh", "-c", SCRIPT_TUER_EXEC, "tuer-exec", id],
        reglagesBac.tuerExecS,
      );
    } catch (e) {
      journalDe("sandbox").warn(`[sandbox] exec ${id} non tué dans ${this.containerName} : ${String(e)}`);
    }
  }

  /** `stats` : `docker stats --no-stream` du conteneur, `{}` en cas d'échec. */
  async stats(): Promise<unknown> {
    const [rc, out] = await this.appel(
      ["stats", "--no-stream", "--format", FORMAT_STATS, this.containerName],
      10,
    );
    if (rc !== 0) return {};
    try {
      return JSON.parse(decoderUtf8(out).trim()) as unknown;
    } catch (e) {
      warnThrottled("[sandbox] docker stats output unreadable", e);
      return {};
    }
  }
}

/** Ping failure: an absent agent or a stopped container is expected (debug), anything else warns; class and code only. */
function traceActivite(e: unknown): void {
  if (estErreurAgent(e) && (e.code === "agent_unavailable" || e.code === "container_down"))
    debugClass("[sandbox] activity ping skipped", e);
  else warnClass("[sandbox] activity ping not sent", e);
}

function attendre(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((ok, ko) => {
    if (signal?.aborted) return ko(signal.reason as Error);
    const t = setTimeout(() => {
      signal?.removeEventListener("abort", annuler);
      ok();
    }, ms);
    const annuler = (): void => {
      clearTimeout(t);
      ko(signal?.reason as Error);
    };
    signal?.addEventListener("abort", annuler, { once: true });
  });
}
