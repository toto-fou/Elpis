// SPDX-License-Identifier: MIT
/** apps/core/src/ops/sauvegarde-distante.ts — envoi des sauvegardes (sftp par clé, dossier monté, rsync par mot de passe), planification et boucle de main (ops/backup_remote.py, ops/backup_scheduler.py). */
import { spawn } from "node:child_process";
import {
  accessSync,
  chmodSync,
  closeSync,
  constants,
  copyFileSync,
  fchmodSync,
  fchownSync,
  lstatSync,
  mkdtempSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { constants as constantesOs, tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as attendre } from "node:timers/promises";

import {
  bestEffort,
  ecrireSecret,
  estDict,
  estErreurAnnulation,
  FlottantPy,
  gidGroupeCle,
  isErrno,
  modePartage,
  pyJsonDumps,
  veritePy,
  warnThrottled,
  safeSlice,
  trimEndChars,
  trimWhiteSpace,
} from "@elpis/common";
import type { Dict } from "@elpis/common";
import {
  config,
  lireConfigDisque,
  configFile,
  configFileOf,
  pyJoin,
  readJsonFile,
  sousVerrouConfigJson,
  writeConfigJson,
  writeTextAtomic,
} from "@elpis/config";
import type { Base } from "@elpis/db";
import { VerrouFichier } from "@elpis/locks";

import type { CycleDeVie } from "../cycle";
import type { Journal } from "../journal";
import { lireConfigPourEcrire } from "../admin/aides";
import { estErreurOs } from "./erreurs-os";
import { readLastSend } from "./last-send-schema";
import type { LastSend } from "./last-send-schema";
import { mkdirParentsPy } from "./restauration";
import { backupIncomplete, creerTemporaire, estPortee, makeBackupZip, SCOPES } from "./sauvegarde";

export const CONNECTORS = ["sftp", "mounted", "rsync"] as const;
export const SCHEDULE_UNITS: Readonly<Record<string, number>> = { hours: 3600, days: 86400 };
export const RETRY_AFTER_FAIL_S = 3600;
export const TICK_SECONDS = 60;
const HOST_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;
const USER_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/u;
const PATH_RE = /^[A-Za-z0-9._/-]+$/u;
const SSH_ASKPASS_BODY = "#!/bin/sh\nprintf '%s\\n' \"$ELPIS_BACKUP_SSH_PASS\"\n";

let horloge: () => number = () => Date.now() / 1000;

/** Horloge en secondes (tests) ; `null` la rend au système. */
export function reglerSauvegardeDistantePourTests(o: { horloge?: (() => number) | null }): void {
  if (o.horloge !== undefined) horloge = o.horloge ?? (() => Date.now() / 1000);
}

function userDb(): string {
  return pyJoin(config.PROJECT_ROOT, "user_db");
}

export function defaultKeyPath(): string {
  return pyJoin(userDb(), ".backup_ssh_key");
}

export function defaultKnownHosts(): string {
  return pyJoin(userDb(), ".backup_known_hosts");
}

export function rsyncPasswordPath(): string {
  return pyJoin(userDb(), ".backup_rsync_password");
}

export function sendLockPath(): string {
  return pyJoin(userDb(), ".backup_send.lock");
}

/** Dernier envoi, écrit par main (envoi planifié) comme par la console (envoi manuel) : hors de config.json, que la console seule écrit quand chaque service a son compte. */
export function lastSendPath(): string {
  return pyJoin(userDb(), ".backup_last_send.json");
}

/** `backup.remote` brut de config.json relu sur disque (`{}` s'il manque). */
function remoteBrut(): Dict {
  const lu = lireConfigDisque() ?? {};
  const backup = get(lu, "backup", {});
  const brut = estDict(backup) ? get(backup, "remote", {}) : {};
  return estDict(brut) ? brut : {};
}

/** Dernier envoi : fichier d'état, sinon l'ancien `backup.remote.last_send` de config.json (avant le premier envoi qui l'y remplace). */
export function lireDernierEnvoi(remote: Dict): Dict {
  const etat = readJsonFile(lastSendPath());
  if (Object.keys(etat).length) return etat;
  return estDict(remote["last_send"]) ? remote["last_send"] : {};
}

/** `os.path.exists` : toute erreur vaut faux. */
function existeOs(p: string): boolean {
  if (!p.isWellFormed() || p.includes("\0")) return false;
  return (
    bestEffort(
      "[backup] stat path",
      () => {
        statSync(p);
        return true;
      },
      estErreurOs,
    ) ?? false
  );
}

function get(d: Dict, cle: string, defaut: unknown): unknown {
  return Object.hasOwn(d, cle) ? d[cle] : defaut;
}

/** `backup.remote` as the operations code reads it: trimmed, clamped, with its defaults; no secret. */
export type RemoteConfig = {
  enabled: boolean;
  connector: string;
  scope: string;
  host: string;
  port: number;
  user: string;
  remote_path: string;
  dest_path: string;
  strict_host_key_checking: boolean;
  schedule_enabled: boolean;
  schedule_every: number;
  schedule_unit: string;
  key_path: string;
  known_hosts: string;
  timeout_sec: number;
  last_send: Pick<LastSend, "at" | "ok" | "ok_at" | "trigger" | "filename" | "error">;
};

type UnreadableKey = "connector" | "scope" | "known_hosts" | "key_path";
const UNREADABLE_KEYS: readonly UnreadableKey[] = ["connector", "scope", "known_hosts", "key_path"];

/** Text keys that were present and not text, per normalized configuration: the configuration is invalid while any is listed (never a guessed default). Kept off the object so it is neither stored nor shown. */
const unreadableOf = new WeakMap<RemoteConfig, readonly UnreadableKey[]>();

const clamp = (n: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, n));

