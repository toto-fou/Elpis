// SPDX-License-Identifier: MIT
/** packages/config/src/live.ts — config.json read live (raw cache and typed view), atomic write, hot reloads and the public functions of config.py. */
import { randomInt } from "node:crypto";
import {
  chmodSync,
  closeSync,
  constants,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
} from "node:fs";
import path from "node:path";

import { bestEffort, Utf8EncodeError, isErrno, warnThrottled } from "@elpis/common";

import {
  writeAll,
  isSystemError,
  deepFreeze,
  isAbsence,
  isExpectedReadError,
  readJsonFile,
  STRICT_UTF8,
} from "./raw";
import type { Dict } from "./raw";
import { copyJson, parseConfigFile } from "./config-file-schema";
import type { ConfigFile } from "./config-file-schema";
import { envInt } from "./env";
import { config } from "./instance";
import {
  builtinLocalMcpFrom,
  builtinLocalMcpUrlFrom,
  compressionHotSettings,
  desktopHotSettings,
  engineHotSettings,
  memoryHotSettings,
} from "./settings";
import type { BuiltinLocalMcp, DesktopTarget } from "./settings";
import { forgetReportedFallbacks, reportConfigFallbacks } from "./report";

export interface CookieAttributes {
  cookie_name: string;
  same_site: string;
  https_only: boolean;
  max_age: number;
}

export interface HttpsPorts {
  main: number;
  admin: number;
  preview: number;
}

const STALE_MS = 1000;
const EMPTY: Readonly<Dict> = Object.freeze({});

let cacheKey: string | null = null;
let cacheValue: Readonly<Dict> = EMPTY;
let cachedAt = 0;
const lastReloads = { desktop: 0, compression: 0, memoire: 0, moteur: 0 };
let typedViewOf: unknown = null;
let typedView: ConfigFile | null = null;

/** Shared frozen view of config.json: reread when mtime, size or inode change, and at the latest after 1 s. */
export function configView(): Readonly<Dict> {
  let key: string;
  try {
    const st = statSync(config.CONFIG_JSON_PATH, { bigint: true });
    key = `${st.mtimeNs}:${st.size}:${st.ino}`;
  } catch (e) {
    invalidateConfigCache();
    if (!isAbsence(e)) warnThrottled("[config] config.json stat", e);
    return EMPTY;
  }
  const now = performance.now();
  if (key === cacheKey && now - cachedAt < STALE_MS) return cacheValue;
  const value = deepFreeze(readJsonFile(config.CONFIG_JSON_PATH));
  cacheKey = key;
  cacheValue = value;
  cachedAt = now;
  return value;
}

export function invalidateConfigCache(): void {
  cacheKey = null;
  cacheValue = EMPTY;
  cachedAt = 0;
  typedViewOf = null;
  typedView = null;
}

/** `raw` (a config.json view) typed by the schema (an unreadable key at its default, warned while it keeps failing): a frozen view, as `configView()` gives, is parsed once; any other object at each call, since it may change in place. */
export function configFileOf(raw: unknown): ConfigFile {
  if (typedView !== null && raw === typedViewOf) return typedView;
  const { file, fallbacks } = parseConfigFile(raw);
  reportConfigFallbacks(fallbacks);
  if (Object.isFrozen(raw)) {
    typedView = file;
    typedViewOf = raw;
  }
  return file;
}

/** config.json typed by its schema: the hot view of `configView()`. */
export function configFile(): ConfigFile {
  return configFileOf(configView());
}

/** Cache cleared and reload markers reset, as after a fresh import of the module. */
export function resetCaches(): void {
  invalidateConfigCache();
  forgetReportedFallbacks();
  lastReloads.desktop = 0;
  lastReloads.compression = 0;
  lastReloads.memoire = 0;
  lastReloads.moteur = 0;
}

/** Modifiable copy of config.json, for a read-modify-write. */
export function readConfigJson(): Dict {
  return Object.fromEntries(Object.entries(configView()).map(([key, value]) => [key, copyJson(value)]));
}

/** Session cookie attributes, the one source of the middleware and of logout; `same_site: none` forces `https_only`. */
export function sessionCookieAttrs(): CookieAttributes {
  const session = configFile().security.session;
  return {
    cookie_name: session.cookie_name,
    same_site: session.same_site,
    https_only: session.https_only || session.same_site === "none",
    max_age: session.max_age_sec > 0 ? session.max_age_sec : 86400,
  };
}

