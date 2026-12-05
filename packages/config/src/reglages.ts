// SPDX-License-Identifier: MIT
/** packages/config/src/reglages.ts — every setting of config.py: env, else config.json read by its schema, else the default, computed as the Python import did. */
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

import {
  bestEffort,
  bitsInterdits,
  comparePointsDeCode,
  groupeDonnees,
  realpathLenient,
  trimEndChars,
  trimWhiteSpace,
} from "@elpis/common";
import { avecVerrouSync } from "@elpis/locks";

import {
  ecrireTout,
  isAbsence,
  withFallback,
  estErreurSysteme,
  resolveConfigJsonPath,
  resolvePath,
  resolveRel,
  STRICT_UTF8,
} from "./brut";
import type { Env } from "./brut";
import { parseConfigFile, recordReads, SANDBOX_IMPORT_MAX_PCT_DEFAULT } from "./config-file-schema";
import type { ConfigFile, DesktopTargetEntry, LocalToolsOverride } from "./config-file-schema";
import { envFlag, envFloat, envInt, envText } from "./env";
import { reportConfigFallbacks } from "./report";
import { promptFolders, promptSource } from "./system-prompts";

export interface CibleDesktop {
  name: string;
  os: string;
  agent_url: string;
  /** Jeton partagé avec l'agent de bureau (`agent_token.txt` de la machine) ; vide : `DESKTOP_AGENT_TOKEN` du processus. */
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
  "llm.scheduling_mode",
  "app.max_recent_chats",
  "maintenance.daily_digest_enabled",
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

/** Type de moteur d'un `llama.engine` (alias compris) : `llamacpp`, `vllm`, `sglang`, sinon `generic`. */
export function typeMoteurLlama(brut: string): string {
  return ALIAS_MOTEUR_LLAMA.get(trimWhiteSpace(brut).toLowerCase()) ?? "generic";
}

/** URL `…/v1/chat/completions` d'un `llama.url` donné en base (`http://h:p`), en `…/v1` ou déjà complet ; vide si vide. */
export function urlChatLlama(brut: string): string {
  const u = trimEndChars(trimWhiteSpace(brut), "/");
  if (!u || u.endsWith("/chat/completions")) return u;
  return u.endsWith("/v1") ? `${u}/chat/completions` : `${u}/v1/chat/completions`;
}

const ALIAS_BASE: ReadonlyMap<string, string> = new Map([
  ["postgresql", "postgres"],
  ["pg", "postgres"],
]);

const PORT_BASE: ReadonlyMap<string, number> = new Map([["postgres", 5432]]);

const BUILD_ID_SUR = /^[A-Za-z0-9._-]{1,64}$/;

/** Identifiant de version injectable tel quel dans une page : 1 à 64 caractères parmi lettres et chiffres ASCII, `.`, `_`, `-`. */
export function buildIdValide(v: unknown): v is string {
  return typeof v === "string" && BUILD_ID_SUR.test(v);
}

/** `APP_BUILD_ID` s'il est valide, sinon un identifiant neuf « secondes-6 hex ». */
export function buildIdDepuis(v: unknown): string {
  return buildIdValide(v) ? v : `${Math.floor(Date.now() / 1000)}-${randomBytes(3).toString("hex")}`;
}

/** Gardés tels quels (jamais de repli SQLite) : l'ouverture de la base les refuse avec `retiredBackendMessage`. */
export const DB_BACKENDS_RETIRED: readonly string[] = Object.freeze(["mysql", "mariadb"]);

/** `retired_backend_message` : pourquoi une instance sur un moteur retiré ne démarre pas, et comment en sortir. */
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
export function normalizeDesktopTargets(entries: readonly DesktopTargetEntry[]): CibleDesktop[] {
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
        allowed_users: [...users].sort(comparePointsDeCode),
      },
    ];
  });
}