/** `normalize_remote_config` : `backup.remote` (config.json or an incoming form) through the config schema, then trimmed and clamped. */
export function normalizeRemoteConfig(raw: unknown): RemoteConfig {
  const r = configFileOf({ backup: { remote: raw } }).backup.remote;
  const last = readLastSend(estDict(raw) ? raw["last_send"] : undefined);
  const unit = trimWhiteSpace(r.schedule_unit) || "days";
  const unreadable = UNREADABLE_KEYS.filter(
    (k) => estDict(raw) && raw[k] !== null && raw[k] !== undefined && typeof raw[k] !== "string",
  );
  const normalized: RemoteConfig = {
    enabled: r.enabled,
    connector: trimWhiteSpace(r.connector) || "sftp",
    scope: trimWhiteSpace(r.scope) || "full",
    host: trimWhiteSpace(r.host),
    port: r.port === 0 ? 22 : clamp(r.port, 1, 65535),
    user: trimWhiteSpace(r.user),
    remote_path: trimWhiteSpace(r.remote_path),
    dest_path: trimWhiteSpace(r.dest_path),
    strict_host_key_checking: r.strict_host_key_checking,
    schedule_enabled: r.schedule_enabled,
    schedule_every: r.schedule_every === 0 ? 1 : clamp(r.schedule_every, 1, 999),
    schedule_unit: Object.hasOwn(SCHEDULE_UNITS, unit) ? unit : "days",
    key_path: trimWhiteSpace(r.key_path) || defaultKeyPath(),
    known_hosts: trimWhiteSpace(r.known_hosts) || defaultKnownHosts(),
    timeout_sec: r.timeout_sec === 0 ? 300 : clamp(r.timeout_sec, 10, 3600),
    last_send: {
      at: last.at,
      ok: last.ok,
      ok_at: last.ok_at,
      trigger: last.trigger,
      filename: last.filename,
      error: last.error,
    },
  };
  unreadableOf.set(normalized, unreadable);
  return normalized;
}

/** `next_run_at` : prochain envoi automatique (secondes), `null` hors planification. */
export function nextRunAt(cfg: RemoteConfig, now: number | null = null): number | null {
  if (!(cfg.enabled && cfg.schedule_enabled)) return null;
  const t = now ?? horloge();
  const intervalle = cfg.schedule_every * (SCHEDULE_UNITS[cfg.schedule_unit] ?? 86400);
  const at = cfg.last_send.at;
  if (!at) return t;
  if (cfg.last_send.ok === false) return at + Math.min(intervalle, RETRY_AFTER_FAIL_S);
  return at + intervalle;
}

/** `get_remote_config` : `backup.remote` relu et normalisé (dernier envoi du fichier d'état), présence de la clé et du mot de passe, prochaine échéance. */
function currentRemoteConfig(): RemoteConfig {
  const brut = remoteBrut();
  return normalizeRemoteConfig({ ...brut, last_send: lireDernierEnvoi(brut) });
}