/** Cap of active chats, read at each call: an integer `APP_MAX_RECENT_CHATS` wins, else config.json; floor 1. */
export function maxRecentChats(): number {
  return Math.max(1, envInt(process.env, "APP_MAX_RECENT_CHATS") ?? configFile().app.max_recent_chats);
}

/** `features.<nom>` of config.json, read at each call; absent: `defaut`. */
export function featureEnabled(name: string, fallback = true): boolean {
  const features = configFile().features;
  return (Object.hasOwn(features, name) ? features[name] : undefined) ?? fallback;
}

/** Origins the web app answers cross-origin requests from (`app.cors_origins`, read at start-up): the texts of a list, as written; a text or another form: none. */
export function corsOrigins(): string[] {
  const origins = configFile().app.cors_origins;
  return typeof origins === "string" ? [] : origins.filter((o): o is string => typeof o === "string");
}

/** The HTTPS switch: on for any value but absent, `null`, `false` or 0. */
export function httpsEnabled(): boolean {
  return configFile().security.https.enabled !== false;
}

/** Ports of the Caddy front end. */
export function httpsPorts(): HttpsPorts {
  const https = configFile().security.https;
  return { main: https.main_port, admin: https.admin_port, preview: https.preview_port };
}

/** `app.sandbox_import_max_pct`, read live, bounded to [1, 100]. */
export function sandboxImportMaxPct(): number {
  return Math.max(1, Math.min(100, configFile().app.sandbox_import_max_pct));
}

/** A path under `user_db`, the state folder of the instance's data. */
export function inUserDb(...parts: string[]): string {
  return path.posix.join(config.DATA_DIR, "user_db", ...parts);
}

/** `name` in the database's folder, joined as written: a `..` of DB_PATH applies after the links before it, as for the database file itself. */
export function besideDatabase(name: string): string {
  return `${path.posix.dirname(config.DB_PATH)}/${name}`;
}

/** `APP_DB_PASSWORD`, else `.db_password` in the database folder (reread at each connection), else `""`; native `trim()` suffices: the file is `ELPIS_` + hex written by deploy/configure.py. */
export function dbPassword(): string {
  const explicit = process.env["APP_DB_PASSWORD"];
  if (explicit) return explicit;
  try {
    return STRICT_UTF8.decode(readFileSync(besideDatabase(".db_password"))).trim();
  } catch (e) {
    if (isSystemError(e)) return "";
    throw e;
  }
}

/** Internal folder of the sandboxes root that an account name would collide with: the one of every account's snapshots. */
const INTERNAL_NAMES = /^_snapshots$/iu;

/** Canonical name of the sandbox folder and container: keeps `[A-Za-z0-9_-]`, drops the rest, `guest` if empty; an account named like an internal folder gets `<name>.compte` (an account name never has a dot). */
export function safeSandboxName(username: string | null | undefined): string {
  if (!username) return "guest";
  const name = String(username).replace(/[^A-Za-z0-9_-]/g, "");
  if (!name) return "guest";
  return INTERNAL_NAMES.test(name) ? `${name}.compte` : name;
}

export function builtinLocalMcp(): BuiltinLocalMcp {
  return builtinLocalMcpFrom(
    config.LOCAL_MCP_HOST,
    config.LOCAL_MCP_PORT,
    config.LOCAL_MCP_SERVERS_RAW?.["local-tools"],
  );
}

export function builtinLocalMcpUrl(): string {
  return builtinLocalMcpUrlFrom(builtinLocalMcp());
}

const TEMP_NAME_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789_";

/** `tempfile.mkstemp`: `<prefix>XXXXXXXX<suffix>` created exclusively, in 0600. */
function createTemporary(dir: string, prefix: string, suffix: string): { fd: number; path: string } {
  const flags = constants.O_RDWR | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW;
  for (let attempt = 0; attempt < 10_000; attempt++) {
    let name = "";
    for (let i = 0; i < 8; i++) name += TEMP_NAME_CHARS.charAt(randomInt(TEMP_NAME_CHARS.length));
    const filePath = `${dir}/${prefix}${name}${suffix}`;
    try {
      return { fd: openSync(filePath, flags, 0o600), path: filePath };
    } catch (e) {
      if ((e as { code?: unknown }).code !== "EEXIST") throw e;
    }
  }
  throw new Error(`no free temporary file name in ${dir}`);
}

