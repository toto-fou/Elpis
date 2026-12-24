// SPDX-License-Identifier: MIT
/** apps/core/src/ops/remote-backup.ts — sending backups (sftp with a key, mounted folder, rsync with a password), scheduling and main's loop. */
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
  mkdirSync,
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
import { constants as osConstants, tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import {
  bestEffort,
  ecrireSecret,
  estDict,
  estErreurAnnulation,
  gidGroupeCle,
  isErrno,
  modePartage,
  safeSlice,
  trimEndChars,
  trimWhiteSpace,
  warnThrottled,
} from "@elpis/common";
import type { Dict } from "@elpis/common";
import {
  configFile,
  configFileOf,
  inUserDb,
  lireConfigDisque,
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
import { errorText, estErreurOs } from "./erreurs-os";
import { readLastSend } from "./last-send-schema";
import type { LastSend } from "./last-send-schema";
import { backupIncomplete, createTemporary, isBackupScope, makeBackupZip, SCOPES } from "./backup";

const CONNECTORS = ["sftp", "mounted", "rsync"] as const;
const SCHEDULE_UNITS: Readonly<Record<string, number>> = { hours: 3600, days: 86400 };
const RETRY_AFTER_FAIL_S = 3600;
const TICK_SECONDS = 60;
const HOST_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;
const USER_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/u;
const PATH_RE = /^[A-Za-z0-9._/-]+$/u;
const SSH_ASKPASS_BODY = "#!/bin/sh\nprintf '%s\\n' \"$ELPIS_BACKUP_SSH_PASS\"\n";

let clock: () => number = () => Date.now() / 1000;

/** Clock in seconds (tests); `null` gives it back to the system. */
export function configureRemoteBackupForTests(o: { clock?: (() => number) | null }): void {
  if (o.clock !== undefined) clock = o.clock ?? (() => Date.now() / 1000);
}

function defaultKeyPath(): string {
  return inUserDb(".backup_ssh_key");
}

function defaultKnownHosts(): string {
  return inUserDb(".backup_known_hosts");
}

export function rsyncPasswordPath(): string {
  return inUserDb(".backup_rsync_password");
}

export function sendLockPath(): string {
  return inUserDb(".backup_send.lock");
}

/** Last send, written by main (scheduled) and by the console (manual): outside config.json, which only the console writes when each service has its own account. */
export function lastSendPath(): string {
  return inUserDb(".backup_last_send.json");
}

/** Raw `backup.remote` of config.json read again from disk (`{}` if missing). */
function rawRemote(): Dict {
  const stored = lireConfigDisque() ?? {};
  const backup = get(stored, "backup", {});
  const raw = estDict(backup) ? get(backup, "remote", {}) : {};
  return estDict(raw) ? raw : {};
}

/** Last send: state file, else the former `backup.remote.last_send` of config.json (until the first send that replaces it). */
function lastSendState(remote: Dict): Dict {
  const state = readJsonFile(lastSendPath());
  if (Object.keys(state).length) return state;
  return estDict(remote["last_send"]) ? remote["last_send"] : {};
}

/** Whether the path exists: any error counts as no. */
function pathExists(p: string): boolean {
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

function get(d: Dict, key: string, fallback: unknown): unknown {
  return Object.hasOwn(d, key) ? d[key] : fallback;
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

/** `backup.remote` (config.json or an incoming form) through the config schema, then trimmed and clamped. */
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

/** Next automatic send (seconds), `null` without a schedule. */
export function nextRunAt(cfg: RemoteConfig, now: number | null = null): number | null {
  if (!(cfg.enabled && cfg.schedule_enabled)) return null;
  const t = now ?? clock();
  const interval = cfg.schedule_every * (SCHEDULE_UNITS[cfg.schedule_unit] ?? 86400);
  const at = cfg.last_send.at;
  if (!at) return t;
  if (cfg.last_send.ok === false) return at + Math.min(interval, RETRY_AFTER_FAIL_S);
  return at + interval;
}

/** `backup.remote` read again and normalized (last send from the state file), presence of the key and password, next due time. */
function currentRemoteConfig(): RemoteConfig {
  const raw = rawRemote();
  return normalizeRemoteConfig({ ...raw, last_send: lastSendState(raw) });
}

export function getRemoteConfig(): Dict {
  const cfg = currentRemoteConfig();
  const next = nextRunAt(cfg);
  return {
    ...cfg,
    key_present: Boolean(cfg.key_path) && pathExists(cfg.key_path),
    password_present: pathExists(rsyncPasswordPath()),
    next_run_at: next,
  };
}

/** (ok, message) according to the connector. */
export function validateRemoteConfig(cfg: RemoteConfig): [boolean, string] {
  const v = (k: "host" | "user" | "remote_path" | "known_hosts" | "dest_path"): string => cfg[k];
  const connector = cfg.connector;
  const unreadable = unreadableOf.get(cfg) ?? [];
  if (!(CONNECTORS as readonly string[]).includes(connector)) return [false, "Connecteur invalide"];
  if (!(SCOPES as readonly string[]).includes(cfg.scope)) return [false, "Scope invalide"];
  if (unreadable.includes("connector")) return [false, "Connecteur invalide"];
  if (unreadable.includes("scope")) return [false, "Scope invalide"];
  if (connector !== "mounted" && unreadable.includes("known_hosts"))
    return [false, "Chemin known_hosts invalide"];
  if (connector === "sftp" && unreadable.includes("key_path")) return [false, "Chemin de clé invalide"];
  if (connector === "rsync") {
    if (!v("host") || !HOST_RE.test(v("host")))
      return [false, "Adresse invalide (caractères autorisés : lettres, chiffres, . _ -)"];
    if (!v("user") || !USER_RE.test(v("user"))) return [false, "Utilisateur invalide"];
    if (!v("remote_path") || !PATH_RE.test(v("remote_path")))
      return [false, "Chemin cible invalide (pas d'espace ni de métacaractère)"];
    if (!PATH_RE.test(v("known_hosts"))) return [false, "Chemin known_hosts invalide"];
  } else if (connector === "sftp") {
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

/** Incoming fields merged under `backup.remote`, the existing `last_send` kept; the reply carries the last send of the state file. */
export async function saveRemoteConfig(incoming: unknown): Promise<Dict> {
  const cfg = normalizeRemoteConfig(incoming);
  const unreadable = unreadableOf.get(cfg) ?? [];
  await sousVerrouConfigJson(() => {
    const full = lireConfigPourEcrire();
    const backup: Dict = estDict(full["backup"]) ? full["backup"] : {};
    const previous: Dict = estDict(backup["remote"]) ? backup["remote"] : {};
    const written: Dict = { ...cfg };
    if (estDict(incoming)) for (const k of unreadable) written[k] = incoming[k];
    if (estDict(previous["last_send"])) written["last_send"] = previous["last_send"];
    backup["remote"] = written;
    full["backup"] = backup;
    writeConfigJson(full);
  });
  const state = readJsonFile(lastSendPath());
  const withState: Dict = { ...cfg, ...(Object.keys(state).length ? { last_send: state } : {}) };
  const key = cfg.key_path;
  return {
    ...withState,
    key_present: Boolean(key) && pathExists(key),
    password_present: pathExists(rsyncPasswordPath()),
  };
}

/** A secret of the remote backup that cannot be stored: its text holds a line break or a lone surrogate. */
export class BackupSecretError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BackupSecretError";
  }
}

/** UTF-8 encoding of a written text: a lone surrogate half throws. */
function encodeText(s: string): Buffer {
  const points = Array.from(s);
  const i = points.findIndex((c) => /^\p{Cs}$/u.test(c));
  if (i < 0) return Buffer.from(s, "utf8");
  let j = i;
  while (j < points.length && /^\p{Cs}$/u.test(points[j] as string)) j++;
  const hex = (c: string): string => `\\u${(c.codePointAt(0) ?? 0).toString(16).padStart(4, "0")}`;
  const reason =
    j - i === 1
      ? `lone surrogate '${hex(points[i] as string)}' at position ${i}, not encodable as UTF-8`
      : `lone surrogates at positions ${i}-${j - 1}, not encodable as UTF-8`;
  throw new BackupSecretError(reason);
}

/** Remote backup secret (exclusive, no link followed): 0600; under the key group (read by main and the console), in that group, keeping the rights of an existing file of this account up to 0640, else 0640. */
function writeBackupSecret(filePath: string, body: Buffer): void {
  const gid = gidGroupeCle();
  if (gid === null) return ecrireSecret(filePath, body, 0o600);
  let mode = 0o640;
  try {
    const st = lstatSync(filePath);
    if (st.isFile() && st.uid === process.geteuid?.()) mode = st.mode & 0o640;
  } catch (e) {
    if ((e as { code?: unknown }).code !== "ENOENT") throw e;
  }
  ecrireSecret(filePath, body, mode, gid);
}

/** `known_hosts` missing under the key group: created empty (key group, 0660) before OpenSSH adds a host, out of the tool host's reach; best effort. */
function ensureKnownHosts(cfg: RemoteConfig): void {
  const gid = gidGroupeCle();
  const filePath = cfg.known_hosts;
  if (gid === null || !filePath) return;
  const opened = bestEffort(
    "[backup] create known_hosts",
    () =>
      openSync(
        filePath,
        constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
        0o600,
      ),
    (e) => isErrno(e, "EEXIST"),
  );
  if (opened === undefined) return;
  const fd = opened;
  try {
    fchownSync(fd, -1, gid);
    fchmodSync(fd, 0o660);
  } catch (e) {
    warnThrottled("[backup] known_hosts group setup failed, file removed", e);
    rmSync(filePath, { force: true });
  } finally {
    closeSync(fd);
  }
}

/** Private key as a secret file (`writeBackupSecret`); returns its path. */
export function storeSshKey(content: string, keyPath?: string): string {
  const filePath = keyPath || currentRemoteConfig().key_path;
  mkdirSync(path.dirname(filePath), { recursive: true });
  const body = encodeText(content.endsWith("\n") ? content : `${content}\n`);
  writeBackupSecret(filePath, body);
  return filePath;
}

/** Password as a secret file (`writeBackupSecret`), empty = removal; true if it is now stored. */
export function storeRsyncPassword(password: string): boolean {
  const filePath = rsyncPasswordPath();
  if (!password) {
    try {
      unlinkSync(filePath);
    } catch (e) {
      if ((e as { code?: unknown }).code !== "ENOENT") throw e;
    }
    return false;
  }
  if (password.includes("\n") || password.includes("\r"))
    throw new BackupSecretError("Le mot de passe ne peut pas contenir de saut de ligne");
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeBackupSecret(filePath, encodeText(`${password}\n`));
  return true;
}

interface ProcessResult {
  code: number;
  stdout: Buffer;
  stderr: Buffer;
}

/** Process without a shell, input closed; `null` past the timeout (killed). A missing command throws ENOENT. */
function spawnProcess(
  argv: readonly string[],
  timeoutS: number,
  env?: NodeJS.ProcessEnv,
): Promise<ProcessResult | null> {
  return new Promise((resolve, reject) => {
    const child = spawn(argv[0] as string, argv.slice(1), {
      stdio: ["ignore", "pipe", "pipe"],
      env: env ?? process.env,
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on("data", (b: Buffer) => out.push(b));
    child.stderr.on("data", (b: Buffer) => err.push(b));
    let expired = false;
    const timer = setTimeout(() => {
      expired = true;
      child.kill("SIGKILL");
    }, timeoutS * 1000);
    child.once("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.once("close", (code, signal) => {
      clearTimeout(timer);
      if (expired) return resolve(null);
      resolve({
        code: code ?? -(signal ? osConstants.signals[signal] : 0),
        stdout: Buffer.concat(out),
        stderr: Buffer.concat(err),
      });
    });
  });
}

/** (ok, first line of stderr); a missing command and an exceeded timeout are returned as messages. */
export async function runCommand(
  argv: readonly string[],
  timeoutS: number,
  env?: NodeJS.ProcessEnv,
): Promise<[boolean, string]> {
  let result: ProcessResult | null;
  try {
    result = await spawnProcess(argv, timeoutS, env);
  } catch (e) {
    if ((e as { code?: unknown }).code === "ENOENT") return [false, `Commande introuvable : ${errorText(e)}`];
    throw e;
  }
  if (result === null) return [false, "Délai dépassé"];
  if (result.code === 0) return [true, ""];
  const firstLine = result.stderr.toString("utf8").trim().split("\n")[0] ?? "";
  const msg = safeSlice(firstLine, 0, 300);
  return [false, msg || `Échec (code ${result.code})`];
}

/** `ssh-keygen -lf` (best effort, `null` if missing or failed). */
export async function keyFingerprint(keyPath?: string): Promise<string | null> {
  return (
    (await bestEffort("[backup] key fingerprint", async () => {
      const filePath = keyPath || currentRemoteConfig().key_path;
      if (!filePath || !pathExists(filePath)) return null;
      const result = await spawnProcess(["ssh-keygen", "-lf", filePath], 10);
      if (result === null) return null;
      return result.stdout.toString("utf8").trim() || null;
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

/** `f` with a config whose key is private: the config's own if already so (0600), else a 0600 copy in a 0700 temporary folder (OpenSSH refuses a group-readable key), removed after the call. */
async function withPrivateKey<T>(cfg: RemoteConfig, f: (cfg: RemoteConfig) => Promise<T>): Promise<T> {
  const key = cfg.key_path;
  const mode = bestEffort(
    "[backup] stat ssh key",
    () => statSync(key).mode,
    (e) => isErrno(e, "ENOENT"),
  );
  if (mode === undefined || (mode & 0o077) === 0) return f(cfg);
  const dir = mkdtempSync(path.join(tmpdir(), "elpis-cle-ssh-"));
  try {
    const copy = path.join(dir, "cle");
    writeFileSync(copy, readFileSync(key), { mode: 0o600, flag: "wx" });
    return await f({ ...cfg, key_path: copy });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function stripTrailingSlashes(s: string): string {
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

export function buildSendArgv(cfg: RemoteConfig, local: string, name: string): string[] {
  const dest = `${cfg.user}@${cfg.host}:${stripTrailingSlashes(cfg.remote_path)}/${name}`;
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
  const dest = `${cfg.user}@${cfg.host}:${stripTrailingSlashes(cfg.remote_path)}/`;
  return ["rsync", "--timeout=20", "-e", rsyncSshCmd(cfg), "--list-only", "--", dest];
}

export function buildRsyncSendArgv(cfg: RemoteConfig, local: string, name: string): string[] {
  const dest = `${cfg.user}@${cfg.host}:${stripTrailingSlashes(cfg.remote_path)}/${name}`;
  const timeout = Math.max(10, cfg.timeout_sec);
  return ["rsync", `--timeout=${timeout}`, "-e", rsyncSshCmd(cfg), "-t", "--", local, dest];
}

/** Strict UTF-8 read of a text file, universal line endings. */
function readText(filePath: string): string {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(readFileSync(filePath));
  } catch (e) {
    if (estErreurOs(e)) throw e;
    throw new Error(`invalid UTF-8 in ${filePath}`, { cause: e });
  }
  return text.replace(/\r\n?/gu, "\n");
}

/** Temporary askpass script (0700) and environment carrying the password; `null` without a stored password. */
async function withPassword<T>(f: (env: NodeJS.ProcessEnv | null) => Promise<T>): Promise<T> {
  let password: string;
  try {
    password = readText(rsyncPasswordPath()).replace(/\n+$/u, "");
  } catch (e) {
    if (!estErreurOs(e)) throw e;
    return f(null);
  }
  const script = createTemporary(tmpdir(), ".sh", "elpis_askpass_");
  try {
    writeFileSync(script, SSH_ASKPASS_BODY);
    chmodSync(script, 0o700);
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      SSH_ASKPASS: script,
      SSH_ASKPASS_REQUIRE: "force",
      ELPIS_BACKUP_SSH_PASS: password,
    };
    delete env["DISPLAY"];
    return await f(env);
  } finally {
    rmSync(script, { force: true });
  }
}

/** First ssh/rsync error line as a readable message (raw otherwise). */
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

function isWritableDir(d: string): boolean {
  const isDir = bestEffort("[backup] stat destination", () => statSync(d).isDirectory(), estErreurOs);
  if (isDir !== true) return false;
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

/** Connection or destination tested according to the connector. */
export async function runTest(): Promise<Dict> {
  const cfg = currentRemoteConfig();
  const [ok, err] = validateRemoteConfig(cfg);
  if (!ok) return { ok: false, error: err };
  if (cfg.connector === "mounted") {
    const d = cfg.dest_path;
    const isDir = bestEffort("[backup] stat destination", () => statSync(d).isDirectory(), estErreurOs);
    if (isDir !== true) return { ok: false, error: "Dossier introuvable (monté ?)" };
    if (!isWritableDir(d)) return { ok: false, error: "Dossier non inscriptible" };
    return { ok: true, error: "" };
  }
  ensureKnownHosts(cfg);
  if (cfg.connector === "rsync") {
    return withPassword(async (env) => {
      if (env === null) return { ok: false, error: "Mot de passe absent — enregistrez-le d'abord." };
      const [ok2, msg] = await runCommand(buildRsyncTestArgv(cfg), 40, env);
      return { ok: ok2, error: sshError(msg) };
    });
  }
  if (!pathExists(cfg.key_path)) return { ok: false, error: "Clé SSH absente — téléverse-la d'abord." };
  const [ok2, msg] = await withPrivateKey(cfg, (c) => runCommand(buildTestArgv(c), 20));
  return { ok: ok2, error: msg };
}

/** Last send stored (best effort) in its state file, under the caller's send lock; `ok_at` keeps the last success. */
export async function recordLastSend(
  ok: boolean,
  name: string,
  error: string,
  trigger = "manual",
  incomplete = false,
  journal?: Journal,
): Promise<void> {
  try {
    const previous = lastSendState(rawRemote());
    const now = clock();
    const state: Dict = {
      at: now,
      ok,
      filename: name,
      error,
      trigger,
      incomplete,
      ok_at: ok ? now : readLastSend(previous).ok_at,
    };
    const filePath = lastSendPath();
    writeTextAtomic(filePath, `${JSON.stringify(state)}\n`);
    chmodSync(filePath, modePartage(0o600));
  } catch (e) {
    journal?.debug({ err: e }, "[backup_remote] last_send non persisté");
  }
}

interface SendOptions {
  readonly trigger?: string;
  readonly journal?: Journal;
}

/** One send at a time across processes (file lock taken without waiting), archive always removed. */
export async function runSend(base: Base, scope: unknown, options: SendOptions = {}): Promise<SendResult> {
  const lock = new VerrouFichier(sendLockPath(), { battement: true });
  let acquired: boolean;
  try {
    mkdirSync(path.dirname(sendLockPath()), { recursive: true });
    acquired = await lock.essayer();
  } catch (e) {
    if (!estErreurOs(e)) throw e;
    acquired = false;
  }
  if (!acquired) return { ok: false, error: "Un envoi est déjà en cours." };
  try {
    return await send(base, scope, options.trigger ?? "manual", options.journal);
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    await recordLastSend(false, "", error, options.trigger ?? "manual", false, options.journal);
    return { ok: false, error };
  } finally {
    await lock.rendre();
  }
}

/** The outcome of one send: `incomplete` when the archive was written without some account's /work. */
type SendResult = { ok: boolean; error: string; filename?: string; incomplete?: boolean };

async function send(base: Base, scope: unknown, trigger: string, journal?: Journal): Promise<SendResult> {
  const cfg = currentRemoteConfig();
  const [ok, err] = validateRemoteConfig(cfg);
  if (!ok) return { ok: false, error: err };
  const wanted = scope === undefined || scope === null || scope === "" ? cfg.scope : scope;
  if (!isBackupScope(wanted)) return { ok: false, error: "Scope invalide" };
  // Scheduled send: the security log goes there only on demand (its reference copy is the collector's).
  const includeAudit = configFile().backup.remote.include_audit;
  const { file: filePath, name } = await makeBackupZip(base, wanted, {
    ...(journal ? { journal } : {}),
    includeAudit,
  });
  let res: SendResult;
  try {
    if (cfg.connector === "mounted") {
      const dest = cfg.dest_path;
      if (!isWritableDir(dest)) res = { ok: false, error: "Dossier de destination indisponible" };
      else {
        const final = path.join(dest, name);
        const part = `${final}.part`;
        try {
          copyFileSync(filePath, part);
          const st = statSync(filePath);
          chmodSync(part, st.mode & 0o7777);
          utimesSync(part, st.atime, st.mtime);
          renameSync(part, final);
        } catch (e) {
          rmSync(part, { force: true });
          throw e;
        }
        res = { ok: true, error: "", filename: name };
      }
    } else if (cfg.connector === "rsync") {
      ensureKnownHosts(cfg);
      res = await withPassword(async (env) => {
        if (env === null) return { ok: false, error: "Mot de passe absent" };
        const [ok2, msg] = await runCommand(
          buildRsyncSendArgv(cfg, filePath, name),
          cfg.timeout_sec + 30,
          env,
        );
        return { ok: ok2, error: sshError(msg), filename: ok2 ? name : "" };
      });
    } else if (!pathExists(cfg.key_path)) {
      res = { ok: false, error: "Clé SSH absente" };
    } else {
      ensureKnownHosts(cfg);
      const [ok2, msg] = await withPrivateKey(cfg, (c) =>
        runCommand(buildSendArgv(c, filePath, name), cfg.timeout_sec),
      );
      res = { ok: ok2, error: msg, filename: ok2 ? name : "" };
    }
  } finally {
    rmSync(filePath, { force: true });
  }
  if (res.ok && backupIncomplete(name))
    res = {
      ...res,
      ok: false,
      incomplete: true,
      error:
        "Sauvegarde incomplète : des données n'ont pas pu être lues — voir backup-warnings.txt dans l'archive",
    };
  await recordLastSend(res.ok, res.filename ?? "", res.error, trigger, res.incomplete === true, journal);
  return res;
}

/** A scheduled send is due (configuration read again and valid). */
export function dueNow(now: number | null = null): boolean {
  const cfg = currentRemoteConfig();
  const [ok] = validateRemoteConfig(cfg);
  if (!ok) return false;
  const next = nextRunAt(cfg, now);
  return next !== null && (now ?? clock()) >= next;
}

/** One turn of the loop; true if a send was attempted. */
async function runIfDue(base: Base, journal: Journal): Promise<boolean> {
  if (!dueNow()) return false;
  const res = await runSend(base, null, { trigger: "schedule", journal });
  if (res.ok) journal.info(`[backup] envoi planifié réussi : ${res.filename ?? ""}`);
  else journal.warn(`[backup] envoi planifié en échec : ${res.error}`);
  return true;
}

interface BackupLoopDependencies {
  readonly base: Base;
  readonly journal: Journal;
  readonly stop: AbortSignal;
  /** Election of the sending process; default: this process. */
  readonly leader?: () => boolean | Promise<boolean>;
  readonly tickMs?: number;
}

/** One turn per minute, send if due, any error logged without stopping the loop. */
export async function backupLoop(deps: BackupLoopDependencies): Promise<void> {
  for (;;) {
    try {
      await sleep(deps.tickMs ?? TICK_SECONDS * 1000, undefined, { signal: deps.stop });
    } catch (e) {
      if (deps.stop.aborted || estErreurAnnulation(e)) return;
      throw e;
    }
    try {
      if (deps.leader && !(await deps.leader())) continue;
      await runIfDue(deps.base, deps.journal);
    } catch (e) {
      deps.journal.warn(`[backup] erreur de boucle : ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

/** Main's background loop, stopped with the process. */
export function startBackups(
  cycle: CycleDeVie,
  base: Base,
  journal: Journal,
  leader?: () => boolean | Promise<boolean>,
): void {
  cycle.auDemarrage(
    "sauvegarde distante",
    () => {
      journal.info("[backup] planificateur de sauvegarde distante démarré.");
      return backupLoop({ base, journal, stop: cycle.signalArret, ...(leader ? { leader } : {}) });
    },
    { modes: ["main"], arrierePlan: true },
  );
}