export function getRemoteConfig(): Dict {
  const cfg = currentRemoteConfig();
  const prochain = nextRunAt(cfg);
  return {
    ...cfg,
    key_present: Boolean(cfg.key_path) && existeOs(cfg.key_path),
    password_present: existeOs(rsyncPasswordPath()),
    next_run_at: prochain === null ? null : new FlottantPy(prochain),
  };
}

/** `validate_remote_config` : (ok, message) selon le connecteur. */
export function validateRemoteConfig(cfg: RemoteConfig): [boolean, string] {
  const v = (k: "host" | "user" | "remote_path" | "known_hosts" | "dest_path"): string => cfg[k];
  const connecteur = cfg.connector;
  const unreadable = unreadableOf.get(cfg) ?? [];
  if (!(CONNECTORS as readonly string[]).includes(connecteur)) return [false, "Connecteur invalide"];
  if (!(SCOPES as readonly string[]).includes(cfg.scope)) return [false, "Scope invalide"];
  if (unreadable.includes("connector")) return [false, "Connecteur invalide"];
  if (unreadable.includes("scope")) return [false, "Scope invalide"];
  if (connecteur !== "mounted" && unreadable.includes("known_hosts"))
    return [false, "Chemin known_hosts invalide"];
  if (connecteur === "sftp" && unreadable.includes("key_path")) return [false, "Chemin de clé invalide"];
  if (connecteur === "rsync") {
    if (!v("host") || !HOST_RE.test(v("host")))
      return [false, "Adresse invalide (caractères autorisés : lettres, chiffres, . _ -)"];
    if (!v("user") || !USER_RE.test(v("user"))) return [false, "Utilisateur invalide"];
    if (!v("remote_path") || !PATH_RE.test(v("remote_path")))
      return [false, "Chemin cible invalide (pas d'espace ni de métacaractère)"];
    if (!PATH_RE.test(v("known_hosts"))) return [false, "Chemin known_hosts invalide"];
  } else if (connecteur === "sftp") {
    if (!v("host") || !HOST_RE.test(v("host")))
      return [false, "Hôte invalide (caractères autorisés : lettres, chiffres, . _ -)"];
    if (!v("user") || !USER_RE.test(v("user"))) return [false, "Utilisateur invalide"];
    if (!v("remote_path") || !PATH_RE.test(v("remote_path")))
      return [false, "Chemin distant invalide (pas d'espace ni de métacaractère)"];
  } else if (!v("dest_path") || !PATH_RE.test(v("dest_path"))) {
    return [false, "Dossier de destination invalide"];
  }
  return [true, ""];
}

/** `save_remote_config` : champs entrants fusionnés sous `backup.remote`, `last_send` existant préservé ; la réponse porte le dernier envoi du fichier d'état. */
export async function saveRemoteConfig(entrant: unknown): Promise<Dict> {
  const cfg = normalizeRemoteConfig(entrant);
  const unreadable = unreadableOf.get(cfg) ?? [];
  await sousVerrouConfigJson(() => {
    const complet = lireConfigPourEcrire();
    const backup: Dict = estDict(complet["backup"]) ? complet["backup"] : {};
    const prec: Dict = estDict(backup["remote"]) ? backup["remote"] : {};
    const written: Dict = { ...cfg };
    if (estDict(entrant)) for (const k of unreadable) written[k] = entrant[k];
    if (estDict(prec["last_send"])) written["last_send"] = prec["last_send"];
    backup["remote"] = written;
    complet["backup"] = backup;
    writeConfigJson(complet);
  });
  const etat = readJsonFile(lastSendPath());
  const withState: Dict = { ...cfg, ...(Object.keys(etat).length ? { last_send: etat } : {}) };
  const key = cfg.key_path;
  return {
    ...withState,
    key_present: Boolean(key) && existeOs(key),
    password_present: existeOs(rsyncPasswordPath()),
  };
}

/** A secret of the remote backup that cannot be stored: its text holds a line break or a lone surrogate. */
export class BackupSecretError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BackupSecretError";
  }
}