/** `_parse_client_tokens` : `tok:user,…` (env, prioritaire) ou `{"tok": "user"}` (config) ; table sans prototype (`constructor` n'est pas un jeton). */
export function parseClientTokens(
  envVal: string | undefined,
  cfgVal: Readonly<Record<string, string>>,
): Record<string, string> {
  const jetons = Object.create(null) as Record<string, string>;
  if (envVal !== undefined && trimWhiteSpace(envVal)) {
    for (const partie of envVal.split(",")) {
      const deuxPoints = partie.indexOf(":");
      if (deuxPoints < 0) continue;
      const jeton = trimWhiteSpace(partie.slice(0, deuxPoints));
      const compte = trimWhiteSpace(partie.slice(deuxPoints + 1).split(":", 1)[0] ?? "");
      if (jeton && compte) jetons[jeton] = compte;
    }
    return jetons;
  }
  for (const [jeton, compte] of Object.entries(cfgVal)) {
    if (trimWhiteSpace(jeton) && trimWhiteSpace(compte))
      jetons[trimWhiteSpace(jeton)] = trimWhiteSpace(compte.split(":", 1)[0] ?? "");
  }
  return jetons;
}

function familles(spec: string): string[] {
  return spec
    .replaceAll(",", "+")
    .split("+")
    .filter((f) => trimWhiteSpace(f) !== "")
    .map((f) => trimWhiteSpace(f).toLowerCase());
}

/** `_parse_client_token_families` : troisième segment `tok:user:fam1+fam2` (env) ou `"user:fam1+fam2"` (config). */
export function parseClientTokenFamilies(
  envVal: string | undefined,
  cfgVal: Readonly<Record<string, string>>,
): Record<string, string[]> {
  const parJeton = Object.create(null) as Record<string, string[]>;
  if (envVal !== undefined && trimWhiteSpace(envVal)) {
    for (const partie of envVal.split(",")) {
      const bouts = partie.split(":").map((x) => trimWhiteSpace(x));
      const [jeton = "", , spec = ""] = bouts;
      if (bouts.length >= 3 && jeton && spec) parJeton[jeton] = familles(spec);
    }
    return parJeton;
  }
  for (const [jeton, compte] of Object.entries(cfgVal)) {
    if (!compte.includes(":")) continue;
    const liste = familles(compte.slice(compte.indexOf(":") + 1));
    if (liste.length > 0) parJeton[trimWhiteSpace(jeton)] = liste;
  }
  return parJeton;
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
export function builtinLocalMcpDepuis(
  hote: string,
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
    host: override?.host ?? (hote || "127.0.0.1"),
    port: override?.port ?? (port || 8765),
    mount: trimWhiteSpace(mount) ? mount : transport === "sse" ? "/sse" : "/mcp",
  };
}

/** `_builtin_local_mcp_url`: loopback network URL whatever the transport (the tool host is a service). */
export function builtinLocalMcpUrlDepuis(d: BuiltinLocalMcp): string {
  return `http://${d.host || "127.0.0.1"}:${d.port || 8765}${d.mount}`;
}

/** Complète une URL nue (`http://hôte:port`) en `/v1/chat/completions`. */
export function normaliserUrlCompression(url: string): string {
  if (!url) return url;
  const bas = url.toLowerCase();
  if (bas.includes("/v1/chat/completions") || bas.includes("/chat/completions")) return url;
  return `${trimEndChars(url, "/")}/v1/chat/completions`;
}

/** First line of the local token file (CR, LF or CRLF ends it, as the tool host reads it), trimmed; `""` when it is missing or does not read. */
export function lireJetonLocal(fichier: string): string {
  return withFallback(
    "[config] read local token file",
    () =>
      statSync(fichier).isFile()
        ? (STRICT_UTF8.decode(readFileSync(fichier)).split(/\r\n|\r|\n/u, 1)[0] ?? "").trim()
        : "",
    "",
    isAbsence,
  );
}

/** Dossier non vide ? (un dossier vide ou absent n'a rien à préserver) */
function dossierNonVide(chemin: string): boolean {
  return withFallback("[config] list data folder", () => readdirSync(chemin).length > 0, false, isAbsence);
}

/** Default of a data folder: `defautPython`, unless the instance moved (`dbFolder`, the base's physical folder, is not `<racine>/user_db`) where it follows that folder; an old filled folder without a neighbour is kept. */
function defautDonnees(dbFolder: string, racine: string, nom: string, defautPython: string): string {
  if (dbFolder === realpathLenient(`${racine}/user_db`)) return defautPython;
  const voisin = path.posix.join(dbFolder, nom);
  const ancien = resolvePath(defautPython, defautPython, racine);
  return !existsSync(voisin) && dossierNonVide(ancien) ? defautPython : voisin;
}

