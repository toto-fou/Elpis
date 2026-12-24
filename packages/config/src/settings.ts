// SPDX-License-Identifier: MIT
/** packages/config/src/settings.ts — every setting: env, else config.json read by its schema, else the default, computed once at import. */
import { randomBytes } from "node:crypto";
import {
  chmodSync,
  closeSync,
  existsSync,
  fsyncSync,
  linkSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import path from "node:path";

import { bitsInterdits, groupeDonnees, realpathLenient, trimEndChars, trimWhiteSpace } from "@elpis/common";
import { avecVerrouSync } from "@elpis/locks";

import {
  writeAll,
  isAbsence,
  withFallback,
  isSystemError,
  resolveConfigJsonPath,
  resolveRel,
  STRICT_UTF8,
} from "./raw";
import type { Env } from "./raw";
import { parseConfigFile, recordReads, SANDBOX_IMPORT_MAX_PCT_DEFAULT } from "./config-file-schema";
import type { ConfigFile, DesktopTargetEntry, LocalToolsOverride } from "./config-file-schema";
import { envFlag, envFloat, envInt, envText } from "./env";
import { reportConfigFallbacks, retiredPath } from "./report";
import { promptFolders, promptSource } from "./system-prompts";

export interface DesktopTarget {
  name: string;
  os: string;
  agent_url: string;
  /** Token shared with the desktop agent (the machine's `agent_token.txt`); empty: the process's `DESKTOP_AGENT_TOKEN`. */
  agent_token: string;
  default: boolean;
  access: string;
  allowed_users: string[];
}

export const HOT_RELOAD_PREFIXES: readonly string[] = Object.freeze([
  "vision.",
  "desktop.",
  "llm.compression.",
  "llm.compaction.",
  "llm.prune.",
  "memory.",
  "mcp.tokens.",
  "mcp.oauth.",
]);

export const HOT_RELOAD_PATHS: ReadonlySet<string> = new Set([
  "app.max_recent_chats",
  "browser.url_allowlist",
  "mcp.allowed_origins",
]);

export const WEAK_SESSION_SECRETS: ReadonlySet<string> = new Set([
  "mysecretsessiontomodify",
  "changeme",
  "secret",
  "session_secret",
]);

const ALIAS_MOTEUR_LLAMA: ReadonlyMap<string, string> = new Map([
  ["", "llamacpp"],
  ["llamacpp", "llamacpp"],
  ["llama.cpp", "llamacpp"],
  ["llama-cpp", "llamacpp"],
  ["llama_cpp", "llamacpp"],
  ["llama", "llamacpp"],
  ["vllm", "vllm"],
  ["sglang", "sglang"],
  ["generic", "generic"],
  ["openai", "generic"],
  ["openai_compat", "generic"],
  ["openai-compatible", "generic"],
  ["tgi", "generic"],
  ["ollama", "generic"],
  ["lmstudio", "generic"],
]);

/** Engine type of a `llama.engine` (aliases included): `llamacpp`, `vllm`, `sglang`, else `generic`. */
export function llamaEngineType(raw: string): string {
  return ALIAS_MOTEUR_LLAMA.get(trimWhiteSpace(raw).toLowerCase()) ?? "generic";
}

/** `…/v1/chat/completions` URL of a `llama.url` given as a base (`http://h:p`), as `…/v1` or already complete; empty if empty. */
export function llamaChatUrl(raw: string): string {
  const u = trimEndChars(trimWhiteSpace(raw), "/");
  if (!u || u.endsWith("/chat/completions")) return u;
  return u.endsWith("/v1") ? `${u}/chat/completions` : `${u}/v1/chat/completions`;
}

const DB_ALIASES: ReadonlyMap<string, string> = new Map([
  ["postgresql", "postgres"],
  ["pg", "postgres"],
]);

const DB_PORTS: ReadonlyMap<string, number> = new Map([["postgres", 5432]]);

const SAFE_BUILD_ID = /^[A-Za-z0-9._-]{1,64}$/;

/** Version identifier that can be injected as is in a page: 1 to 64 characters among ASCII letters and digits, `.`, `_`, `-`. */
export function isValidBuildId(v: unknown): v is string {
  return typeof v === "string" && SAFE_BUILD_ID.test(v);
}

/** `APP_BUILD_ID` if valid, else a new "seconds-6 hex" identifier. */
export function buildIdFrom(v: unknown): string {
  return isValidBuildId(v) ? v : `${Math.floor(Date.now() / 1000)}-${randomBytes(3).toString("hex")}`;
}

/** Kept as written (never a fallback to SQLite): opening the database refuses them with `retiredBackendMessage`. */
export const DB_BACKENDS_RETIRED: readonly string[] = Object.freeze(["mysql", "mariadb"]);

/** `retired_backend_message`: why an instance on a retired engine does not start, and how to get out of it. */
export function retiredBackendMessage(backend: string): string {
  return (
    `moteur de base ${JSON.stringify(backend)} (config.json › database.backend ou APP_DB_BACKEND) : ` +
    "MariaDB/MySQL n'est plus pris en charge. Revenir à la version précédente " +
    "d'Elpis, y quitter ce moteur (console › Base de données › « Revenir à SQLite », " +
    "ou « ./elpis db transfer » puis « ./elpis db use » vers PostgreSQL), puis " +
    "refaire la mise à jour (docs/operations.md, « Upgrading »)."
  );
}

function clamp(low: number, high: number, x: number): number {
  return Math.max(low, Math.min(high, x));
}

/** `_coerce_desktop_targets` on parsed entries: an entry without a name or a URL is ignored, users trimmed, deduplicated and sorted. */
export function normalizeDesktopTargets(entries: readonly DesktopTargetEntry[]): DesktopTarget[] {
  return entries.flatMap((t) => {
    const name = trimWhiteSpace(t.name);
    const url = trimWhiteSpace(t.agent_url);
    if (!name || !url) return [];
    const users = new Set(t.allowed_users.map((u) => trimWhiteSpace(u)).filter((u) => u !== ""));
    return [
      {
        name,
        os: trimWhiteSpace(t.os).toLowerCase() || "linux",
        agent_url: trimEndChars(url, "/"),
        agent_token: trimWhiteSpace(t.agent_token),
        default: t.default,
        access: t.access,
        allowed_users: [...users].sort(),
      },
    ];
  });
}

/** `_parse_client_tokens`: `tok:user,…` (env, wins) or `{"tok": "user"}` (config); table without prototype (`constructor` is not a token). */
export function parseClientTokens(
  envVal: string | undefined,
  cfgVal: Readonly<Record<string, string>>,
): Record<string, string> {
  const tokens = Object.create(null) as Record<string, string>;
  if (envVal !== undefined && trimWhiteSpace(envVal)) {
    for (const part of envVal.split(",")) {
      const colon = part.indexOf(":");
      if (colon < 0) continue;
      const token = trimWhiteSpace(part.slice(0, colon));
      const account = trimWhiteSpace(part.slice(colon + 1).split(":", 1)[0] ?? "");
      if (token && account) tokens[token] = account;
    }
    return tokens;
  }
  for (const [token, account] of Object.entries(cfgVal)) {
    if (trimWhiteSpace(token) && trimWhiteSpace(account))
      tokens[trimWhiteSpace(token)] = trimWhiteSpace(account.split(":", 1)[0] ?? "");
  }
  return tokens;
}

function familyList(spec: string): string[] {
  return spec
    .replaceAll(",", "+")
    .split("+")
    .filter((f) => trimWhiteSpace(f) !== "")
    .map((f) => trimWhiteSpace(f).toLowerCase());
}

/** `_parse_client_token_families`: third segment `tok:user:fam1+fam2` (env) or `"user:fam1+fam2"` (config). */
export function parseClientTokenFamilies(
  envVal: string | undefined,
  cfgVal: Readonly<Record<string, string>>,
): Record<string, string[]> {
  const byToken = Object.create(null) as Record<string, string[]>;
  if (envVal !== undefined && trimWhiteSpace(envVal)) {
    for (const part of envVal.split(",")) {
      const pieces = part.split(":").map((x) => trimWhiteSpace(x));
      const [token = "", , spec = ""] = pieces;
      if (pieces.length >= 3 && token && spec) byToken[token] = familyList(spec);
    }
    return byToken;
  }
  for (const [token, account] of Object.entries(cfgVal)) {
    if (!account.includes(":")) continue;
    const list = familyList(account.slice(account.indexOf(":") + 1));
    if (list.length > 0) byToken[trimWhiteSpace(token)] = list;
  }
  return byToken;
}

/** Descriptor of the built-in tool service. */
export interface BuiltinLocalMcp {
  builtin: true;
  transport: "streamable-http" | "sse" | "stdio";
  host: string;
  port: number;
  mount: string;
}

/** `_builtin_local_mcp`: descriptor of the built-in tool service, overridden by `mcp.local_servers["local-tools"]` (an unset key keeps the base value). */
export function builtinLocalMcpFrom(
  host: string,
  port: number,
  override: LocalToolsOverride | undefined,
): BuiltinLocalMcp {
  const t = trimWhiteSpace(override?.transport ?? "streamable-http").toLowerCase();
  const transport = ["http", "streamable-http", "streamable_http"].includes(t)
    ? "streamable-http"
    : t === "sse"
      ? "sse"
      : "stdio";
  const mount = override?.mount ?? "";
  return {
    builtin: true,
    transport,
    host: override?.host ?? (host || "127.0.0.1"),
    port: override?.port ?? (port || 8765),
    mount: trimWhiteSpace(mount) ? mount : transport === "sse" ? "/sse" : "/mcp",
  };
}

/** `_builtin_local_mcp_url`: loopback network URL whatever the transport (the tool host is a service). */
export function builtinLocalMcpUrlFrom(d: BuiltinLocalMcp): string {
  return `http://${d.host || "127.0.0.1"}:${d.port || 8765}${d.mount}`;
}

/** Completes a bare URL (`http://host:port`) into `/v1/chat/completions`. */
function normalizeCompressionUrl(url: string): string {
  if (!url) return url;
  const lower = url.toLowerCase();
  if (lower.includes("/v1/chat/completions") || lower.includes("/chat/completions")) return url;
  return `${trimEndChars(url, "/")}/v1/chat/completions`;
}

/** First line of the local token file (CR, LF or CRLF ends it, as the tool host reads it), trimmed; `""` when it is missing or does not read. */
export function readLocalToken(file: string): string {
  return withFallback(
    "[config] read local token file",
    () =>
      statSync(file).isFile()
        ? (STRICT_UTF8.decode(readFileSync(file)).split(/\r\n|\r|\n/u, 1)[0] ?? "").trim()
        : "",
    "",
    isAbsence,
  );
}

/** Non-empty folder? (an empty or missing folder has nothing to preserve) */
function isNonEmptyDir(filePath: string): boolean {
  return withFallback("[config] list data folder", () => readdirSync(filePath).length > 0, false, isAbsence);
}

/** Folder of the instance's data, where every relative data path starts: `ELPIS_DATA_DIR`, else the code folder; a value that is not the absolute path of an existing folder throws, the service would start on an empty instance. */
function readDataDir(env: Env, root: string): string {
  const dir = trimWhiteSpace(envText(env, "ELPIS_DATA_DIR") ?? "");
  if (dir === "") return root;
  if (!dir.startsWith("/") || statSync(dir, { throwIfNoEntry: false })?.isDirectory() !== true)
    throw new Error(`ELPIS_DATA_DIR: ${dir} is not the absolute path of an existing folder`);
  return realpathLenient(dir);
}

/** Default of a data folder: `nom` in the data folder, unless the instance moved (`dbFolder`, the base's physical folder, is not `<data>/user_db`) where it follows that folder; an old filled folder without a neighbour is kept. */
function defaultDataDir(dbFolder: string, dataDir: string, name: string): string {
  if (dbFolder === realpathLenient(`${dataDir}/user_db`)) return name;
  const sibling = path.posix.join(dbFolder, name);
  return !existsSync(sibling) && isNonEmptyDir(`${dataDir}/${name}`) ? name : sibling;
}

/** Prompt text, line ends brought to `\n` (the model reads it); missing or unreadable: empty. */
function loadPrompt(filePath: string): string {
  return withFallback(
    "[config] read prompt file",
    () => STRICT_UTF8.decode(readFileSync(filePath)).replace(/\r\n?/gu, "\n"),
    "",
    isAbsence,
  );
}

function warnWeakSecret(secret: string, source: string): void {
  const s = trimWhiteSpace(secret);
  if (!WEAK_SESSION_SECRETS.has(s.toLowerCase()) && s.length >= 32) return;
  process.stderr.write(
    `\n[CRITICAL] Elpis SESSION_SECRET FAIBLE/PAR DÉFAUT (source=${source}, len=${s.length}) — cookies de ` +
      "session FORGEABLES. Définissez un APP_SESSION_SECRET fort en environnement et faites-le tourner (retirez " +
      "toute valeur committée de config.json / config.json.bak).\n\n",
  );
}

/** Secret read (blanks removed by native `trim()`: `ELPIS_` + hex written by configure.py and `creerSecretExclusif`), `null` if the file is missing; a file that is not UTF-8 throws. */
function readSecret(file: string): string | null {
  try {
    return STRICT_UTF8.decode(readFileSync(file)).trim();
  } catch (e) {
    if (isSystemError(e)) return null;
    throw e;
  }
}

/** Puts a widened secret file (restore, copy, manual chmod) back to 0600; under the data group, only removes the rights of others (key group set by the installation). */
function hardenSecretMode(file: string): void {
  try {
    const mode = statSync(file).mode & 0o777;
    if ((mode & bitsInterdits()) === 0) return;
    const wanted = groupeDonnees() === null ? 0o600 : mode & 0o740;
    chmodSync(file, wanted);
    process.stderr.write(
      `[startup] ${file} était en ${mode.toString(8)} (lisible hors propriétaire) — remis en ${wanted.toString(8).padStart(4, "0")}.\n`,
    );
  } catch (e) {
    if (!isSystemError(e)) throw e;
  }
}

/** `_publish_secret`: exclusive hard link of a complete temporary file in 0600; on failure, a valid secret put there meanwhile wins, else it is replaced. */
function createSecretExclusive(file: string): string {
  const secret = `ELPIS_${randomBytes(32).toString("hex")}`;
  const temporary = `${file}.${randomBytes(6).toString("hex")}.tmp`;
  const fd = openSync(temporary, "wx", 0o600);
  try {
    try {
      writeAll(fd, Buffer.from(secret, "utf-8"));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    chmodSync(temporary, 0o600);
    try {
      linkSync(temporary, file);
      return secret;
    } catch (e) {
      if (!isSystemError(e)) throw e;
    }
    const other = readSecret(file);
    if (other !== null && other.length >= 40) return other;
    if (other === null && existsSync(file)) throw new Error(`${file} illisible pour ce compte`);
    renameSync(temporary, file);
    return secret;
  } finally {
    rmSync(temporary, { force: true });
  }
}

function ephemeralSecret(): string {
  return `EPHEMERAL_${randomBytes(16).toString("hex")}`;
}

/** File `<folder>/.session_secret`: reread if valid (≥ 40 characters), else created under `.session_secret.lock` (v1.1); `null` if it exists but this account cannot read it (never replaced); ephemeral as a last resort. */
function loadOrCreateSecret(dir: string): string | null {
  const file = `${dir}/.session_secret`;
  const existing = readSecret(file);
  if (existing !== null && existing.length >= 40) {
    hardenSecretMode(file);
    return existing;
  }
  if (existing === null && existsSync(file)) return null;
  try {
    mkdirSync(dir, { recursive: true });
  } catch (e) {
    process.stderr.write(
      `[startup] Impossible de créer ${dir} pour persister SESSION_SECRET (${String(e)}) — sessions NON ` +
        "persistées entre process et redémarrages.\n",
    );
    return ephemeralSecret();
  }
  try {
    return avecVerrouSync(`${file}.lock`, {}, () => {
      const reread = readSecret(file);
      return reread !== null && reread.length >= 40 ? reread : createSecretExclusive(file);
    });
  } catch (e) {
    process.stderr.write(
      `[startup] Échec d'écriture du SESSION_SECRET dans ${file} : ${String(e)}. Fallback EPHEMERAL — les ` +
        "sessions ne survivront PAS au prochain redémarrage. Vérifier les permissions du dossier de la base, OU " +
        "définir APP_SESSION_SECRET dans l'environnement.\n",
    );
  }
  return ephemeralSecret();
}

/** Secret of the explicit file `APP_SESSION_SECRET_FILE`, read only; fails (CRITICAL naming the variable) if missing or under 40 characters. */
function readExplicitSecret(file: string): string {
  const refuse = (reason: string): never => {
    const message = `APP_SESSION_SECRET_FILE (${file}) ${reason} : fichier non modifié, démarrage refusé (sessions cassées entre process sinon).`;
    process.stderr.write(`\n[CRITICAL] Elpis SESSION_SECRET : ${message}\n\n`);
    throw new Error(message);
  };
  let secret: string | null;
  try {
    secret = readSecret(file);
  } catch (e) {
    return refuse(`illisible (${String(e)})`);
  }
  if (secret === null) return refuse("introuvable ou illisible");
  if (secret.length < 40) return refuse("trop court (moins de 40 caractères)");
  return secret;
}

let sessionJsonReported = false;

/** Precedence: `APP_SESSION_SECRET` > `APP_SESSION_SECRET_FILE` when given (read only; set by the installation: `app.session_secret` of config.json is then ignored, reported once) > `app.session_secret` (except published example values) > file next to the database, which the tool host (`APP_SERVICE=toolhost`, no use for the secret) never reads, creates or touches. */
function resolveSessionSecret(env: Env, sessionJson: string, dbPath: string): string {
  const sessionEnv = envText(env, "APP_SESSION_SECRET") ?? "";
  if (sessionEnv) {
    warnWeakSecret(sessionEnv, "env");
    return sessionEnv;
  }
  const explicit = envText(env, "APP_SESSION_SECRET_FILE") ?? "";
  if (sessionJson && explicit && !sessionJsonReported) {
    sessionJsonReported = true;
    process.stderr.write(
      "[WARNING] app.session_secret de config.json ignoré : le secret de session vient de APP_SESSION_SECRET_FILE (installation).\n",
    );
  } else if (
    sessionJson &&
    !explicit &&
    !WEAK_SESSION_SECRETS.has(trimWhiteSpace(sessionJson).toLowerCase())
  ) {
    warnWeakSecret(sessionJson, "config.json");
    return sessionJson;
  }
  if ((env["APP_SERVICE"] ?? "").toLowerCase() === "toolhost") return ephemeralSecret();
  if (explicit) return readExplicitSecret(explicit);
  const secret = loadOrCreateSecret(path.posix.dirname(dbPath));
  if (secret === null) {
    if (env["APP_MODE"])
      process.stderr.write(
        `\n[CRITICAL] Elpis SESSION_SECRET illisible pour ce compte (${path.posix.dirname(dbPath)}/.session_secret, jamais remplacé) — ` +
          "sessions cassées entre process et redémarrages. Donner à ce service la lecture du fichier, ou configurer APP_SESSION_SECRET.\n\n",
      );
    return ephemeralSecret();
  }
  if (secret.startsWith("EPHEMERAL_")) {
    process.stderr.write(
      "\n[CRITICAL] Elpis SESSION_SECRET est ÉPHÉMÈRE — sessions cassées entre process et redémarrages. " +
        "Configurez APP_SESSION_SECRET en environnement.\n\n",
    );
  }
  return secret;
}

/** VISION_* and DESKTOP_* settings that `reloadDesktopConfigFromDisk` recomputes: env first, then config.json. */
export function desktopHotSettings(env: Env, file: ConfigFile) {
  const { vision, desktop } = file;
  return {
    VISION_ENDPOINT_URL: trimWhiteSpace(envText(env, "APP_VISION_ENDPOINT_URL") ?? vision.endpoint_url),
    VISION_FORMAT:
      trimWhiteSpace(envText(env, "APP_VISION_FORMAT") ?? vision.format).toLowerCase() || "omniparser",
    VISION_PROMPT: envText(env, "APP_VISION_PROMPT") ?? vision.prompt,
    VISION_MODEL: trimWhiteSpace(envText(env, "APP_VISION_MODEL") ?? vision.model),
    VISION_PASSES: clamp(1, 3, envInt(env, "APP_VISION_PASSES") ?? vision.passes),
    VISION_TIMEOUT_SEC: clamp(5, 300, envInt(env, "APP_VISION_TIMEOUT_SEC") ?? vision.timeout_sec),
    VISION_A11Y_SKIP_MIN: Math.max(0, envInt(env, "APP_VISION_A11Y_SKIP_MIN") ?? vision.a11y_skip_min),
    VISION_RESPONSE_MAP: vision.response_map,
    DESKTOP_AGENT_TIMEOUT_SEC: clamp(
      5,
      300,
      envInt(env, "APP_DESKTOP_AGENT_TIMEOUT_SEC") ?? desktop.agent_timeout_sec,
    ),
    DESKTOP_SCREENSHOT_FORMAT:
      trimWhiteSpace(
        envText(env, "APP_DESKTOP_SCREENSHOT_FORMAT") ?? desktop.screenshot_format,
      ).toLowerCase() || "png",
    DESKTOP_SCREENSHOT_QUALITY: clamp(
      40,
      95,
      envInt(env, "APP_DESKTOP_SCREENSHOT_QUALITY") ?? desktop.screenshot_quality,
    ),
    DESKTOP_TOOL_RESULT_MAX_CHARS: Math.max(
      8000,
      envInt(env, "APP_DESKTOP_TOOL_RESULT_MAX_CHARS") ?? desktop.tool_result_max_chars,
    ),
    DESKTOP_MAX_ELEMENTS_CHAT: clamp(
      0,
      400,
      envInt(env, "APP_DESKTOP_MAX_ELEMENTS_CHAT") ?? desktop.max_elements_chat,
    ),
    DESKTOP_TARGETS: normalizeDesktopTargets(desktop.targets),
  };
}

/** COMPRESSION_*, COMPACTION_* (but per_run_max) and PRUNE_* (but every_iters) that `reloadCompressionConfigFromDisk` recomputes. */
export function compressionHotSettings(env: Env, file: ConfigFile) {
  const { compression, compaction, prune } = file.llm;
  const thresholdPct = envInt(env, "APP_COMPACTION_THRESHOLD_PCT") ?? compaction.threshold_pct;
  const thresholdTokens = envInt(env, "APP_COMPACTION_THRESHOLD_TOKENS") ?? compaction.threshold_tokens;
  return {
    COMPRESSION_ENABLED: compression.enabled,
    COMPRESSION_KEEP_RECENT: clamp(2, 50, compression.keep_recent_turns),
    COMPRESSION_KEEP_BRIDGE: clamp(0, 20, compression.keep_bridge_turns),
    COMPRESSION_EXTERNAL_MODEL: trimWhiteSpace(
      envText(env, "APP_COMPRESSION_MODEL") ?? compression.external_model,
    ),
    COMPRESSION_ENDPOINT_URL: normalizeCompressionUrl(
      trimWhiteSpace(envText(env, "APP_COMPRESSION_ENDPOINT_URL") ?? compression.endpoint_url),
    ),
    COMPRESSION_ENDPOINT_MODEL: trimWhiteSpace(
      envText(env, "APP_COMPRESSION_ENDPOINT_MODEL") ?? compression.endpoint_model,
    ),
    COMPRESSION_ENDPOINT_TIMEOUT_SEC: clamp(
      10,
      600,
      envInt(env, "APP_COMPRESSION_ENDPOINT_TIMEOUT_SEC") ?? compression.endpoint_timeout_sec,
    ),
    COMPRESSION_MAX_PER_CHAT: clamp(
      0,
      64,
      envInt(env, "APP_COMPRESSION_MAX_PER_CHAT") ?? compression.max_per_chat,
    ),
    COMPACTION_BUFFER_TOKENS: Math.max(
      0,
      envInt(env, "APP_COMPACTION_BUFFER_TOKENS") ?? compaction.buffer_tokens,
    ),
    COMPACTION_PARTIAL_TARGET_RATIO: clamp(
      0.2,
      0.9,
      envFloat(env, "APP_COMPACTION_PARTIAL_TARGET_RATIO") ?? compaction.partial_target_ratio,
    ),
    COMPACTION_THRESHOLD_PCT: thresholdPct <= 0 ? 0 : clamp(30, 100, thresholdPct),
    COMPACTION_THRESHOLD_TOKENS: thresholdTokens <= 0 ? 0 : clamp(2_048, 4_000_000, thresholdTokens),
    PRUNE_ENABLED: prune.enabled,
    PRUNE_PROTECT_TOKENS: Math.max(0, envInt(env, "APP_PRUNE_PROTECT_TOKENS") ?? prune.protect_tokens),
    PRUNE_MIN_TOKENS: Math.max(0, envInt(env, "APP_PRUNE_MIN_TOKENS") ?? prune.min_tokens),
  };
}

/** The built-in engine's LLAMA_IP, LLAMA_PORT, LLAMA_URL (`llama.url`, else host and port), key, model and type, env first, which `reloadEngineConfigFromDisk` recomputes. */
export function engineHotSettings(env: Env, file: ConfigFile) {
  const { llama } = file;
  const LLAMA_IP = envText(env, "LLAMA_IP") ?? llama.ip;
  const LLAMA_PORT = envText(env, "LLAMA_PORT") ?? String(llama.port);
  const LLAMA_PROVIDER_TYPE = llamaEngineType(envText(env, "LLAMA_ENGINE") ?? llama.engine);
  return {
    LLAMA_IP,
    LLAMA_PORT,
    LLAMA_URL:
      llamaChatUrl(envText(env, "LLAMA_URL") ?? llama.url) ||
      `http://${LLAMA_IP}:${LLAMA_PORT}/v1/chat/completions`,
    LLAMA_API_KEY: trimWhiteSpace(envText(env, "LLAMA_API_KEY") ?? llama.api_key),
    LLAMA_MODEL: envText(env, "LLAMA_MODEL") ?? llama.model,
    LLAMA_PROVIDER_TYPE,
    LLAMA_ENGINE: LLAMA_PROVIDER_TYPE,
  };
}

/** MEMORY_ENABLED, MEMORY_MD_CHAR_LIMIT and USER_MD_CHAR_LIMIT, which `reloadMemoryConfigFromDisk` recomputes. */
export function memoryHotSettings(env: Env, file: ConfigFile) {
  const { memory } = file;
  return {
    MEMORY_ENABLED: memory.enabled,
    MEMORY_MD_CHAR_LIMIT: clamp(
      200,
      20000,
      envInt(env, "APP_MEMORY_MD_CHAR_LIMIT") ?? memory.memory_char_limit,
    ),
    USER_MD_CHAR_LIMIT: clamp(200, 20000, envInt(env, "APP_USER_MD_CHAR_LIMIT") ?? memory.user_char_limit),
  };
}

/** Settings as the config.py import computed them: env, else config.json read by its schema; `lectures` = the config.json paths read (BOOT_READ_PATHS), `file` = the typed view of that file. */
export function computeSettings(env: Env, raw: unknown, root: string, configPath?: string) {
  const parsed = parseConfigFile(raw);
  reportConfigFallbacks(parsed.fallbacks);
  const reads = new Set<string>();
  const file = recordReads(parsed.file, reads);
  const { llama, llm, desktop, mcp, database, app, maintenance, metrics, skills } = file;

  const PROJECT_ROOT = root;
  const DATA_DIR = readDataDir(env, root);
  const inData = (p: string): string => realpathLenient(p.startsWith("/") ? p : `${DATA_DIR}/${p}`);
  const CONFIG_JSON_PATH = configPath ?? resolveConfigJsonPath(env, root);
  const BUILD_ID = buildIdFrom(env["APP_BUILD_ID"]);

  const { LLAMA_IP, LLAMA_PORT, LLAMA_URL, LLAMA_API_KEY, LLAMA_MODEL, LLAMA_PROVIDER_TYPE, LLAMA_ENGINE } =
    engineHotSettings(env, file);
  const LLAMA_TIMEOUT_SEC = envInt(env, "LLAMA_TIMEOUT_SEC") ?? llama.timeout_sec;
  const LLAMA_RETRIES = envInt(env, "LLAMA_RETRIES") ?? llama.retries;
  const LLAMA_RETRY_BACKOFF_SEC = envFloat(env, "LLAMA_RETRY_BACKOFF_SEC") ?? llama.retry_backoff_sec;
  const LLAMA_RETRY_BACKOFF_CAP_S = envFloat(env, "LLAMA_RETRY_BACKOFF_CAP_S") ?? llama.retry_backoff_cap_s;
  const LLAMA_LOADING_WAIT_S = envFloat(env, "LLAMA_LOADING_WAIT_S") ?? llama.loading_wait_s;
  const LLAMA_SSE_PING_INTERVAL_S = envInt(env, "LLAMA_SSE_PING_INTERVAL_S") ?? llama.sse_ping_interval_s;
  const LLAMA_RETURN_PROGRESS = envFlag(env, "LLAMA_RETURN_PROGRESS") ?? llama.return_progress;
  const LLAMA_RESUMABLE_STREAM = envFlag(env, "LLAMA_RESUMABLE_STREAM") ?? llama.resumable_stream;
  const LLAMA_REASONING_CONTROL = envFlag(env, "LLAMA_REASONING_CONTROL") ?? llama.reasoning_control;
  const LLAMA_REASONING_SOFT_BUDGET_TOKENS =
    envInt(env, "LLAMA_REASONING_SOFT_BUDGET_TOKENS") ?? llama.reasoning_soft_budget_tokens;
  const LLAMA_MAX_TOOL_ITERATIONS = envInt(env, "LLAMA_MAX_TOOL_ITERATIONS") ?? llama.max_tool_iterations;
  const LLAMA_TOOL_TIMEOUT_S = envInt(env, "LLAMA_TOOL_TIMEOUT_S") ?? llama.tool_timeout_s;
  const LLAMA_TOOL_LOOP_MAX_S = Math.max(0, envInt(env, "LLAMA_TOOL_LOOP_MAX_S") ?? llama.tool_loop_max_s);
  const LLAMA_THINKING_BUDGET_TOKENS =
    envInt(env, "LLAMA_THINKING_BUDGET_TOKENS") ?? llama.thinking_budget_tokens;
  const LLAMA_MAX_TOKENS_CHAT = envInt(env, "LLAMA_MAX_TOKENS_CHAT") ?? llama.max_tokens_chat;
  const LLAMA_MAX_TOKENS_THINKING = envInt(env, "LLAMA_MAX_TOKENS_THINKING") ?? llama.max_tokens_thinking;
  const LLAMA_THINKING_OUTPUT_UNCAPPED =
    envFlag(env, "LLAMA_THINKING_OUTPUT_UNCAPPED") ?? llama.thinking_output_uncapped;
  const DETACH_RUN_ON_DISCONNECT =
    envFlag(env, "APP_DETACH_RUN_ON_DISCONNECT") ?? llm.detach_run_on_disconnect;
  const LLAMA_CONTENT_RESUME_MAX = Math.max(
    0,
    envInt(env, "LLAMA_CONTENT_RESUME_MAX") ?? llama.content_resume_max,
  );
  const LLAMA_THINK_RESUME_MAX = Math.max(0, envInt(env, "LLAMA_THINK_RESUME_MAX") ?? llama.think_resume_max);
  const LLAMA_THINK_RESUME_TOTAL_TOKENS = Math.max(
    0,
    envInt(env, "LLAMA_THINK_RESUME_TOTAL_TOKENS") ?? llama.think_resume_total_tokens,
  );

  const desktopHot = desktopHotSettings(env, file);
  const DESKTOP_TRANSPORT_RETRIES = clamp(
    0,
    2,
    envInt(env, "APP_DESKTOP_TRANSPORT_RETRIES") ?? desktop.transport_retries,
  );
  const DESKTOP_FRAME_STRICT_OWNER =
    envFlag(env, "APP_DESKTOP_FRAME_STRICT_OWNER") ?? desktop.frame_strict_owner;
  const DESKTOP_ACT_SETTLE_QUIET_MS = Math.max(
    50,
    envInt(env, "APP_DESKTOP_ACT_SETTLE_QUIET_MS") ?? desktop.act_settle_quiet_ms,
  );
  const DESKTOP_ACT_SETTLE_POLL_MS = Math.max(
    30,
    envInt(env, "APP_DESKTOP_ACT_SETTLE_POLL_MS") ?? desktop.act_settle_poll_ms,
  );
  const CTX_IMAGE_TOKEN_COST = Math.max(
    256,
    envInt(env, "APP_CTX_IMAGE_TOKEN_COST") ?? llm.ctx_image_token_cost,
  );
  const DESKTOP_MAX_ELEMENTS = clamp(0, 400, envInt(env, "APP_DESKTOP_MAX_ELEMENTS") ?? desktop.max_elements);
  let DESKTOP_OBSERVE_SCOPE = trimWhiteSpace(
    envText(env, "APP_DESKTOP_OBSERVE_SCOPE") ?? desktop.observe_scope,
  ).toLowerCase();
  if (!["focus", "monitor", "desktop"].includes(DESKTOP_OBSERVE_SCOPE)) DESKTOP_OBSERVE_SCOPE = "focus";
  const DESKTOP_TOOL_RESULT_MAX_TOKENS = Math.max(
    0,
    envInt(env, "APP_DESKTOP_TOOL_RESULT_MAX_TOKENS") ?? desktop.tool_result_max_tokens,
  );
  const DESKTOP_EXPOSE_RAW_TOOLS = envFlag(env, "APP_DESKTOP_EXPOSE_RAW_TOOLS") ?? desktop.expose_raw_tools;
  // The environment can strengthen this switch, never relax it.
  const DESKTOP_DISABLE_SHELL = envFlag(env, "APP_DESKTOP_DISABLE_SHELL") === true || desktop.disable_shell;

  const TOOLS_CACHE_TTL_SEC = envFloat(env, "MCP_TOOLS_CACHE_TTL_SEC") ?? mcp.tools_cache_ttl_sec;
  const LOCAL_MCP_HOST = envText(env, "LOCAL_MCP_HOST") ?? mcp.local_host;
  const LOCAL_MCP_PORT = envInt(env, "LOCAL_MCP_PORT") ?? mcp.local_port;
  const LOCAL_MCP_SERVERS_RAW = mcp.local_servers;
  const DB_RAW = envText(env, "APP_DB_PATH") ?? retiredPath("APP_DB_PATH", app.db_path);
  // The base file as written under the data folder, not resolved: the local token and the data folders follow its folder.
  const dbFolderAsWritten = path.posix.dirname(
    resolveRel(DB_RAW.startsWith("/") ? DB_RAW : `${DATA_DIR}/${DB_RAW}`, DATA_DIR),
  );
  const dbFolder = realpathLenient(dbFolderAsWritten);
  const LOCAL_MCP_TOKEN_FILE = realpathLenient(`${dbFolderAsWritten}/.local_mcp_token`);
  const LOCAL_MCP_TOKEN =
    trimWhiteSpace(envText(env, "LOCAL_MCP_TOKEN") ?? mcp.local_token) ||
    readLocalToken(LOCAL_MCP_TOKEN_FILE);
  const builtinDescriptor = builtinLocalMcpFrom(
    LOCAL_MCP_HOST,
    LOCAL_MCP_PORT,
    LOCAL_MCP_SERVERS_RAW?.["local-tools"],
  );
  const LOCAL_MCP_TRANSPORT =
    trimWhiteSpace(envText(env, "LOCAL_MCP_TRANSPORT") ?? "") || builtinDescriptor.transport;
  const LOCAL_MCP_URL_EXPLICIT = trimWhiteSpace(envText(env, "LOCAL_MCP_URL") ?? mcp.local_url);
  const LOCAL_MCP_URL = LOCAL_MCP_URL_EXPLICIT || builtinLocalMcpUrlFrom(builtinDescriptor);
  const LOCAL_MCP_TOOL_FAMILIES =
    trimWhiteSpace(envText(env, "LOCAL_MCP_TOOL_FAMILIES") ?? mcp.local_tool_families) || "all";
  const tokensEnv = envText(env, "LOCAL_MCP_CLIENT_TOKENS");
  const tokensFile = tokensEnv === undefined ? mcp.local_client_tokens : {};
  const LOCAL_MCP_CLIENT_TOKENS = parseClientTokens(tokensEnv, tokensFile);
  const LOCAL_MCP_CLIENT_TOKEN_FAMILIES = parseClientTokenFamilies(tokensEnv, tokensFile);
  const DB_PATH = resolveRel(DB_RAW, DATA_DIR);

  let DB_BACKEND =
    trimWhiteSpace(envText(env, "APP_DB_BACKEND") ?? database.backend).toLowerCase() || "sqlite";
  DB_BACKEND = DB_ALIASES.get(DB_BACKEND) ?? DB_BACKEND;
  if (!["sqlite", "postgres"].includes(DB_BACKEND) && !DB_BACKENDS_RETIRED.includes(DB_BACKEND)) {
    process.stderr.write(
      `[config] database.backend=${JSON.stringify(DB_BACKEND)} inconnu — SQLite utilisé.\n`,
    );
    DB_BACKEND = "sqlite";
  }
  const DB_HOST = envText(env, "APP_DB_HOST") ?? database.host;
  const DB_PORT = (envInt(env, "APP_DB_PORT") ?? database.port) || (DB_PORTS.get(DB_BACKEND) ?? 0);
  const DB_NAME = envText(env, "APP_DB_NAME") ?? database.name;
  const DB_USER = envText(env, "APP_DB_USER") ?? database.user;
  const DB_TLS = (envText(env, "APP_DB_TLS") ?? database.tls).toLowerCase();
  const DB_POOL_MAX = Math.max(1, envInt(env, "APP_DB_POOL_MAX") ?? database.pool_max);
  const DB_TIMEOUT = Math.max(5, envFloat(env, "APP_DB_TIMEOUT") ?? database.timeout);
  const DB_GENERATION = database.generation;
  if (DB_BACKENDS_RETIRED.includes(DB_BACKEND))
    process.stderr.write(`[config] ${retiredBackendMessage(DB_BACKEND)}\n`);

  const MAX_RECENT_CHATS = envInt(env, "APP_MAX_RECENT_CHATS") ?? app.max_recent_chats;
  const METRICS_RETENTION_DAYS = Math.max(
    0,
    envInt(env, "APP_METRICS_RETENTION_DAYS") ?? maintenance.metrics_retention_days,
  );
  const USAGE_EVENTS_RETENTION_DAYS = Math.max(
    0,
    envInt(env, "APP_USAGE_EVENTS_RETENTION_DAYS") ?? maintenance.usage_events_retention_days,
  );
  const SESSION_MESSAGES_RETENTION_DAYS = Math.max(
    0,
    envInt(env, "APP_SESSION_MESSAGES_RETENTION_DAYS") ?? maintenance.session_messages_retention_days,
  );
  const METRICS_TIMEZONE = envText(env, "APP_METRICS_TIMEZONE") ?? metrics.timezone;
  const METRICS_BUSINESS_START = clamp(
    0,
    23,
    envInt(env, "APP_METRICS_BUSINESS_START") ?? metrics.business_hours.start,
  );
  const METRICS_BUSINESS_END = clamp(
    1,
    24,
    envInt(env, "APP_METRICS_BUSINESS_END") ?? metrics.business_hours.end,
  );
  const METRICS_BUSINESS_DAYS = envText(env, "APP_METRICS_BUSINESS_DAYS") ?? metrics.business_hours.days;
  const TOOL_METRICS_RETENTION_DAYS = Math.max(
    0,
    envInt(env, "APP_TOOL_METRICS_RETENTION_DAYS") ?? maintenance.tool_metrics_retention_days,
  );
  const ROUTINE_RUNS_RETENTION_DAYS = Math.max(
    0,
    envInt(env, "APP_ROUTINE_RUNS_RETENTION_DAYS") ?? maintenance.routine_runs_retention_days,
  );
  const MAINTENANCE_HOUR = clamp(0, 23, envInt(env, "APP_MAINTENANCE_HOUR") ?? maintenance.hour);

  const prompts = app.system_prompts;
  const promptDirs = promptFolders({ PROJECT_ROOT, DATA_DIR });
  const SYSTEM_PROMPT_DEFAULT_PATH = promptSource(
    resolveRel(envText(env, "APP_SYSTEM_PROMPT_DEFAULT") ?? prompts.default, root),
    promptDirs,
  );
  const SYSTEM_PROMPT_AX_MEMORY_HEADER_PATH = promptSource(
    resolveRel(envText(env, "APP_SYSTEM_PROMPT_AX_MEMORY_HEADER") ?? prompts.ax_memory_header, root),
    promptDirs,
  );
  const SYSTEM_PROMPT_COMPRESSOR_PATH = promptSource(
    resolveRel(envText(env, "APP_SYSTEM_PROMPT_COMPRESSOR") ?? prompts.compressor, root),
    promptDirs,
  );

  const MAX_UPLOAD_MB = envInt(env, "APP_MAX_UPLOAD_MB") ?? app.max_upload_mb;
  const MAX_UPLOAD_BYTES = Math.max(1, MAX_UPLOAD_MB) * 1024 * 1024;
  const MAX_AVATAR_BYTES = 5 * 1024 * 1024;

  const compressionHot = compressionHotSettings(env, file);
  const PRUNE_EVERY_ITERS = clamp(0, 1000, envInt(env, "APP_PRUNE_EVERY_ITERS") ?? llm.prune.every_iters);
  const COMPACTIONS_PER_RUN_MAX = clamp(
    1,
    64,
    envInt(env, "APP_COMPACTIONS_PER_RUN_MAX") ?? llm.compaction.per_run_max,
  );
  const THINKING_HISTORY_MAX_CHARS = Math.max(
    0,
    envInt(env, "APP_THINKING_HISTORY_MAX_CHARS") ?? llm.thinking.history_max_chars,
  );

  const { task } = llm;
  const iterations = task.max_iters;
  const iterationsGeneral = envInt(env, "APP_TASK_MAX_ITERS_GENERAL") ?? iterations.general;
  const TASK_CHILD_TIMEOUT_S = clamp(
    60,
    21600,
    envInt(env, "APP_TASK_CHILD_TIMEOUT_S") ?? task.child_timeout_s,
  );
  const TASK_SUBAGENT_DEPTH = clamp(1, 3, envInt(env, "APP_TASK_SUBAGENT_DEPTH") ?? task.subagent_depth);
  const TASK_RESUME_TTL_S = clamp(60, 86400, envInt(env, "APP_TASK_RESUME_TTL_S") ?? task.resume_ttl_s);
  const TASK_RESUME_MAX = clamp(1, 500, envInt(env, "APP_TASK_RESUME_MAX") ?? task.resume_max);
  const TASK_MAX_ITERS_EXPLORE = clamp(
    1,
    500,
    envInt(env, "APP_TASK_MAX_ITERS_EXPLORE") ?? iterations.explore,
  );
  const TASK_MAX_ITERS_GENERAL = clamp(1, 500, iterationsGeneral);
  // An unset `custom` follows `general`, env included, before the bounds.
  const TASK_MAX_ITERS_CUSTOM = clamp(
    1,
    500,
    envInt(env, "APP_TASK_MAX_ITERS_CUSTOM") ?? iterations.custom ?? iterationsGeneral,
  );
  const TASK_MAX_ITERS_IMPLEMENT = clamp(
    1,
    500,
    envInt(env, "APP_TASK_MAX_ITERS_IMPLEMENT") ?? iterations.implement,
  );
  const TASK_MAX_ITERS_VERIFY = clamp(1, 500, envInt(env, "APP_TASK_MAX_ITERS_VERIFY") ?? iterations.verify);
  const TASK_MAX_ITERS_WEB = clamp(1, 500, envInt(env, "APP_TASK_MAX_ITERS_WEB") ?? iterations.web);
  const TASK_MAX_ITERS_PR = clamp(1, 500, envInt(env, "APP_TASK_MAX_ITERS_PR") ?? iterations.pr);
  const AGENTS_ENABLED = task.enabled;
  const GIT_TOOL_TIMEOUT_S = clamp(5, 600, envInt(env, "APP_GIT_TOOL_TIMEOUT_S") ?? file.tools.git.timeout_s);

  const SANDBOX_DIR = inData(
    envText(env, "APP_SANDBOX_DIR") ?? retiredPath("APP_SANDBOX_DIR", app.sandbox_dir),
  );
  const MEMORY_DIR = inData(
    trimWhiteSpace(envText(env, "APP_MEMORY_DIR") ?? retiredPath("APP_MEMORY_DIR", app.memory_dir)),
  );
  const SKILLS_DIR = inData(envText(env, "APP_SKILLS_DIR") ?? retiredPath("APP_SKILLS_DIR", skills.dir));
  const USER_SKILLS_DIR = inData(
    envText(env, "APP_USER_SKILLS_DIR") ??
      retiredPath("APP_USER_SKILLS_DIR", skills.user_dir) ??
      defaultDataDir(dbFolder, DATA_DIR, "user_skills"),
  );
  const SKINS_DIR = inData(
    envText(env, "APP_SKINS_DIR") ??
      retiredPath("APP_SKINS_DIR", file.skins.dir) ??
      defaultDataDir(dbFolder, DATA_DIR, "user_skins"),
  );
  // Read live by the tool host (office/preview.ts): warned here, from the view that records no boot read.
  if (envText(env, "APP_OFFICE_CACHE_DIR") === undefined)
    retiredPath("APP_OFFICE_CACHE_DIR", parsed.file.office_preview.cache_dir.trim() || null);
  const SKILLS_CHAR_BUDGET = Math.max(0, envInt(env, "APP_SKILLS_CHAR_BUDGET") ?? skills.char_budget);
  const SKILLS_INDEX_BUDGET = Math.max(0, envInt(env, "APP_SKILLS_INDEX_BUDGET") ?? skills.index_budget);

  // Debug capture keeps request bodies: an env value that is not a boolean word turns it off (warned).
  const LLM_DEBUG_ENABLED =
    envText(env, "APP_LLM_DEBUG_ENABLED") === undefined
      ? llm.debug.enabled
      : (envFlag(env, "APP_LLM_DEBUG_ENABLED") ?? false);
  const LLM_DEBUG_MAX_ENTRIES = Math.max(
    10,
    envInt(env, "APP_LLM_DEBUG_MAX_ENTRIES") ?? llm.debug.max_entries,
  );
  const LLM_DEBUG_MAX_BODY_CHARS = Math.max(
    1000,
    envInt(env, "APP_LLM_DEBUG_MAX_BODY_CHARS") ?? llm.debug.max_body_chars,
  );

  const memoryHot = memoryHotSettings(env, file);

  const SESSION_SECRET = resolveSessionSecret(env, app.session_secret, DB_PATH);

  const SYSTEM_PROMPT_DEFAULT = loadPrompt(SYSTEM_PROMPT_DEFAULT_PATH);
  const SYSTEM_PROMPT_AX_MEMORY_HEADER = loadPrompt(SYSTEM_PROMPT_AX_MEMORY_HEADER_PATH);
  const SYSTEM_PROMPT_COMPRESSOR = loadPrompt(SYSTEM_PROMPT_COMPRESSOR_PATH);
  const BOOT_READ_PATHS: ReadonlySet<string> = reads;

  const settings = {
    PROJECT_ROOT,
    DATA_DIR,
    CONFIG_JSON_PATH,
    BUILD_ID,
    LLAMA_IP,
    LLAMA_PORT,
    LLAMA_URL,
    LLAMA_API_KEY,
    LLAMA_MODEL,
    LLAMA_PROVIDER_TYPE,
    LLAMA_ENGINE,
    LLAMA_TIMEOUT_SEC,
    LLAMA_RETRIES,
    LLAMA_RETRY_BACKOFF_SEC,
    LLAMA_RETRY_BACKOFF_CAP_S,
    LLAMA_LOADING_WAIT_S,
    LLAMA_SSE_PING_INTERVAL_S,
    LLAMA_RETURN_PROGRESS,
    LLAMA_RESUMABLE_STREAM,
    LLAMA_REASONING_CONTROL,
    LLAMA_REASONING_SOFT_BUDGET_TOKENS,
    LLAMA_MAX_TOOL_ITERATIONS,
    LLAMA_TOOL_TIMEOUT_S,
    LLAMA_TOOL_LOOP_MAX_S,
    LLAMA_THINKING_BUDGET_TOKENS,
    LLAMA_MAX_TOKENS_CHAT,
    LLAMA_MAX_TOKENS_THINKING,
    LLAMA_THINKING_OUTPUT_UNCAPPED,
    DETACH_RUN_ON_DISCONNECT,
    LLAMA_CONTENT_RESUME_MAX,
    LLAMA_THINK_RESUME_MAX,
    LLAMA_THINK_RESUME_TOTAL_TOKENS,
    ...desktopHot,
    DESKTOP_TRANSPORT_RETRIES,
    DESKTOP_FRAME_STRICT_OWNER,
    DESKTOP_ACT_SETTLE_QUIET_MS,
    DESKTOP_ACT_SETTLE_POLL_MS,
    CTX_IMAGE_TOKEN_COST,
    DESKTOP_MAX_ELEMENTS,
    DESKTOP_OBSERVE_SCOPE,
    DESKTOP_TOOL_RESULT_MAX_TOKENS,
    DESKTOP_EXPOSE_RAW_TOOLS,
    DESKTOP_DISABLE_SHELL,
    TOOLS_CACHE_TTL_SEC,
    LOCAL_MCP_HOST,
    LOCAL_MCP_PORT,
    LOCAL_MCP_SERVERS_RAW,
    LOCAL_MCP_TOKEN_FILE,
    LOCAL_MCP_TOKEN,
    LOCAL_MCP_TRANSPORT,
    LOCAL_MCP_URL_EXPLICIT,
    LOCAL_MCP_URL,
    LOCAL_MCP_TOOL_FAMILIES,
    LOCAL_MCP_CLIENT_TOKENS,
    LOCAL_MCP_CLIENT_TOKEN_FAMILIES,
    DB_PATH,
    DB_BACKEND,
    DB_BACKENDS_RETIRED,
    DB_HOST,
    DB_PORT,
    DB_NAME,
    DB_USER,
    DB_TLS,
    DB_POOL_MAX,
    DB_TIMEOUT,
    DB_GENERATION,
    MAX_RECENT_CHATS,
    METRICS_RETENTION_DAYS,
    USAGE_EVENTS_RETENTION_DAYS,
    SESSION_MESSAGES_RETENTION_DAYS,
    METRICS_TIMEZONE,
    METRICS_BUSINESS_START,
    METRICS_BUSINESS_END,
    METRICS_BUSINESS_DAYS,
    TOOL_METRICS_RETENTION_DAYS,
    ROUTINE_RUNS_RETENTION_DAYS,
    MAINTENANCE_HOUR,
    SYSTEM_PROMPT_DEFAULT_PATH,
    SYSTEM_PROMPT_AX_MEMORY_HEADER_PATH,
    SYSTEM_PROMPT_COMPRESSOR_PATH,
    MAX_UPLOAD_MB,
    MAX_UPLOAD_BYTES,
    MAX_AVATAR_BYTES,
    SANDBOX_IMPORT_MAX_PCT_DEFAULT,
    ...compressionHot,
    COMPACTIONS_PER_RUN_MAX,
    PRUNE_EVERY_ITERS,
    THINKING_HISTORY_MAX_CHARS,
    TASK_CHILD_TIMEOUT_S,
    TASK_SUBAGENT_DEPTH,
    TASK_RESUME_TTL_S,
    TASK_RESUME_MAX,
    TASK_MAX_ITERS_EXPLORE,
    TASK_MAX_ITERS_GENERAL,
    TASK_MAX_ITERS_CUSTOM,
    TASK_MAX_ITERS_IMPLEMENT,
    TASK_MAX_ITERS_VERIFY,
    TASK_MAX_ITERS_WEB,
    TASK_MAX_ITERS_PR,
    AGENTS_ENABLED,
    GIT_TOOL_TIMEOUT_S,
    SANDBOX_DIR,
    MEMORY_DIR,
    SKILLS_DIR,
    USER_SKILLS_DIR,
    SKINS_DIR,
    SKILLS_CHAR_BUDGET,
    SKILLS_INDEX_BUDGET,
    LLM_DEBUG_ENABLED,
    LLM_DEBUG_MAX_ENTRIES,
    LLM_DEBUG_MAX_BODY_CHARS,
    ...memoryHot,
    SESSION_SECRET,
    SYSTEM_PROMPT_DEFAULT,
    SYSTEM_PROMPT_AX_MEMORY_HEADER,
    SYSTEM_PROMPT_COMPRESSOR,
    HOT_RELOAD_PREFIXES,
    HOT_RELOAD_PATHS,
    BOOT_READ_PATHS,
  };
  return { reglages: settings, lectures: BOOT_READ_PATHS, file: parsed.file };
}

export type Settings = ReturnType<typeof computeSettings>["reglages"];

/** Variables naming a folder of the instance's data, which other modules and child processes read by themselves. */
const FOLDER_VARIABLES = [
  "APP_SANDBOX_DIR",
  "APP_SKILLS_DIR",
  "APP_USER_SKILLS_DIR",
  "APP_FILE_HISTORY_DIR",
  "CHART_CACHE_DIR",
  "ELPIS_APP_LOG_DIR",
  "ELPIS_AUDIT_DIR",
  "ELPIS_BROWSER_CA_DIR",
  "ELPIS_CHAT_RUNS_DIR",
  "ELPIS_TASK_RESUME_DIR",
  "LLAMA_WATCH_DIR",
];

/** Folder variables as the settings resolve them: an unset store gets its folder, a relative value starts from the data folder. */
export function propagateEnv(env: Record<string, string | undefined>, settings: Settings): void {
  env["APP_SANDBOX_DIR"] ??= settings.SANDBOX_DIR;
  env["APP_SKILLS_DIR"] ??= settings.SKILLS_DIR;
  env["APP_USER_SKILLS_DIR"] ??= settings.USER_SKILLS_DIR;
  for (const name of FOLDER_VARIABLES) {
    const dir = env[name]?.trim();
    if (dir && !dir.startsWith("/")) env[name] = resolveRel(dir, settings.DATA_DIR);
  }
}
