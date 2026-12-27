// SPDX-License-Identifier: MIT
/** apps/core/src/cli/launcher.ts — settings read by `./elpis` (listening, HTTPS, local PostgreSQL, SSH backup, database unit, write folders outside the repo, config.json paths): config.json and environment, without loading the app configuration. */
import { readFileSync } from "node:fs";

import { bestEffort, estDict, isErrno, parseJsonNonFinite, statIfPresent } from "@elpis/common";

import {
  isSwitchOn,
  isSwitchSet,
  readDatabaseSettings,
  readListenSettings,
  readRemoteBackupSettings,
  textOrDefault,
} from "./launcher-config-schema";

export const QUESTIONS = [
  "ecoute",
  "https",
  "preview-port",
  "postgres-local",
  "sauvegarde-ssh",
  "unite-base",
  "ecritures",
  "chemins",
] as const;
export type Question = (typeof QUESTIONS)[number];

interface LauncherSources {
  readonly env: NodeJS.ProcessEnv;
  /** `os.path.exists` (config.json, systemd unit files). */
  readonly exists?: (chemin: string) => boolean;
}

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "::1"];
const UNITS: Readonly<Record<string, readonly string[]>> = {
  postgres: ["postgresql.service"],
  postgresql: ["postgresql.service"],
};
const UNIT_DIRS = ["/lib/systemd/system/", "/usr/lib/systemd/system/", "/etc/systemd/system/"];

/** Reads config.json as best it can: a missing file is normal, any other failure is traced. */
function readQuietly<T>(label: string, f: () => T): T | undefined {
  return bestEffort(label, f, (e) => isErrno(e, "ENOENT"));
}

/** Whether an entry is at `p`: a dead or looping link counts as none, so a broken config.json still gets an answer. */
function entryExists(p: string): boolean {
  return statIfPresent(p) !== undefined;
}

function configPath(env: NodeJS.ProcessEnv): string {
  return env["APP_CONFIG_PATH"] || "config.json";
}

/** config.json: strict UTF-8, a leading BOM refused; bare NaN/Infinity read as numbers. */
function load(env: NodeJS.ProcessEnv): unknown {
  return parseJsonNonFinite(
    new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(readFileSync(configPath(env))),
  );
}

/** HTTPS → loopback; `security.listen` "lan" → 0.0.0.0, other → loopback; missing key → 0.0.0.0; unreadable → loopback. */
export function listenAddress(s: LauncherSources): string {
  if (!(s.exists ?? entryExists)(configPath(s.env))) return "127.0.0.1";
  return (
    readQuietly("[launcher] read listen setting", () => {
      const security = readListenSettings(load(s.env));
      if (isSwitchSet(security?.https?.enabled, "security.https.enabled")) return "127.0.0.1";
      const listen = security?.listen;
      if (listen === undefined || listen === null) return "0.0.0.0";
      return typeof listen === "string" && listen.trim().toLowerCase() === "lan" ? "0.0.0.0" : "127.0.0.1";
    }) ?? "127.0.0.1"
  );
}

/** `security.https.enabled` true; false if config.json is missing or unreadable. */
export function httpsActive(s: LauncherSources): boolean {
  return (
    readQuietly("[launcher] read https setting", () =>
      isSwitchSet(readListenSettings(load(s.env))?.https?.enabled, "security.https.enabled"),
    ) ?? false
  );
}

/** `security.https.preview_port`, 8444 when it is not a port. */
function previewPort(s: LauncherSources): number {
  const port = Number(
    readQuietly("[launcher] read preview port", () => readListenSettings(load(s.env))?.https?.preview_port),
  );
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : 8444;
}

/** Database engine and host (APP_DB_* first); `null` on failure. */
function localDatabase(s: LauncherSources): string | null {
  return (
    readQuietly("[launcher] read database setting", () => {
      const db = readDatabaseSettings(load(s.env));
      const engine = s.env["APP_DB_BACKEND"] || textOrDefault(db?.backend, "sqlite");
      const host = s.env["APP_DB_HOST"] || textOrDefault(db?.host, "127.0.0.1");
      return LOCAL_HOSTS.includes(host) ? engine.toLowerCase() : "";
    }) ?? null
  );
}

/** PostgreSQL set on this machine. */
function isPostgresLocal(s: LauncherSources): boolean {
  const engine = localDatabase(s);
  return engine === "postgres" || engine === "postgresql";
}