/** Comme Python : un dossier impossible à créer n'empêche pas le démarrage. */
function creerDossierTolerant(chemin: string): void {
  bestEffort("[config] create data folder", () => mkdirSync(chemin, { recursive: true }));
}

/** Prompt text, line ends brought to `\n` (the model reads it); missing or unreadable: empty. */
function chargerPrompt(chemin: string): string {
  return withFallback(
    "[config] read prompt file",
    () => STRICT_UTF8.decode(readFileSync(chemin)).replace(/\r\n?/gu, "\n"),
    "",
    isAbsence,
  );
}

function avertirSecretFaible(secret: string, source: string): void {
  const s = trimWhiteSpace(secret);
  if (!WEAK_SESSION_SECRETS.has(s.toLowerCase()) && s.length >= 32) return;
  process.stderr.write(
    `\n[CRITICAL] Elpis SESSION_SECRET FAIBLE/PAR DÉFAUT (source=${source}, len=${s.length}) — cookies de ` +
      "session FORGEABLES. Définissez un APP_SESSION_SECRET fort en environnement et faites-le tourner (retirez " +
      "toute valeur committée de config.json / config.json.bak).\n\n",
  );
}

/** Secret lu (blancs retirés par `trim()` natif : `ELPIS_` + hex écrit par configure.py et `creerSecretExclusif`), `null` si le fichier manque ; un fichier qui n'est pas de l'UTF-8 lève comme Python. */
function lireSecret(fichier: string): string | null {
  try {
    return STRICT_UTF8.decode(readFileSync(fichier)).trim();
  } catch (e) {
    if (estErreurSysteme(e)) return null;
    throw e;
  }
}

/** Remet en 0600 un fichier de secret élargi (restauration, copie, chmod à la main) ; sous le groupe des données, retire seulement les droits des autres (groupe de clé posé par l'installation). */
function durcirModeSecret(fichier: string): void {
  try {
    const mode = statSync(fichier).mode & 0o777;
    if ((mode & bitsInterdits()) === 0) return;
    const voulu = groupeDonnees() === null ? 0o600 : mode & 0o740;
    chmodSync(fichier, voulu);
    process.stderr.write(
      `[startup] ${fichier} était en ${mode.toString(8)} (lisible hors propriétaire) — remis en ${voulu.toString(8).padStart(4, "0")}.\n`,
    );
  } catch (e) {
    if (!estErreurSysteme(e)) throw e;
  }
}