/** `str.encode("utf-8")` d'un texte écrit : une demi-paire isolée lève l'`UnicodeEncodeError` (ValueError) de Python. */
export function encoderTexte(s: string): Buffer {
  const points = Array.from(s);
  const i = points.findIndex((c) => /^\p{Cs}$/u.test(c));
  if (i < 0) return Buffer.from(s, "utf8");
  let j = i;
  while (j < points.length && /^\p{Cs}$/u.test(points[j] as string)) j++;
  const hex = (c: string): string => `\\u${(c.codePointAt(0) ?? 0).toString(16).padStart(4, "0")}`;
  const raison =
    j - i === 1
      ? `'utf-8' codec can't encode character '${hex(points[i] as string)}' in position ${i}: surrogates not allowed`
      : `'utf-8' codec can't encode characters in position ${i}-${j - 1}: surrogates not allowed`;
  throw new BackupSecretError(raison);
}

/** Secret de la sauvegarde distante (exclusif, aucun lien suivi) : 0600 ; sous le groupe de clé (lu par main et la console), à ce groupe, droits d'un fichier existant à ce compte gardés dans la limite de 0640, sinon 0640. */
function ecrireSecretSauvegarde(chemin: string, corps: Buffer): void {
  const gid = gidGroupeCle();
  if (gid === null) return ecrireSecret(chemin, corps, 0o600);
  let mode = 0o640;
  try {
    const st = lstatSync(chemin);
    if (st.isFile() && st.uid === process.geteuid?.()) mode = st.mode & 0o640;
  } catch (e) {
    if ((e as { code?: unknown }).code !== "ENOENT") throw e;
  }
  ecrireSecret(chemin, corps, mode, gid);
}

/** `known_hosts` absent sous le groupe de clé : créé vide (groupe de clé, 0660) avant qu'OpenSSH y ajoute un hôte, hors de portée de l'hôte d'outils ; au mieux. */
function assurerKnownHosts(cfg: RemoteConfig): void {
  const gid = gidGroupeCle();
  const chemin = cfg.known_hosts;
  if (gid === null || !chemin) return;
  const ouvert = bestEffort(
    "[backup] create known_hosts",
    () =>
      openSync(
        chemin,
        constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
        0o600,
      ),
    (e) => isErrno(e, "EEXIST"),
  );
  if (ouvert === undefined) return;
  const fd = ouvert;
  try {
    fchownSync(fd, -1, gid);
    fchmodSync(fd, 0o660);
  } catch (e) {
    warnThrottled("[backup] known_hosts group setup failed, file removed", e);
    rmSync(chemin, { force: true });
  } finally {
    closeSync(fd);
  }
}

/** `store_ssh_key` : clé privée en fichier secret (`ecrireSecretSauvegarde`) ; rend son chemin. */
export function storeSshKey(contenu: string, keyPath?: string): string {
  const chemin = keyPath || currentRemoteConfig().key_path;
  mkdirParentsPy(path.dirname(chemin));
  const corps = encoderTexte(contenu.endsWith("\n") ? contenu : `${contenu}\n`);
  ecrireSecretSauvegarde(chemin, corps);
  return chemin;
}

/** `store_rsync_password` : mot de passe en fichier secret (`ecrireSecretSauvegarde`), vide = retrait ; vrai s'il est désormais enregistré. */
export function storeRsyncPassword(motDePasse: string): boolean {
  const chemin = rsyncPasswordPath();
  if (!motDePasse) {
    try {
      unlinkSync(chemin);
    } catch (e) {
      if ((e as { code?: unknown }).code !== "ENOENT") throw e;
    }
    return false;
  }
  if (motDePasse.includes("\n") || motDePasse.includes("\r"))
    throw new BackupSecretError("Le mot de passe ne peut pas contenir de saut de ligne");
  mkdirParentsPy(path.dirname(chemin));
  ecrireSecretSauvegarde(chemin, encoderTexte(`${motDePasse}\n`));
  return true;
}

interface Sortie {
  code: number;
  stdout: Buffer;
  stderr: Buffer;
}