function removeIfPossible(filePath: string): void {
  bestEffort(
    "[config] remove temporary file",
    () => unlinkSync(filePath),
    (e) => isErrno(e, "ENOENT"),
  );
}

/** Atomic write: unique temporary file in the same folder, flushed to disk, file mode kept (0644 if new), renamed. */
export function writeTextAtomic(filePath: string, content: string): void {
  const dir = path.posix.dirname(filePath);
  mkdirSync(dir, { recursive: true });
  if (!content.isWellFormed()) throw new Utf8EncodeError("lone surrogate, not encodable as UTF-8");
  const name = path.posix.basename(filePath);
  const { fd, path: temporary } = createTemporary(dir, `${name}.`, ".tmp");
  let leftover: string | null = temporary;
  try {
    try {
      writeAll(fd, Buffer.from(content, "utf-8"));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    try {
      chmodSync(temporary, statSync(filePath).mode & 0o777);
    } catch (e) {
      if (!isSystemError(e)) throw e;
      chmodSync(temporary, 0o644);
    }
    renameSync(temporary, filePath);
    leftover = null;
  } finally {
    if (leftover !== null) removeIfPossible(leftover);
  }
}

/** Writes config.json for a person to read (two-space indent, non-ASCII text as is, final newline), then forces a reread. */
export function writeConfigJson(next: Readonly<Dict>): void {
  writeTextAtomic(config.CONFIG_JSON_PATH, `${JSON.stringify(next, null, 2)}\n`);
  invalidateConfigCache();
}

function configMtime(): number | null {
  try {
    return statSync(config.CONFIG_JSON_PATH).mtimeMs;
  } catch (e) {
    if (isSystemError(e)) return null;
    throw e;
  }
}

/** Recomputes VISION_* and DESKTOP_* as at boot, env first; true when reread. */
export function reloadDesktopConfigFromDisk(force = false): boolean {
  const mtime = configMtime();
  if (mtime === null || (!force && mtime <= lastReloads.desktop)) return false;
  Object.assign(config, desktopHotSettings(process.env, configFile()));
  lastReloads.desktop = mtime;
  return true;
}

/** Copy of the desktop targets, fresh from disk by default. */
export function getDesktopTargets(reload = true): DesktopTarget[] {
  if (reload) {
    bestEffort("[config] desktop targets reload", () => reloadDesktopConfigFromDisk(), isExpectedReadError);
  }
  return [...config.DESKTOP_TARGETS];
}

/** Named target, else the one marked `default`, else the first; `null` without a target. */
export function getDesktopTarget(name = "", reload = true): DesktopTarget | null {
  const targets = getDesktopTargets(reload);
  if (name) {
    for (const target of targets) if (target.name === name) return target;
  }
  for (const target of targets) if (target.default) return target;
  return targets[0] ?? null;
}

/** Recomputes COMPRESSION_*, COMPACTION_* (but per_run_max) and PRUNE_* (but every_iters), env first; true when reread. */
export function reloadCompressionConfigFromDisk(force = false): boolean {
  const mtime = configMtime();
  if (mtime === null || (!force && mtime <= lastReloads.compression)) return false;
  Object.assign(config, compressionHotSettings(process.env, configFile()));
  lastReloads.compression = mtime;
  return true;
}

/** After this process wrote `llm.compression`: its mark follows the file (no useless reread). */
export function markCompressionCurrent(): void {
  const mtime = bestEffort("[config] config mtime", configMtime, isExpectedReadError);
  if (mtime !== null && mtime !== undefined) lastReloads.compression = mtime;
}

/** Recomputes the built-in engine's address, key, model and type (`engineHotSettings`), env first; true when reread. */
export function reloadEngineConfigFromDisk(force = false): boolean {
  const mtime = configMtime();
  if (mtime === null || (!force && mtime <= lastReloads.moteur)) return false;
  Object.assign(config, engineHotSettings(process.env, configFile()));
  lastReloads.moteur = mtime;
  return true;
}

/** Recomputes MEMORY_ENABLED, MEMORY_MD_CHAR_LIMIT and USER_MD_CHAR_LIMIT, env first; true when reread. */
export function reloadMemoryConfigFromDisk(force = false): boolean {
  const mtime = configMtime();
  if (mtime === null || (!force && mtime <= lastReloads.memoire)) return false;
  Object.assign(config, memoryHotSettings(process.env, configFile()));
  lastReloads.memoire = mtime;
  return true;
}