/** `_publish_secret` : lien dur exclusif d'un temporaire complet en 0600 ; sur échec, un secret valide posé entre-temps l'emporte, sinon remplacement. */
function creerSecretExclusif(fichier: string): string {
  const secret = `ELPIS_${randomBytes(32).toString("hex")}`;
  const temporaire = `${fichier}.${randomBytes(6).toString("hex")}.tmp`;
  const fd = openSync(temporaire, "wx", 0o600);
  try {
    try {
      ecrireTout(fd, Buffer.from(secret, "utf-8"));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    chmodSync(temporaire, 0o600);
    try {
      linkSync(temporaire, fichier);
      return secret;
    } catch (e) {
      if (!estErreurSysteme(e)) throw e;
    }
    const autre = lireSecret(fichier);
    if (autre !== null && autre.length >= 40) return autre;
    if (autre === null && existsSync(fichier)) throw new Error(`${fichier} illisible pour ce compte`);
    renameSync(temporaire, fichier);
    return secret;
  } finally {
    rmSync(temporaire, { force: true });
  }
}

function secretEphemere(): string {
  return `EPHEMERAL_${randomBytes(16).toString("hex")}`;
}

/** Fichier `<dossier>/.session_secret` : relu s'il est valide (≥ 40 caractères), sinon créé sous `.session_secret.lock` (v1.1, comme Python) ; `null` s'il existe sans être lisible par ce compte (jamais remplacé) ; éphémère en dernier recours. */
function chargerOuCreerSecret(dossier: string): string | null {
  const fichier = `${dossier}/.session_secret`;
  const existant = lireSecret(fichier);
  if (existant !== null && existant.length >= 40) {
    durcirModeSecret(fichier);
    return existant;
  }
  if (existant === null && existsSync(fichier)) return null;
  try {
    mkdirSync(dossier, { recursive: true });
  } catch (e) {
    process.stderr.write(
      `[startup] Impossible de créer ${dossier} pour persister SESSION_SECRET (${String(e)}) — sessions NON ` +
        "persistées entre process et redémarrages.\n",
    );
    return secretEphemere();
  }
  try {
    return avecVerrouSync(`${fichier}.lock`, {}, () => {
      const relu = lireSecret(fichier);
      return relu !== null && relu.length >= 40 ? relu : creerSecretExclusif(fichier);
    });
  } catch (e) {
    process.stderr.write(
      `[startup] Échec d'écriture du SESSION_SECRET dans ${fichier} : ${String(e)}. Fallback EPHEMERAL — les ` +
        "sessions ne survivront PAS au prochain redémarrage. Vérifier les permissions du dossier de la base, OU " +
        "définir APP_SESSION_SECRET dans l'environnement.\n",
    );
  }
  return secretEphemere();
}

/** Secret du fichier explicite `APP_SESSION_SECRET_FILE`, lu seulement ; échoue (CRITICAL nommant la variable) s'il manque ou fait moins de 40 caractères. */
function lireSecretExplicite(fichier: string): string {
  const refuser = (motif: string): never => {
    const message = `APP_SESSION_SECRET_FILE (${fichier}) ${motif} : fichier non modifié, démarrage refusé (sessions cassées entre process sinon).`;
    process.stderr.write(`\n[CRITICAL] Elpis SESSION_SECRET : ${message}\n\n`);
    throw new Error(message);
  };
  let secret: string | null;
  try {
    secret = lireSecret(fichier);
  } catch (e) {
    return refuser(`illisible (${String(e)})`);
  }
  if (secret === null) return refuser("introuvable ou illisible");
  if (secret.length < 40) return refuser("trop court (moins de 40 caractères)");
  return secret;
}

let sessionJsonSignale = false;

/** Précédence : `APP_SESSION_SECRET` > `APP_SESSION_SECRET_FILE` s'il est donné (lu seulement ; l'installation le pose : `app.session_secret` de config.json alors ignoré, signalé une fois) > `app.session_secret` (hors valeurs d'exemple publiées) > fichier près de la base, que l'hôte d'outils (`APP_SERVICE=toolhost`, sans usage du secret) ne lit, ne crée ni ne touche jamais. */
function resoudreSecretSession(env: Env, sessionJson: string, dbPath: string): string {
  const sessionEnv = envText(env, "APP_SESSION_SECRET") ?? "";
  if (sessionEnv) {
    avertirSecretFaible(sessionEnv, "env");
    return sessionEnv;
  }
  const explicite = envText(env, "APP_SESSION_SECRET_FILE") ?? "";
  if (sessionJson && explicite && !sessionJsonSignale) {
    sessionJsonSignale = true;
    process.stderr.write(
      "[WARNING] app.session_secret de config.json ignoré : le secret de session vient de APP_SESSION_SECRET_FILE (installation).\n",
    );
  } else if (
    sessionJson &&
    !explicite &&
    !WEAK_SESSION_SECRETS.has(trimWhiteSpace(sessionJson).toLowerCase())
  ) {
    avertirSecretFaible(sessionJson, "config.json");
    return sessionJson;
  }
  if ((env["APP_SERVICE"] ?? "").toLowerCase() === "toolhost") return secretEphemere();
  if (explicite) return lireSecretExplicite(explicite);
  const secret = chargerOuCreerSecret(path.posix.dirname(dbPath));
  if (secret === null) {
    if (env["APP_MODE"])
      process.stderr.write(
        `\n[CRITICAL] Elpis SESSION_SECRET illisible pour ce compte (${path.posix.dirname(dbPath)}/.session_secret, jamais remplacé) — ` +
          "sessions cassées entre process et redémarrages. Donner à ce service la lecture du fichier, ou configurer APP_SESSION_SECRET.\n\n",
      );
    return secretEphemere();
  }
  if (secret.startsWith("EPHEMERAL_")) {
    process.stderr.write(
      "\n[CRITICAL] Elpis SESSION_SECRET est ÉPHÉMÈRE — sessions cassées entre process et redémarrages. " +
        "Configurez APP_SESSION_SECRET en environnement.\n\n",
    );
  }
  return secret;
}

/** VISION_* and DESKTOP_* settings that `reloadDesktopConfigFromDisk` recomputes (Python's subset): env first, then config.json. */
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
    DESKTOP_REPLAY_SELF_HEAL_MAX: Math.max(
      0,
      envInt(env, "APP_REPLAY_SELF_HEAL_MAX") ?? desktop.replay_self_heal_max,
    ),
    DESKTOP_STALE_FRAME_HAM: clamp(
      0,
      64,
      envInt(env, "APP_DESKTOP_STALE_FRAME_HAM") ?? desktop.stale_frame_ham,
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
    COMPRESSION_ENDPOINT_URL: normaliserUrlCompression(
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
export function calculerReglages(env: Env, brut: unknown, racine: string, cheminConfig?: string) {
  const parsed = parseConfigFile(brut);
  reportConfigFallbacks(parsed.fallbacks);
  const lectures = new Set<string>();
  const file = recordReads(parsed.file, lectures);
  const { llama, llm, desktop, mcp, database, app, maintenance, metrics, skills } = file;

  const PROJECT_ROOT = racine;
  const CONFIG_JSON_PATH = cheminConfig ?? resolveConfigJsonPath(env, racine);
  const BUILD_ID = buildIdDepuis(env["APP_BUILD_ID"]);

  const LLAMA_IP = envText(env, "LLAMA_IP") ?? llama.ip;
  const LLAMA_PORT = envText(env, "LLAMA_PORT") ?? String(llama.port);
  const LLAMA_URL =
    urlChatLlama(envText(env, "LLAMA_URL") ?? llama.url) ||
    `http://${LLAMA_IP}:${LLAMA_PORT}/v1/chat/completions`;
  const LLAMA_API_KEY = trimWhiteSpace(envText(env, "LLAMA_API_KEY") ?? llama.api_key);
  const LLAMA_MODEL = envText(env, "LLAMA_MODEL") ?? llama.model;
  const LLAMA_PROVIDER_TYPE = typeMoteurLlama(envText(env, "LLAMA_ENGINE") ?? llama.engine);
  const LLAMA_ENGINE = LLAMA_PROVIDER_TYPE;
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
  const LLAMA_MAX_CONCURRENCY = envInt(env, "LLAMA_MAX_CONCURRENCY") ?? llama.max_concurrency;
  const LLAMA_MAX_MODELS = envInt(env, "LLAMA_MAX_MODELS") ?? llama.max_models;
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
  const DESKTOP_STUDIO_MAX_NODES = clamp(
    100,
    5000,
    envInt(env, "APP_DESKTOP_STUDIO_MAX_NODES") ?? desktop.studio_max_nodes,
  );
  const DESKTOP_STUDIO_ACT_SETTLE_MS = clamp(
    0,
    10000,
    envInt(env, "APP_DESKTOP_STUDIO_ACT_SETTLE_MS") ?? desktop.studio_act_settle_ms,
  );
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
  const DB_BRUT = envText(env, "APP_DB_PATH") ?? app.db_path;
  // The base file as written under the root, not resolved: the local token and the data folders follow its folder.
  const dbFolderAsWritten = path.posix.dirname(
    resolveRel(DB_BRUT.startsWith("/") ? DB_BRUT : `${racine}/${DB_BRUT}`, racine),
  );
  const dbFolder = realpathLenient(dbFolderAsWritten);
  const LOCAL_MCP_TOKEN_FILE = realpathLenient(`${dbFolderAsWritten}/.local_mcp_token`);
  const LOCAL_MCP_TOKEN =
    trimWhiteSpace(envText(env, "LOCAL_MCP_TOKEN") ?? mcp.local_token) ||
    lireJetonLocal(LOCAL_MCP_TOKEN_FILE);
  const descripteurIntegre = builtinLocalMcpDepuis(
    LOCAL_MCP_HOST,
    LOCAL_MCP_PORT,
    LOCAL_MCP_SERVERS_RAW?.["local-tools"],
  );
  const LOCAL_MCP_TRANSPORT =
    trimWhiteSpace(envText(env, "LOCAL_MCP_TRANSPORT") ?? "") || descripteurIntegre.transport;
  const LOCAL_MCP_URL_EXPLICIT = trimWhiteSpace(envText(env, "LOCAL_MCP_URL") ?? mcp.local_url);
  const LOCAL_MCP_URL = LOCAL_MCP_URL_EXPLICIT || builtinLocalMcpUrlDepuis(descripteurIntegre);
  const LOCAL_MCP_TOOL_FAMILIES =
    trimWhiteSpace(envText(env, "LOCAL_MCP_TOOL_FAMILIES") ?? mcp.local_tool_families) || "all";
  const tokensEnv = envText(env, "LOCAL_MCP_CLIENT_TOKENS");
  const tokensFile = tokensEnv === undefined ? mcp.local_client_tokens : {};
  const LOCAL_MCP_CLIENT_TOKENS = parseClientTokens(tokensEnv, tokensFile);
  const LOCAL_MCP_CLIENT_TOKEN_FAMILIES = parseClientTokenFamilies(tokensEnv, tokensFile);
  const DB_PATH = resolveRel(DB_BRUT, racine);
  const MCP_SERVERS_DIR = resolvePath(
    envText(env, "MCP_SERVERS_DIR") ??
      mcp.servers_dir ??
      defautDonnees(dbFolder, racine, "mcp_custom_servers", "../mcp_custom_servers"),
    "../mcp_custom_servers",
    racine,
  );
  creerDossierTolerant(MCP_SERVERS_DIR);

  let DB_BACKEND =
    trimWhiteSpace(envText(env, "APP_DB_BACKEND") ?? database.backend).toLowerCase() || "sqlite";
  DB_BACKEND = ALIAS_BASE.get(DB_BACKEND) ?? DB_BACKEND;
  if (!["sqlite", "postgres"].includes(DB_BACKEND) && !DB_BACKENDS_RETIRED.includes(DB_BACKEND)) {
    process.stderr.write(
      `[config] database.backend=${JSON.stringify(DB_BACKEND)} inconnu — SQLite utilisé.\n`,
    );
    DB_BACKEND = "sqlite";
  }
  const DB_HOST = envText(env, "APP_DB_HOST") ?? database.host;
  const DB_PORT = (envInt(env, "APP_DB_PORT") ?? database.port) || (PORT_BASE.get(DB_BACKEND) ?? 0);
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
  const DAILY_REPORT_RETENTION_DAYS = Math.max(
    0,
    envInt(env, "APP_DAILY_REPORT_RETENTION_DAYS") ?? maintenance.daily_report_retention_days,
  );
  const MAINTENANCE_HOUR = clamp(0, 23, envInt(env, "APP_MAINTENANCE_HOUR") ?? maintenance.hour);

  const prompts = app.system_prompts;
  const promptDirs = promptFolders(racine);
  const SYSTEM_PROMPT_DEFAULT_PATH = promptSource(
    resolveRel(envText(env, "APP_SYSTEM_PROMPT_DEFAULT") ?? prompts.default, racine),
    promptDirs,
  );
  const SYSTEM_PROMPT_AX_MEMORY_HEADER_PATH = promptSource(
    resolveRel(envText(env, "APP_SYSTEM_PROMPT_AX_MEMORY_HEADER") ?? prompts.ax_memory_header, racine),
    promptDirs,
  );
  const SYSTEM_PROMPT_COMPRESSOR_PATH = promptSource(
    resolveRel(envText(env, "APP_SYSTEM_PROMPT_COMPRESSOR") ?? prompts.compressor, racine),
    promptDirs,
  );

  const MAX_UPLOAD_MB = envInt(env, "APP_MAX_UPLOAD_MB") ?? app.max_upload_mb;
  const MAX_UPLOAD_BYTES = Math.max(1, MAX_UPLOAD_MB) * 1024 * 1024;
  const MAX_AVATAR_BYTES = 5 * 1024 * 1024;

  let LLM_SCHEDULING_MODE = (
    envText(env, "APP_LLM_SCHEDULING") ??
    llm.scheduling_mode ??
    "auto"
  ).toLowerCase();
  if (!["auto", "classic", "optimized"].includes(LLM_SCHEDULING_MODE)) LLM_SCHEDULING_MODE = "auto";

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

  const SANDBOX_DIR = resolvePath(
    envText(env, "APP_SANDBOX_DIR") ?? app.sandbox_dir,
    "user_sandboxes",
    racine,
  );
  const MEMORY_DIR = resolvePath(
    trimWhiteSpace(envText(env, "APP_MEMORY_DIR") ?? app.memory_dir),
    "user_db/memoire",
    racine,
  );
  const SKILLS_DIR = resolvePath(
    envText(env, "APP_SKILLS_DIR") ?? skills.dir,
    "user_db/global_skills",
    racine,
  );
  const USER_SKILLS_DIR = resolvePath(
    envText(env, "APP_USER_SKILLS_DIR") ??
      skills.user_dir ??
      defautDonnees(dbFolder, racine, "user_skills", "user_skills"),
    "user_skills",
    racine,
  );
  const SKINS_DIR = resolvePath(
    envText(env, "APP_SKINS_DIR") ??
      file.skins.dir ??
      defautDonnees(dbFolder, racine, "user_skins", "user_skins"),
    "user_skins",
    racine,
  );
  const SKILLS_MIN_SCORE = Math.max(0, envFloat(env, "APP_SKILLS_MIN_SCORE") ?? skills.min_score);
  const SKILLS_CHAR_BUDGET = Math.max(0, envInt(env, "APP_SKILLS_CHAR_BUDGET") ?? skills.char_budget);
  const SKILLS_INDEX_MAX = Math.max(0, envInt(env, "APP_SKILLS_INDEX_MAX") ?? skills.index_max);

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

  const SESSION_SECRET = resoudreSecretSession(env, app.session_secret, DB_PATH);

  const SYSTEM_PROMPT_DEFAULT = chargerPrompt(SYSTEM_PROMPT_DEFAULT_PATH);
  const SYSTEM_PROMPT_AX_MEMORY_HEADER = chargerPrompt(SYSTEM_PROMPT_AX_MEMORY_HEADER_PATH);
  const SYSTEM_PROMPT_COMPRESSOR = chargerPrompt(SYSTEM_PROMPT_COMPRESSOR_PATH);
  const BOOT_READ_PATHS: ReadonlySet<string> = lectures;

  const reglages = {
    PROJECT_ROOT,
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
    LLAMA_MAX_CONCURRENCY,
    LLAMA_MAX_MODELS,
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
    DESKTOP_STUDIO_MAX_NODES,
    DESKTOP_STUDIO_ACT_SETTLE_MS,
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
    MCP_SERVERS_DIR,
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
    DAILY_REPORT_RETENTION_DAYS,
    MAINTENANCE_HOUR,
    SYSTEM_PROMPT_DEFAULT_PATH,
    SYSTEM_PROMPT_AX_MEMORY_HEADER_PATH,
    SYSTEM_PROMPT_COMPRESSOR_PATH,
    MAX_UPLOAD_MB,
    MAX_UPLOAD_BYTES,
    MAX_AVATAR_BYTES,
    SANDBOX_IMPORT_MAX_PCT_DEFAULT,
    LLM_SCHEDULING_MODE,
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
    SKILLS_MIN_SCORE,
    SKILLS_CHAR_BUDGET,
    SKILLS_INDEX_MAX,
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
  return { reglages, lectures: BOOT_READ_PATHS, file: parsed.file };
}

export type Reglages = ReturnType<typeof calculerReglages>["reglages"];

/** `os.environ.setdefault` de config.py : les sous-process (service MCP…) héritent des chemins absolus résolus. */
export function propagerEnv(env: Record<string, string | undefined>, reglages: Reglages): void {
  const chemins: readonly [string, string][] = [
    ["APP_SANDBOX_DIR", reglages.SANDBOX_DIR],
    ["APP_SKILLS_DIR", reglages.SKILLS_DIR],
    ["APP_USER_SKILLS_DIR", reglages.USER_SKILLS_DIR],
  ];
  for (const [nom, valeur] of chemins) if (env[nom] === undefined) env[nom] = valeur;
}