/** Processus sans shell, entrée fermée ; `null` au-delà du délai (tué). Une commande introuvable lève ENOENT. */
function lancer(argv: readonly string[], delaiS: number, env?: NodeJS.ProcessEnv): Promise<Sortie | null> {
  return new Promise((resolu, rejete) => {
    const enfant = spawn(argv[0] as string, argv.slice(1), {
      stdio: ["ignore", "pipe", "pipe"],
      env: env ?? process.env,
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    enfant.stdout.on("data", (b: Buffer) => out.push(b));
    enfant.stderr.on("data", (b: Buffer) => err.push(b));
    let expire = false;
    const minuteur = setTimeout(() => {
      expire = true;
      enfant.kill("SIGKILL");
    }, delaiS * 1000);
    enfant.once("error", (e) => {
      clearTimeout(minuteur);
      rejete(e);
    });
    enfant.once("close", (code, signal) => {
      clearTimeout(minuteur);
      if (expire) return resolu(null);
      resolu({
        code: code ?? -(signal ? constantesOs.signals[signal] : 0),
        stdout: Buffer.concat(out),
        stderr: Buffer.concat(err),
      });
    });
  });
}

/** `_run` : (ok, première ligne de stderr) ; commande introuvable et délai dépassé rendus en message. */
export async function executerCommande(
  argv: readonly string[],
  delaiS: number,
  env?: NodeJS.ProcessEnv,
): Promise<[boolean, string]> {
  let sortie: Sortie | null;
  try {
    sortie = await lancer(argv, delaiS, env);
  } catch (e) {
    if ((e as { code?: unknown }).code === "ENOENT")
      return [false, `Commande introuvable : [Errno 2] No such file or directory: '${argv[0] ?? ""}'`];
    throw e;
  }
  if (sortie === null) return [false, "Délai dépassé"];
  if (sortie.code === 0) return [true, ""];
  const premiere = sortie.stderr.toString("utf8").trim().split("\n")[0] ?? "";
  const msg = safeSlice(premiere, 0, 300);
  return [false, msg || `Échec (code ${sortie.code})`];
}

/** `key_fingerprint` : `ssh-keygen -lf` (best-effort, `null` si absente ou en échec). */
export async function keyFingerprint(keyPath?: string): Promise<string | null> {
  return (
    (await bestEffort("[backup] key fingerprint", async () => {
      const chemin = keyPath || currentRemoteConfig().key_path;
      if (!chemin || !existeOs(chemin)) return null;
      const sortie = await lancer(["ssh-keygen", "-lf", chemin], 10);
      if (sortie === null) return null;
      return sortie.stdout.toString("utf8").trim() || null;
    })) ?? null
  );
}

function sshOpts(cfg: RemoteConfig): string[] {
  const strict = cfg.strict_host_key_checking ? "accept-new" : "no";
  return [
    "-o",
    "BatchMode=yes",
    "-o",
    `StrictHostKeyChecking=${strict}`,
    "-o",
    `UserKnownHostsFile=${cfg.known_hosts}`,
    "-o",
    "ConnectTimeout=10",
    "-o",
    "PreferredAuthentications=publickey",
    "-o",
    "IdentitiesOnly=yes",
    "-i",
    cfg.key_path,
  ];
}

/** `f` avec une config dont la clé est privée : celle de la config si elle l'est déjà (0600), sinon une copie 0600 dans un dossier 0700 du temporaire (OpenSSH refuse une clé lisible par le groupe), retirée après l'appel. */
async function avecClePrivee<T>(cfg: RemoteConfig, f: (cfg: RemoteConfig) => Promise<T>): Promise<T> {
  const cle = cfg.key_path;
  const mode = bestEffort(
    "[backup] stat ssh key",
    () => statSync(cle).mode,
    (e) => isErrno(e, "ENOENT"),
  );
  if (mode === undefined || (mode & 0o077) === 0) return f(cfg);
  const dossier = mkdtempSync(path.join(tmpdir(), "elpis-cle-ssh-"));
  try {
    const copie = path.join(dossier, "cle");
    writeFileSync(copie, readFileSync(cle), { mode: 0o600, flag: "wx" });
    return await f({ ...cfg, key_path: copie });
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
}

function rstripBarres(s: string): string {
  return trimEndChars(s, "/");
}

export function buildTestArgv(cfg: RemoteConfig): string[] {
  const rp = cfg.remote_path;
  return [
    "ssh",
    ...sshOpts(cfg),
    "-p",
    String(cfg.port),
    `${cfg.user}@${cfg.host}`,
    `test -d ${rp} && test -w ${rp}`,
  ];
}

export function buildSendArgv(cfg: RemoteConfig, local: string, nom: string): string[] {
  const dest = `${cfg.user}@${cfg.host}:${rstripBarres(cfg.remote_path)}/${nom}`;
  return ["scp", "-q", ...sshOpts(cfg), "-P", String(cfg.port), local, dest];
}

function rsyncSshCmd(cfg: RemoteConfig): string {
  const strict = cfg.strict_host_key_checking ? "accept-new" : "no";
  return [
    "ssh",
    "-p",
    String(cfg.port),
    "-o",
    `StrictHostKeyChecking=${strict}`,
    "-o",
    `UserKnownHostsFile=${cfg.known_hosts}`,
    "-o",
    "ConnectTimeout=10",
    "-o",
    "PreferredAuthentications=password,keyboard-interactive",
    "-o",
    "PubkeyAuthentication=no",
    "-o",
    "NumberOfPasswordPrompts=1",
    "-o",
    "LogLevel=ERROR",
  ].join(" ");
}

export function buildRsyncTestArgv(cfg: RemoteConfig): string[] {
  const dest = `${cfg.user}@${cfg.host}:${rstripBarres(cfg.remote_path)}/`;
  return ["rsync", "--timeout=20", "-e", rsyncSshCmd(cfg), "--list-only", "--", dest];
}

export function buildRsyncSendArgv(cfg: RemoteConfig, local: string, nom: string): string[] {
  const dest = `${cfg.user}@${cfg.host}:${rstripBarres(cfg.remote_path)}/${nom}`;
  const delai = Math.max(10, cfg.timeout_sec);
  return ["rsync", `--timeout=${delai}`, "-e", rsyncSshCmd(cfg), "-t", "--", local, dest];
}

/** `Path.read_text(encoding="utf-8")` : UTF-8 strict (ValueError), fins de ligne universelles. */
function lireTexte(chemin: string): string {
  let texte: string;
  try {
    texte = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(readFileSync(chemin));
  } catch (e) {
    if (estErreurOs(e)) throw e;
    throw new Error(`'utf-8' codec can't decode ${chemin}`, { cause: e });
  }
  return texte.replace(/\r\n?/gu, "\n");
}

/** `_SshPassword` : script askpass temporaire (0700) et environnement portant le mot de passe ; `null` sans mot de passe enregistré. */
async function avecMotDePasse<T>(f: (env: NodeJS.ProcessEnv | null) => Promise<T>): Promise<T> {
  let mdp: string;
  try {
    mdp = lireTexte(rsyncPasswordPath()).replace(/\n+$/u, "");
  } catch (e) {
    if (!estErreurOs(e)) throw e;
    return f(null);
  }
  const script = creerTemporaire(tmpdir(), ".sh", "elpis_askpass_");
  try {
    writeFileSync(script, SSH_ASKPASS_BODY);
    chmodSync(script, 0o700);
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      SSH_ASKPASS: script,
      SSH_ASKPASS_REQUIRE: "force",
      ELPIS_BACKUP_SSH_PASS: mdp,
    };
    delete env["DISPLAY"];
    return await f(env);
  } finally {
    rmSync(script, { force: true });
  }
}

/** `_ssh_error` : première ligne d'erreur ssh/rsync en message lisible (brute sinon). */
export function sshError(msg: string): string {
  const m = (msg || "").toLowerCase();
  if (m.includes("permission denied") || m.includes("authentication failed"))
    return "Identifiants refusés (utilisateur ou mot de passe).";
  if (m.includes("connection refused")) return "Connexion refusée : aucun serveur SSH sur ce port.";
  if (
    m.includes("timed out") ||
    m.includes("no route to host") ||
    m.includes("could not resolve") ||
    m.includes("name or service not known")
  )
    return "Serveur injoignable (adresse ou réseau).";
  if (m.includes("host key verification failed") || m.includes("remote host identification has changed"))
    return "L'empreinte du serveur a changé (known_hosts) : connexion refusée.";
  if (m.includes("no such file or directory") || m.includes("change_dir"))
    return "Dossier cible introuvable sur le serveur.";
  if (
    m.includes("command not found") ||
    m.includes("rsync: not found") ||
    m.includes("protocol version mismatch")
  )
    return "rsync absent sur le serveur distant.";
  return msg;
}

function dossierInscriptible(d: string): boolean {
  const estDossier = bestEffort("[backup] stat destination", () => statSync(d).isDirectory(), estErreurOs);
  if (estDossier !== true) return false;
  return (
    bestEffort(
      "[backup] check destination writable",
      () => {
        accessSync(d, constants.W_OK);
        return true;
      },
      estErreurOs,
    ) ?? false
  );
}

/** `run_test` : connexion ou destination testée selon le connecteur. */
export async function runTest(): Promise<Dict> {
  const cfg = currentRemoteConfig();
  const [ok, err] = validateRemoteConfig(cfg);
  if (!ok) return { ok: false, error: err };
  if (cfg.connector === "mounted") {
    const d = cfg.dest_path;
    const estDossier = bestEffort("[backup] stat destination", () => statSync(d).isDirectory(), estErreurOs);
    if (estDossier !== true) return { ok: false, error: "Dossier introuvable (monté ?)" };
    if (!dossierInscriptible(d)) return { ok: false, error: "Dossier non inscriptible" };
    return { ok: true, error: "" };
  }
  assurerKnownHosts(cfg);
  if (cfg.connector === "rsync") {
    return avecMotDePasse(async (env) => {
      if (env === null) return { ok: false, error: "Mot de passe absent — enregistrez-le d'abord." };
      const [ok2, msg] = await executerCommande(buildRsyncTestArgv(cfg), 40, env);
      return { ok: ok2, error: sshError(msg) };
    });
  }
  if (!existeOs(cfg.key_path)) return { ok: false, error: "Clé SSH absente — téléverse-la d'abord." };
  const [ok2, msg] = await avecClePrivee(cfg, (c) => executerCommande(buildTestArgv(c), 20));
  return { ok: ok2, error: msg };
}

/** `_record_last_send` : dernier envoi persisté (best-effort) dans son fichier d'état, sous le verrou d'envoi de l'appelant ; `ok_at` garde le dernier succès. */
export async function recordLastSend(
  ok: boolean,
  nom: string,
  erreur: string,
  trigger = "manual",
  incomplete = false,
  journal?: Journal,
): Promise<void> {
  try {
    const prec = lireDernierEnvoi(remoteBrut());
    const now = horloge();
    const etat: Dict = {
      at: new FlottantPy(now),
      ok,
      filename: nom,
      error: erreur,
      trigger,
      incomplete,
      ok_at: new FlottantPy(ok ? now : readLastSend(prec).ok_at),
    };
    const chemin = lastSendPath();
    writeTextAtomic(chemin, `${pyJsonDumps(etat, { ensureAscii: false })}\n`);
    chmodSync(chemin, modePartage(0o600));
  } catch (e) {
    journal?.debug({ err: e }, "[backup_remote] last_send non persisté");
  }
}

export interface OptionsEnvoi {
  readonly trigger?: string;
  readonly journal?: Journal;
}

/** `run_send` : un envoi à la fois entre les process (verrou de fichier pris sans attente), archive toujours supprimée. */
export async function runSend(base: Base, scope: unknown, options: OptionsEnvoi = {}): Promise<SendResult> {
  const verrou = new VerrouFichier(sendLockPath(), { battement: true });
  let pris: boolean;
  try {
    mkdirParentsPy(path.dirname(sendLockPath()));
    pris = await verrou.essayer();
  } catch (e) {
    if (!estErreurOs(e)) throw e;
    pris = false;
  }
  if (!pris) return { ok: false, error: "Un envoi est déjà en cours." };
  try {
    return await envoyer(base, scope, options.trigger ?? "manual", options.journal);
  } catch (e) {
    const erreur = e instanceof Error ? e.message : String(e);
    await recordLastSend(false, "", erreur, options.trigger ?? "manual", false, options.journal);
    return { ok: false, error: erreur };
  } finally {
    await verrou.rendre();
  }
}

/** The outcome of one send: `incomplete` when the archive was written without some account's /work. */
type SendResult = { ok: boolean; error: string; filename?: string; incomplete?: boolean };

async function envoyer(base: Base, scope: unknown, trigger: string, journal?: Journal): Promise<SendResult> {
  const cfg = currentRemoteConfig();
  const [ok, err] = validateRemoteConfig(cfg);
  if (!ok) return { ok: false, error: err };
  const portee = veritePy(scope) ? scope : cfg.scope;
  if (!estPortee(portee)) return { ok: false, error: "Scope invalide" };
  // Envoi planifié : le journal de sécurité n'y part que sur demande (sa copie de référence est celle du collecteur).
  const inclureAudit = configFile().backup.remote.include_audit;
  const { chemin, nom } = await makeBackupZip(base, portee, {
    ...(journal ? { journal } : {}),
    inclureAudit,
  });
  let res: SendResult;
  try {
    if (cfg.connector === "mounted") {
      const dest = cfg.dest_path;
      if (!dossierInscriptible(dest)) res = { ok: false, error: "Dossier de destination indisponible" };
      else {
        const final = path.join(dest, nom);
        const part = `${final}.part`;
        try {
          copyFileSync(chemin, part);
          const st = statSync(chemin);
          chmodSync(part, st.mode & 0o7777);
          utimesSync(part, st.atime, st.mtime);
          renameSync(part, final);
        } catch (e) {
          rmSync(part, { force: true });
          throw e;
        }
        res = { ok: true, error: "", filename: nom };
      }
    } else if (cfg.connector === "rsync") {
      assurerKnownHosts(cfg);
      res = await avecMotDePasse(async (env) => {
        if (env === null) return { ok: false, error: "Mot de passe absent" };
        const [ok2, msg] = await executerCommande(
          buildRsyncSendArgv(cfg, chemin, nom),
          cfg.timeout_sec + 30,
          env,
        );
        return { ok: ok2, error: sshError(msg), filename: ok2 ? nom : "" };
      });
    } else if (!existeOs(cfg.key_path)) {
      res = { ok: false, error: "Clé SSH absente" };
    } else {
      assurerKnownHosts(cfg);
      const [ok2, msg] = await avecClePrivee(cfg, (c) =>
        executerCommande(buildSendArgv(c, chemin, nom), cfg.timeout_sec),
      );
      res = { ok: ok2, error: msg, filename: ok2 ? nom : "" };
    }
  } finally {
    rmSync(chemin, { force: true });
  }
  if (res.ok && backupIncomplete(nom))
    res = {
      ...res,
      ok: false,
      incomplete: true,
      error:
        "Sauvegarde incomplète : /work d'au moins un compte non sauvegardé " +
        "(sandboxes indisponibles ?) — voir backup-warnings.txt",
    };
  await recordLastSend(res.ok, res.filename ?? "", res.error, trigger, res.incomplete === true, journal);
  return res;
}

/** `due_now` : un envoi planifié est dû (configuration relue et valide). */
export function dueNow(now: number | null = null): boolean {
  const cfg = currentRemoteConfig();
  const [ok] = validateRemoteConfig(cfg);
  if (!ok) return false;
  const prochain = nextRunAt(cfg, now);
  return prochain !== null && (now ?? horloge()) >= prochain;
}

/** `run_if_due` : un tour de boucle ; vrai si un envoi a été tenté. */
export async function runIfDue(base: Base, journal: Journal): Promise<boolean> {
  if (!dueNow()) return false;
  const res = await runSend(base, null, { trigger: "schedule", journal });
  if (res.ok) journal.info(`[backup] envoi planifié réussi : ${res.filename ?? ""}`);
  else journal.warn(`[backup] envoi planifié en échec : ${res.error}`);
  return true;
}

export interface DependancesBoucleSauvegarde {
  readonly base: Base;
  readonly journal: Journal;
  readonly arret: AbortSignal;
  /** Élection du process qui envoie (`try_acquire_cron_lock`) ; défaut : ce process. */
  readonly leader?: () => boolean | Promise<boolean>;
  readonly tickMs?: number;
}

/** `_backup_loop` : un tour par minute, envoi si dû, toute erreur journalisée sans arrêter la boucle. */
export async function boucleSauvegarde(dep: DependancesBoucleSauvegarde): Promise<void> {
  for (;;) {
    try {
      await attendre(dep.tickMs ?? TICK_SECONDS * 1000, undefined, { signal: dep.arret });
    } catch (e) {
      if (dep.arret.aborted || estErreurAnnulation(e)) return;
      throw e;
    }
    try {
      if (dep.leader && !(await dep.leader())) continue;
      await runIfDue(dep.base, dep.journal);
    } catch (e) {
      dep.journal.warn(`[backup] erreur de boucle : ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

/** `start_backup_scheduler` : boucle de fond de main, arrêtée avec le process. */
export function demarrerSauvegardes(
  cycle: CycleDeVie,
  base: Base,
  journal: Journal,
  leader?: () => boolean | Promise<boolean>,
): void {
  cycle.auDemarrage(
    "sauvegarde distante",
    () => {
      journal.info("[backup] planificateur de sauvegarde distante démarré.");
      return boucleSauvegarde({ base, journal, arret: cycle.signalArret, ...(leader ? { leader } : {}) });
    },
    { modes: ["main"], arrierePlan: true },
  );
}