/** Remote backup active over scp (sftp, default) or rsync. */
export function backupOverSsh(s: LauncherSources): boolean {
  return (
    readQuietly("[launcher] read backup setting", () => {
      const remote = readRemoteBackupSettings(load(s.env));
      if (!isSwitchOn(remote?.enabled, "backup.remote.enabled")) return false;
      const connector = remote?.connector || "sftp";
      return connector === "sftp" || connector === "rsync";
    }) ?? false
  );
}

/** systemd unit of this machine's database server, `""` otherwise. */
function databaseUnit(s: LauncherSources): string {
  const engine = localDatabase(s);
  const exists = s.exists ?? entryExists;
  for (const unit of engine ? (UNITS[engine] ?? []) : [])
    if (UNIT_DIRS.some((d) => exists(d + unit))) return unit;
  return "";
}

/** Text value of `config.json` at the given path; `""` if missing or not text. */
function configText(conf: unknown, ...keys: string[]): string {
  let v = conf;
  for (const c of keys) v = estDict(v) && Object.hasOwn(v, c) ? v[c] : null;
  return typeof v === "string" ? v.trim() : "";
}

/** `ecritures`: one "services<TAB>folder" line per absolute folder written outside the repo (Office preview cache and file history, tool host only; mounted destination of the remote backup). */
export function writeFolders(s: LauncherSources): string {
  const conf: unknown =
    readQuietly("[launcher] read config.json", () =>
      (s.exists ?? entryExists)(configPath(s.env)) ? load(s.env) : {},
    ) ?? {};
  const mounted = configText(conf, "backup", "remote", "connector") === "mounted";
  const lines: [string, string][] = [
    [
      "toolhost",
      (s.env["APP_OFFICE_CACHE_DIR"] ?? "").trim() || configText(conf, "office_preview", "cache_dir"),
    ],
    ["toolhost", (s.env["APP_FILE_HISTORY_DIR"] ?? "").trim()],
    ["main admin", mounted ? configText(conf, "backup", "remote", "dest_path") : ""],
  ];
  return lines
    .filter(([, d]) => d.startsWith("/"))
    .map(([services, d]) => `${services}\t${d}`)
    .join("\n");
}

/** Path settings of config.json that `./elpis` compares with those fixed by units with one account per service. */
const CONFIG_PATHS: readonly (readonly string[])[] = [
  ["app", "sandbox_dir"],
  ["app", "db_path"],
  ["app", "memory_dir"],
  ["skills", "dir"],
  ["skills", "user_dir"],
  ["skins", "dir"],
  ["office_preview", "cache_dir"],
];

/** `chemins`: one "key<TAB>value" line per path set in config.json (mounted backup destination included); a value with a control character is dropped. */
export function configPaths(s: LauncherSources): string {
  const conf: unknown =
    readQuietly("[launcher] read config.json", () =>
      (s.exists ?? entryExists)(configPath(s.env)) ? load(s.env) : {},
    ) ?? {};
  const lines: [string, string][] = CONFIG_PATHS.map((keys) => [keys.join("."), configText(conf, ...keys)]);
  if (configText(conf, "backup", "remote", "connector") === "mounted")
    lines.push(["backup.remote.dest_path", configText(conf, "backup", "remote", "dest_path")]);
  return lines
    .filter(([, v]) => v !== "" && ![...v].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f))
    .map(([key, v]) => `${key}\t${v}`)
    .join("\n");
}

/** Answer written by `exploitation.mjs lanceur QUESTION`: address, "oui"/"non", unit, folders or nothing. */
export function answerQuestion(question: Question, s: LauncherSources): string {
  switch (question) {
    case "ecoute":
      return listenAddress(s);
    case "https":
      return httpsActive(s) ? "oui" : "non";
    case "preview-port":
      return String(previewPort(s));
    case "postgres-local":
      return isPostgresLocal(s) ? "oui" : "non";
    case "sauvegarde-ssh":
      return backupOverSsh(s) ? "oui" : "non";
    case "ecritures":
      return writeFolders(s);
    case "chemins":
      return configPaths(s);
    default:
      return databaseUnit(s);
  }
}

export function isQuestion(q: string): q is Question {
  return (QUESTIONS as readonly string[]).includes(q);
}
