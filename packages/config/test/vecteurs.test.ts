// SPDX-License-Identifier: MIT
/** packages/config/test/vecteurs.test.ts — réglages, lectures, avertissements, fonctions et rechargements rejouent les vecteurs Python. */
import { DOSSIER_TEST } from "./environnement";

import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

import { comparePointsDeCode, ErreurPython } from "@elpis/common";

import { readJsonFile, resolveConfigJsonPath } from "../src/brut";
import { parseConfigFile } from "../src/config-file-schema";
import type { ConfigFile } from "../src/config-file-schema";
import { reinitialiserCaches, surchargerConfig } from "../src/index";
import {
  builtinLocalMcpDepuis,
  builtinLocalMcpUrlDepuis,
  calculerReglages,
  normalizeDesktopTargets,
  parseClientTokenFamilies,
  parseClientTokens,
  retiredBackendMessage,
} from "../src/reglages";
import type { Reglages } from "../src/reglages";
import {
  builtinLocalMcp,
  builtinLocalMcpUrl,
  dbPassword,
  featureEnabled,
  getDesktopTarget,
  httpsEnabled,
  httpsPorts,
  maxRecentChats,
  reloadCompressionConfigFromDisk,
  reloadDesktopConfigFromDisk,
  reloadMemoryConfigFromDisk,
  safeSandboxName,
  sandboxImportMaxPct,
  sessionCookieAttrs,
} from "../src/vivant";
import { config } from "../src/instance";

interface Fichier {
  chemin: string;
  texte?: string;
  hex?: string;
  mode?: number;
}

type Appel = { valeur: unknown } | { erreur: string };

interface Fonctions {
  feature_enabled: Record<string, Appel>;
  feature_enabled_defaut_faux: Appel;
  https_enabled: Appel;
  https_ports: Appel;
  session_cookie_attrs: Appel;
  max_recent_chats: Appel;
  sandbox_import_max_pct: Appel;
  db_password: Appel;
  live_config_value: [string, unknown, Appel][];
  builtin_local_mcp: Appel;
  builtin_local_mcp_url: Appel;
  get_desktop_target: [string, Appel][];
}

interface Attendu {
  erreur?: string;
  reglages?: Record<string, unknown>;
  lectures?: { en_moins: string[]; en_plus: string[] };
  avertissements?: string[];
  fonctions?: Fonctions;
  rechargement?: {
    retours: Record<"desktop" | "compression" | "memoire", boolean[]>;
    reglages: Record<string, unknown>;
  };
  modes?: Record<string, string | null>;
}

interface Scenario {
  nom: string;
  env?: Record<string, string>;
  config?: string | null;
  config_hex?: string;
  fichiers?: Fichier[];
  dossiers?: string[];
  liens?: { chemin: string; cible: string }[];
  modes?: string[];
  config_rechargee?: string | null;
  attendu: Attendu;
}

interface CasPur {
  entree: unknown[];
  valeur?: unknown;
  erreur?: string;
}

interface Vecteurs {
  cles: string[];
  reference: { scenario: string; reglages: Record<string, unknown>; lectures: string[] };
  scenarios: Scenario[];
  variantes: Scenario[];
  fonctions_pures: Record<string, CasPur[]>;
}

const RACINE = realpathSync(path.resolve(import.meta.dirname, "..", "..", ".."));
const vecteurs = JSON.parse(
  readFileSync(new URL("./vecteurs/reglages.json", import.meta.url), "utf-8"),
) as Vecteurs;
const FLOTTANTS: Readonly<Record<string, number>> = { nan: Number.NaN, inf: Infinity, "-inf": -Infinity };
const PROMPTS = [
  "SYSTEM_PROMPT_DEFAULT",
  "SYSTEM_PROMPT_AX_MEMORY_HEADER",
  "SYSTEM_PROMPT_COMPRESSOR",
] as const;
const ENV_LU_A_L_APPEL = ["APP_MAX_RECENT_CHATS", "APP_DB_PASSWORD"] as const;

afterAll(() => {
  rmSync(DOSSIER_TEST, { recursive: true, force: true });
});

function decoder(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(decoder);
  if (v !== null && typeof v === "object") {
    const special = (v as Record<string, unknown>)["$flottant"];
    if (typeof special === "string") return FLOTTANTS[special];
    return Object.fromEntries(Object.entries(v).map(([cle, valeur]) => [cle, decoder(valeur)]));
  }
  return v;
}

function jetons(tmp: string): [string, string][] {
  const liste: [string, string][] = [
    [RACINE, "<RACINE>"],
    [tmp, "<TMP>"],
  ];
  const parent = path.dirname(RACINE);
  if (parent !== "/") liste.push([parent, "<RACINE>/.."]);
  return liste;
}

/** Même forme que la sonde Python : chemins portables, ensembles triés, flottants non finis encodés. */
function normaliser(v: unknown, j: [string, string][]): unknown {
  if (typeof v === "string") {
    for (const [prefixe, jeton] of j)
      if (v === prefixe || v.startsWith(`${prefixe}/`)) return jeton + v.slice(prefixe.length);
    return v;
  }
  if (typeof v === "number" && !Number.isFinite(v)) {
    return { $flottant: Number.isNaN(v) ? "nan" : v > 0 ? "inf" : "-inf" };
  }
  if (v instanceof Set) return [...v].map((x) => normaliser(x, j) as string).sort(comparePointsDeCode);
  if (Array.isArray(v)) return v.map((x) => normaliser(x, j));
  if (v !== null && typeof v === "object") {
    return Object.fromEntries(Object.entries(v).map(([cle, valeur]) => [cle, normaliser(valeur, j)]));
  }
  return v;
}

function normaliserReglages(reglages: Reglages, j: [string, string][]): Record<string, unknown> {
  const n = normaliser(reglages, j) as Record<string, unknown>;
  if (/^\d+-[0-9a-f]{6}$/.test(String(n["BUILD_ID"]))) n["BUILD_ID"] = "<VOLATIL>";
  if (/^(?:ELPIS_[0-9a-f]{64}|EPHEMERAL_[0-9a-f]{32})$/.test(String(n["SESSION_SECRET"]))) {
    n["SESSION_SECRET"] = "<VOLATIL>";
  }
  for (const cle of PROMPTS) if (String(n[`${cle}_PATH`]).startsWith("<RACINE>")) n[cle] = "<DEPOT>";
  return n;
}

/** Dossiers de données dont le défaut TS suit la base d'une instance déplacée (écart au Python) : [réglage, nom, défaut Python normalisé]. */
const DONNEES_SOUS_LA_BASE: readonly [string, string, string][] = [
  ["MCP_SERVERS_DIR", "mcp_custom_servers", "<RACINE>/../mcp_custom_servers"],
  ["USER_SKILLS_DIR", "user_skills", "<RACINE>/user_skills"],
  ["SKINS_DIR", "user_skins", "<RACINE>/user_skins"],
];

/** Valeurs attendues du Python, corrigées des écarts : mémoire par défaut dans `user_db/memoire` (dans le dossier des bacs en Python) ; base hors `<racine>/user_db` et défaut Python pris = dossier voisin de la base. */
function avecEcartDonnees(
  attendus: Record<string, unknown>,
  obtenus: Record<string, unknown>,
): Record<string, unknown> {
  const corrige = { ...attendus };
  if (attendus["MEMORY_DIR"] !== undefined && attendus["MEMORY_DIR"] === attendus["SANDBOX_DIR"])
    corrige["MEMORY_DIR"] = "<RACINE>/user_db/memoire";
  const base = String(obtenus["DB_PATH"]);
  const dossierBase = base.slice(0, base.lastIndexOf("/"));
  if (dossierBase === "<RACINE>/user_db") return corrige;
  for (const [cle, nom, defautPython] of DONNEES_SOUS_LA_BASE)
    if (attendus[cle] === defautPython) corrige[cle] = `${dossierBase}/${nom}`;
  return corrige;
}

/** Réglages retirés du TS depuis les vecteurs (écart voulu) : `mcp.server_cmd`, sans lecteur depuis le retrait d'elpis-tools ; `llm.max_runs_per_user`, remplacé par `llm.max_requests_per_user` ; `BACKEND_DIR`, dossier de shared_infra retiré ; familles et adresse publiées pour opencode, retirées avec Remote code. */
const RETIRES: readonly string[] = [
  "MCP_SERVER_CMD",
  "MAX_RUNS_PER_USER",
  "BACKEND_DIR",
  "LOCAL_MCP_OPENCODE_FAMILIES",
  "LOCAL_MCP_OPENCODE_EXCLUDE_FAMILIES",
  "LOCAL_MCP_PUBLIC_URL",
];
const LECTURES_RETIREES: readonly string[] = [
  "mcp.server_cmd",
  "llm.max_runs_per_user",
  "mcp.opencode_families",
  "mcp.opencode_exclude_families",
  "mcp.public_url",
];
const CLES = vecteurs.cles.filter((c) => !RETIRES.includes(c));

/** Écart voulu : chaque machine de bureau porte `agent_token` (vide sans jeton propre). */
function avecJetonAgent(v: unknown): unknown {
  const cible = (t: unknown): unknown =>
    typeof t === "object" && t !== null && !Array.isArray(t) && "agent_url" in t && !("agent_token" in t)
      ? { ...t, agent_token: "" }
      : t;
  return Array.isArray(v) ? v.map(cible) : cible(v);
}

/** Deliberate difference: the built-in service descriptor keeps its five keys only (`expose_opencode` left with Remote code, foreign configuration keys are not copied). */
const DESCRIPTOR_KEYS = new Set(["builtin", "transport", "host", "port", "mount"]);
function sansExposeOpencode(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sansExposeOpencode);
  if (typeof v !== "object" || v === null || !("builtin" in v)) return v;
  return Object.fromEntries(Object.entries(v).filter(([k]) => DESCRIPTOR_KEYS.has(k)));
}

/** Valeurs attendues du Python sans les réglages retirés, machines de bureau munies de leur jeton. */
function avecEcartsRetraits(attendus: Record<string, unknown>): Record<string, unknown> {
  const corrige = { ...attendus };
  for (const cle of RETIRES) delete corrige[cle];
  if ("DESKTOP_TARGETS" in corrige) corrige["DESKTOP_TARGETS"] = avecJetonAgent(corrige["DESKTOP_TARGETS"]);
  const lus = corrige["BOOT_READ_PATHS"];
  if (Array.isArray(lus))
    corrige["BOOT_READ_PATHS"] = lus.filter((l) => !LECTURES_RETIREES.includes(String(l)));
  return corrige;
}

/** Rules of step 4.4 that explain a difference with the Python recording (decisions-4.4.md). */
const RULES = {
  "D-2a":
    "a config.json boolean is a JSON boolean, 0/1 or a boolean word (as_bool and its opposites); anything else takes the default",
  "D-2d": "an env boolean word decides on its own, on or off; other text does not override config.json",
  "D-4":
    "a number is a finite JSON number (an integer key reads a fraction as its integer part) or plain decimal text with ASCII digits within Unicode white space (U+FEFF and U+001C to U+001F are not white space); nan, inf, an unsafe integer, 1_000, other digits or spaces, a fraction written as text on an integer key and booleans take the default",
  "D-5": "a text key holds text: a number, a boolean, a list or an object takes the default",
  unset: "null or blank text means unset: the default, without a trace",
  shape: "a section that is not an object takes its defaults",
  "env decides": "a key the environment decides is not a boot read",
  reload: "a hot reload recomputes the hot settings as at boot: env, then config.json, then the default",
  "fail closed": "an unreadable value on a key that guards a protection takes the restrictive value",
  "prototype key":
    "a table key named __proto__ is not read (Zod's prototype guard); it is listed as a fallback",
  "local-tools":
    "the local-tools override is read by its schema (unset keys null, the port an integer); packages/mcp skips that entry",
  "token line":
    "the local token file's first line ends at CR, LF or CRLF, as the tool host reads the same file; other separators stay in the token",
  quoting: "a value quoted in a message is written as JSON text (double quotes)",
} as const;
type Rule = keyof typeof RULES;

/** Every difference with the Python recording, scenario → key → [value now, rules]; a key is a setting, `boot reads` (paths no longer read), `warnings`, `error` (none now), `functions.<call>` or `reload.<setting>`. */
// prettier-ignore
const SCHEMA_DEVIATIONS: Readonly<Record<string, Readonly<Record<string, readonly [unknown, Rule, ...Rule[]]>>>> = {
  vide: {
    "boot reads": [["mcp.local_token"], "env decides"],
  },
  absent: {
    "boot reads": [["app.db_path", "mcp.servers_dir"], "env decides"],
  },
  exemple: {
    "boot reads": [["mcp.local_token", "mcp.servers_dir"], "env decides"],
  },
  realiste: {
    "LOCAL_MCP_SERVERS_RAW": [{ "local-tools": { transport: "sse", host: null, port: 9877, mount: null } }, "local-tools"],
    "functions.feature_enabled(voice_stt)": [{ valeur: false }, "D-2a"],
    "reload.VISION_FORMAT": ["omniparser", "reload"],
    "reload.VISION_PROMPT": ["", "reload"],
    "reload.VISION_TIMEOUT_SEC": [30, "reload"],
    "reload.COMPRESSION_ENABLED": [true, "reload"],
    "reload.COMPRESSION_EXTERNAL_MODEL": ["", "reload"],
    "reload.COMPACTION_BUFFER_TOKENS": [0, "reload"],
    "reload.COMPACTION_PARTIAL_TARGET_RATIO": [0.6, "reload"],
    "reload.PRUNE_ENABLED": [true, "reload"],
    "reload.PRUNE_MIN_TOKENS": [0, "reload"],
    "reload.MEMORY_ENABLED": [true, "reload"],
  },
  entiers_en_texte: {
    "boot reads": [["app.db_path", "mcp.servers_dir"], "env decides"],
    "LLAMA_RETRIES": [3, "D-4"],
    "LLAMA_THINKING_BUDGET_TOKENS": [8192, "D-4"],
    "LLAMA_TOOL_TIMEOUT_S": [300, "D-4"],
    "METRICS_RETENTION_DAYS": [90, "D-4"],
    "TASK_MAX_ITERS_EXPLORE": [60, "D-4"],
  },
  flottants_et_booleens: {
    "boot reads": [["app.db_path", "desktop.frame_strict_owner", "llama.resumable_stream", "llama.return_progress", "llm.debug.enabled", "llm.detach_run_on_disconnect", "mcp.servers_dir"], "env decides"],
    "COMPACTION_PARTIAL_TARGET_RATIO": [0.6, "D-4"],
    "COMPRESSION_ENABLED": [false, "D-2a"],
    "DB_TIMEOUT": [60, "D-4"],
    "DESKTOP_EXPOSE_RAW_TOOLS": [false, "D-2a"],
    "LLAMA_LOADING_WAIT_S": [90, "D-4"],
    "LLAMA_MAX_TOOL_ITERATIONS": [200, "D-4"],
    "LLAMA_RETRY_BACKOFF_CAP_S": [15, "D-4"],
    "LLAMA_THINKING_OUTPUT_UNCAPPED": [true, "D-2a"],
    "LLAMA_TOOL_TIMEOUT_S": [300, "D-4"],
    "PRUNE_ENABLED": [true, "unset"],
    "SKILLS_MIN_SCORE": [1, "D-4"],
    "THINKING_HISTORY_MAX_CHARS": [400000, "D-4"],
  },
  mauvais_types: {
    "boot reads": [["mcp.servers_dir"], "env decides"],
    "DB_NAME": ["elpis", "D-5"],
    "DB_TLS": ["require", "fail closed"],
    "DB_USER": ["elpis", "D-5"],
    "DESKTOP_SCREENSHOT_FORMAT": ["png", "D-5"],
    "LOCAL_MCP_HOST": ["127.0.0.1", "D-5"],
    "LOCAL_MCP_SERVERS_RAW": [null, "shape"],
    "LOCAL_MCP_URL": ["http://127.0.0.1:8765/mcp", "D-5"],
    "METRICS_TIMEZONE": ["", "D-5"],
    "SESSION_SECRET": ["<VOLATIL>", "D-5"],
    "warnings": [[], "D-5"],
    "functions.session_cookie_attrs": [{ valeur: { cookie_name: "mcpwebui_session", same_site: "lax", https_only: false, max_age: 86400 } }, "shape"],
    "functions.builtin_local_mcp": [{ valeur: { builtin: true, transport: "streamable-http", host: "127.0.0.1", port: 8765, mount: "/mcp" } }, "D-5"],
    "functions.builtin_local_mcp_url": [{ valeur: "http://127.0.0.1:8765/mcp" }, "D-5"],
  },
  hors_bornes_bas: {
    "boot reads": [["app.db_path", "mcp.servers_dir"], "env decides"],
  },
  hors_bornes_haut: {
    "boot reads": [["app.db_path", "mcp.servers_dir"], "env decides"],
    "functions.https_ports": [{ valeur: { main: 1000, admin: 8443 } }, "D-4"],
  },
  env_vides: {
    "boot reads": [["mcp.servers_dir"], "env decides"],
    "LLM_DEBUG_ENABLED": [true, "unset"],
  },
  env_surcharge_tout: {
    "boot reads": [["app.db_path", "app.max_recent_chats", "app.max_upload_mb", "app.memory_dir", "app.sandbox_dir", "app.system_prompts.ax_memory_header", "app.system_prompts.compressor", "app.system_prompts.default", "database.backend", "database.host", "database.name", "database.pool_max", "database.port", "database.timeout", "database.tls", "database.user", "desktop.act_settle_poll_ms", "desktop.act_settle_quiet_ms", "desktop.agent_timeout_sec", "desktop.frame_strict_owner", "desktop.max_elements", "desktop.max_elements_chat", "desktop.observe_scope", "desktop.replay_self_heal_max", "desktop.screenshot_format", "desktop.screenshot_quality", "desktop.stale_frame_ham", "desktop.studio_act_settle_ms", "desktop.studio_max_nodes", "desktop.tool_result_max_chars", "desktop.tool_result_max_tokens", "desktop.transport_retries", "llama.content_resume_max", "llama.engine", "llama.ip", "llama.loading_wait_s", "llama.max_concurrency", "llama.max_models", "llama.max_tokens_chat", "llama.max_tokens_thinking", "llama.max_tool_iterations", "llama.model", "llama.port", "llama.reasoning_control", "llama.reasoning_soft_budget_tokens", "llama.resumable_stream", "llama.retries", "llama.retry_backoff_cap_s", "llama.retry_backoff_sec", "llama.return_progress", "llama.sse_ping_interval_s", "llama.think_resume_max", "llama.think_resume_total_tokens", "llama.thinking_budget_tokens", "llama.thinking_output_uncapped", "llama.timeout_sec", "llama.tool_loop_max_s", "llama.tool_timeout_s", "llama.url", "llm.compaction.buffer_tokens", "llm.compaction.partial_target_ratio", "llm.compaction.per_run_max", "llm.compaction.threshold_pct", "llm.compaction.threshold_tokens", "llm.compression.endpoint_model", "llm.compression.endpoint_timeout_sec", "llm.compression.endpoint_url", "llm.compression.external_model", "llm.compression.max_per_chat", "llm.ctx_image_token_cost", "llm.debug.enabled", "llm.debug.max_body_chars", "llm.debug.max_entries", "llm.detach_run_on_disconnect", "llm.prune.every_iters", "llm.prune.min_tokens", "llm.prune.protect_tokens", "llm.scheduling_mode", "llm.task.child_timeout_s", "llm.task.max_iters.custom", "llm.task.max_iters.explore", "llm.task.max_iters.general", "llm.task.max_iters.implement", "llm.task.max_iters.pr", "llm.task.max_iters.verify", "llm.task.max_iters.web", "llm.task.resume_max", "llm.task.resume_ttl_s", "llm.task.subagent_depth", "llm.thinking.history_max_chars", "maintenance.daily_report_retention_days", "maintenance.hour", "maintenance.metrics_retention_days", "maintenance.routine_runs_retention_days", "maintenance.session_messages_retention_days", "maintenance.tool_metrics_retention_days", "maintenance.usage_events_retention_days", "mcp.local_client_tokens", "mcp.local_host", "mcp.local_port", "mcp.local_token", "mcp.local_tool_families", "mcp.local_url", "mcp.servers_dir", "mcp.tools_cache_ttl_sec", "memory.memory_char_limit", "memory.user_char_limit", "metrics.business_hours.days", "metrics.business_hours.end", "metrics.business_hours.start", "metrics.timezone", "skills.char_budget", "skills.dir", "skills.index_max", "skills.min_score", "skills.user_dir", "skins.dir", "tools.git.timeout_s", "vision.a11y_skip_min", "vision.endpoint_url", "vision.format", "vision.model", "vision.passes", "vision.prompt", "vision.timeout_sec"], "env decides"],
    "DETACH_RUN_ON_DISCONNECT": [false, "D-2d"],
    "LOCAL_MCP_SERVERS_RAW": [{ "local-tools": { transport: "sse", host: null, port: 9877, mount: null } }, "local-tools"],
    "functions.feature_enabled(voice_stt)": [{ valeur: false }, "D-2a"],
    "reload.VISION_ENDPOINT_URL": ["", "reload"],
    "reload.VISION_FORMAT": ["omniparser", "reload"],
    "reload.VISION_MODEL": ["", "reload"],
    "reload.VISION_PASSES": [2, "reload"],
    "reload.VISION_TIMEOUT_SEC": [30, "reload"],
    "reload.VISION_A11Y_SKIP_MIN": [12, "reload"],
    "reload.VISION_RESPONSE_MAP": [{}, "reload"],
    "reload.DESKTOP_AGENT_TIMEOUT_SEC": [30, "reload"],
    "reload.DESKTOP_REPLAY_SELF_HEAL_MAX": [10, "reload"],
    "reload.DESKTOP_STALE_FRAME_HAM": [10, "reload"],
    "reload.DESKTOP_SCREENSHOT_QUALITY": [85, "reload"],
    "reload.DESKTOP_TOOL_RESULT_MAX_CHARS": [60000, "reload"],
    "reload.DESKTOP_MAX_ELEMENTS_CHAT": [0, "reload"],
    "reload.DESKTOP_TARGETS": [[], "reload"],
    "reload.COMPRESSION_ENABLED": [true, "reload"],
    "reload.COMPRESSION_KEEP_RECENT": [6, "reload"],
    "reload.COMPRESSION_KEEP_BRIDGE": [3, "reload"],
    "reload.COMPRESSION_EXTERNAL_MODEL": ["", "reload"],
    "reload.COMPRESSION_ENDPOINT_URL": ["", "reload"],
    "reload.COMPRESSION_ENDPOINT_MODEL": ["", "reload"],
    "reload.COMPRESSION_ENDPOINT_TIMEOUT_SEC": [120, "reload"],
    "reload.COMPRESSION_MAX_PER_CHAT": [12, "reload"],
    "reload.COMPACTION_PARTIAL_TARGET_RATIO": [0.6, "reload"],
    "reload.COMPACTION_THRESHOLD_PCT": [0, "reload"],
    "reload.COMPACTION_THRESHOLD_TOKENS": [0, "reload"],
    "reload.PRUNE_ENABLED": [true, "reload"],
    "reload.PRUNE_PROTECT_TOKENS": [0, "reload"],
    "reload.PRUNE_MIN_TOKENS": [0, "reload"],
    "reload.MEMORY_ENABLED": [true, "reload"],
    "reload.MEMORY_MD_CHAR_LIMIT": [2200, "reload"],
    "reload.USER_MD_CHAR_LIMIT": [1375, "reload"],
  },
  desktop_cibles: {
    "boot reads": [["app.db_path", "mcp.servers_dir"], "env decides"],
    "DESKTOP_TARGETS": [[{ name: "a", os: "linux", agent_url: "http://a", agent_token: "", default: false, access: "list", allowed_users: ["Z", "x", "é"] }, { name: "b", os: "linux", agent_url: "http://b", agent_token: "", default: true, access: "list", allowed_users: [] }, { name: "c", os: "macos", agent_url: "http://c", agent_token: "", default: true, access: "all", allowed_users: [] }], "D-5", "fail closed"],
    "functions.get_desktop_target()": [{ valeur: { name: "b", os: "linux", agent_url: "http://b", agent_token: "", default: true, access: "list", allowed_users: [] } }, "D-5", "fail closed"],
    "functions.get_desktop_target(inconnue)": [{ valeur: { name: "b", os: "linux", agent_url: "http://b", agent_token: "", default: true, access: "list", allowed_users: [] } }, "D-5", "fail closed"],
    "functions.get_desktop_target(a)": [{ valeur: { name: "a", os: "linux", agent_url: "http://a", agent_token: "", default: false, access: "list", allowed_users: ["Z", "x", "é"] } }, "D-5", "fail closed"],
    "functions.get_desktop_target(b)": [{ valeur: { name: "b", os: "linux", agent_url: "http://b", agent_token: "", default: true, access: "list", allowed_users: [] } }, "D-5", "fail closed"],
    "functions.get_desktop_target(12)": [{ valeur: { name: "b", os: "linux", agent_url: "http://b", agent_token: "", default: true, access: "list", allowed_users: [] } }, "D-5", "fail closed"],
  },
  compression_compaction: {
    "boot reads": [["app.db_path", "llm.compression.endpoint_url", "mcp.servers_dir"], "env decides"],
    "PRUNE_ENABLED": [true, "D-2a"],
    "reload.COMPRESSION_KEEP_RECENT": [6, "reload"],
    "reload.COMPRESSION_KEEP_BRIDGE": [3, "reload"],
    "reload.COMPRESSION_EXTERNAL_MODEL": ["", "reload"],
    "reload.COMPRESSION_ENDPOINT_MODEL": ["", "reload"],
    "reload.PRUNE_ENABLED": [true, "reload"],
    "reload.PRUNE_PROTECT_TOKENS": [0, "reload"],
    "reload.PRUNE_MIN_TOKENS": [0, "reload"],
  },
  taches: {
    "AGENTS_ENABLED": [true, "unset"],
    "boot reads": [["app.db_path", "mcp.servers_dir"], "env decides"],
    "TASK_MAX_ITERS_WEB": [60, "D-4"],
  },
  mcp_local: {
    "boot reads": [["app.db_path", "mcp.local_client_tokens", "mcp.servers_dir"], "env decides"],
    "LOCAL_MCP_TOKEN": ["jeton-fichier\u000bsuite", "token line"],
    "LOCAL_MCP_SERVERS_RAW": [{ "local-tools": { transport: " HTTP ", host: null, port: 9000, mount: null }, autre: {} }, "local-tools"],
    "functions.builtin_local_mcp": [{ valeur: { builtin: true, transport: "streamable-http", host: "127.0.0.1", port: 9000, mount: "/mcp" } }, "unset", "local-tools"],
  },
  jetons_config: {
    "boot reads": [["app.db_path", "mcp.servers_dir"], "env decides"],
    "LOCAL_MCP_SERVERS_RAW": [{ "local-tools": { transport: "SSE", host: null, port: null, mount: "/racine" } }, "local-tools"],
  },
  secret_fichier_elargi: {
    "boot reads": [["app.db_path", "mcp.servers_dir"], "env decides"],
  },
  secret_fichier_trop_court: {
    "boot reads": [["app.db_path", "mcp.servers_dir"], "env decides"],
  },
  secret_faible_env: {
    "boot reads": [["app.db_path", "mcp.servers_dir"], "env decides"],
  },
  prompts: {
    "boot reads": [["app.db_path", "app.system_prompts.ax_memory_header", "app.system_prompts.compressor", "mcp.servers_dir"], "env decides"],
  },
  chemins_et_liens: {
    "boot reads": [["app.db_path", "app.memory_dir", "app.sandbox_dir", "app.system_prompts.default", "mcp.servers_dir", "skills.dir", "skills.user_dir", "skins.dir"], "env decides"],
  },
  json_nan_infini: {
    "boot reads": [["app.db_path", "mcp.servers_dir"], "env decides"],
    "COMPACTION_PARTIAL_TARGET_RATIO": [0.6, "D-4"],
    "LLAMA_LOADING_WAIT_S": [90, "D-4"],
    "LLAMA_PORT": ["8080", "D-4"],
    "LLAMA_RETRY_BACKOFF_CAP_S": [15, "D-4"],
    "LLAMA_RETRY_BACKOFF_SEC": [0.6, "D-4"],
    "LLAMA_URL": ["http://127.0.0.1:8080/v1/chat/completions", "D-4"],
    "functions.session_cookie_attrs": [{ valeur: { cookie_name: "mcpwebui_session", same_site: "lax", https_only: false, max_age: 86400 } }, "D-4"],
    "functions.sandbox_import_max_pct": [{ valeur: 60 }, "D-4"],
  },
  "json exposant": {
    "LLAMA_MODEL": ["local-model", "D-5"],
  },
  "mcp port texte": {
    "error": [null, "D-4"],
    LOCAL_MCP_URL: ["http://127.0.0.1:8765/mcp", "D-4"],
  },
  "mcp port liste": {
    "error": [null, "D-4"],
    LOCAL_MCP_URL: ["http://127.0.0.1:8765/mcp", "D-4"],
  },
  "mcp montage nombre": {
    "LOCAL_MCP_URL": ["http://127.0.0.1:1/mcp", "D-5"],
  },
  "détache on": {
    "DETACH_RUN_ON_DISCONNECT": [true, "D-2d"],
  },
  "debug ' '": {
    "LLM_DEBUG_ENABLED": [true, "unset"],
  },
};

/** `expected` from the Python recording, or the value the deviation table gives for this scenario and key. */
function withDeviation(name: string, key: string, expected: unknown): unknown {
  const deviation = SCHEMA_DEVIATIONS[name]?.[key];
  return deviation === undefined ? expected : deviation[0];
}

function appel(fonction: () => unknown, j: [string, string][]): Appel {
  try {
    return { valeur: normaliser(fonction(), j) };
  } catch (e) {
    return { erreur: e instanceof ErreurPython ? e.type : String(e) };
  }
}

/** Défaut de `MCP_SERVERS_DIR` (`<dépôt>/../mcp_custom_servers`), créé par tout scénario qui n'en donne pas. */
const MCP_PAR_DEFAUT = path.join(path.dirname(RACINE), "mcp_custom_servers");

interface Prepare {
  tmp: string;
  env: Record<string, string>;
  mcpAvant: boolean;
}

/** Temporaire du scénario supprimé, et le dossier MCP par défaut s'il est apparu pendant le scénario (vide). */
function nettoyer({ tmp, mcpAvant }: Prepare): void {
  rmSync(tmp, { recursive: true, force: true });
  if (!mcpAvant && existsSync(MCP_PAR_DEFAUT) && readdirSync(MCP_PAR_DEFAUT).length === 0)
    rmdirSync(MCP_PAR_DEFAUT);
}

function preparer(scenario: Scenario): Prepare {
  const tmp = realpathSync(mkdtempSync(path.join(tmpdir(), "vecteurs-config-")));
  const sub = (v: string): string => v.replaceAll("<TMP>", tmp);
  for (const dossier of scenario.dossiers ?? []) mkdirSync(sub(dossier), { recursive: true });
  for (const lien of scenario.liens ?? []) symlinkSync(sub(lien.cible), sub(lien.chemin));
  for (const fichier of scenario.fichiers ?? []) {
    const chemin = sub(fichier.chemin);
    mkdirSync(path.dirname(chemin), { recursive: true });
    writeFileSync(
      chemin,
      fichier.hex !== undefined ? Buffer.from(fichier.hex, "hex") : sub(fichier.texte ?? ""),
    );
    if (fichier.mode !== undefined) chmodSync(chemin, fichier.mode);
  }
  const cheminConfig = path.join(tmp, "config.json");
  if (scenario.config_hex !== undefined) writeFileSync(cheminConfig, Buffer.from(scenario.config_hex, "hex"));
  else if (scenario.config != null) writeFileSync(cheminConfig, sub(scenario.config));
  const env: Record<string, string> = { APP_CONFIG_PATH: cheminConfig };
  for (const [nom, valeur] of Object.entries(scenario.env ?? {})) env[nom] = sub(valeur);
  return { tmp, env, mcpAvant: existsSync(MCP_PAR_DEFAUT) };
}

interface Capture {
  resultat?: ReturnType<typeof calculerReglages>;
  erreur?: unknown;
  sortie: string;
  erreurs: string;
}

/** Calcule les réglages comme un import neuf, en recueillant stdout et stderr. */
function calculer(env: Record<string, string>): Capture {
  const capture: Capture = { sortie: "", erreurs: "" };
  const so = vi.spyOn(process.stdout, "write").mockImplementation(((morceau: string) => {
    capture.sortie += morceau;
    return true;
  }) as typeof process.stdout.write);
  const se = vi.spyOn(process.stderr, "write").mockImplementation(((morceau: string) => {
    capture.erreurs += morceau;
    return true;
  }) as typeof process.stderr.write);
  try {
    const cheminConfig = resolveConfigJsonPath(env, RACINE);
    capture.resultat = calculerReglages(env, readJsonFile(cheminConfig), RACINE, cheminConfig);
  } catch (e) {
    capture.erreur = e;
  } finally {
    so.mockRestore();
    se.mockRestore();
  }
  return capture;
}

function avertissements(capture: Capture): string[] {
  const marques: [string, string, string][] = [
    ["ancien_emplacement", "ANCIEN emplacement", capture.sortie],
    ["secret_faible", "SESSION_SECRET FAIBLE", capture.erreurs],
    ["secret_ephemere", "SESSION_SECRET est ÉPH", capture.erreurs],
    ["mode_secret", "remis en 0600", capture.erreurs],
    ["base_inconnue", "inconnu — SQLite utilis", capture.erreurs],
    ["base_retiree", "MariaDB/MySQL n'est plus pris en charge", capture.erreurs],
  ];
  return marques.filter(([, motif, texte]) => texte.includes(motif)).map(([nom]) => nom);
}

function verifierErreur(capture: Capture, attendue: string, libelle: string): void {
  expect(capture.erreur, `${libelle} : Python lève ${attendue}`).toBeInstanceOf(ErreurPython);
  expect((capture.erreur as ErreurPython).type, libelle).toBe(attendue);
}

/** Exécute `f` avec l'env lu à l'appel (`APP_MAX_RECENT_CHATS`, `APP_DB_PASSWORD`) du scénario. */
function avecEnvDAppel<T>(env: Record<string, string>, f: () => T): T {
  const avant = ENV_LU_A_L_APPEL.map((nom) => [nom, process.env[nom]] as const);
  for (const nom of ENV_LU_A_L_APPEL) {
    if (env[nom] === undefined) delete process.env[nom];
    else process.env[nom] = env[nom];
  }
  try {
    return f();
  } finally {
    for (const [nom, valeur] of avant) {
      if (valeur === undefined) delete process.env[nom];
      else process.env[nom] = valeur;
    }
  }
}

function verifierFonctions(attendu: Fonctions, j: [string, string][], libelle: string): void {
  const expectedFor = (call: string, value: unknown): unknown =>
    withDeviation(libelle, `functions.${call}`, value);
  for (const [nom, resultat] of Object.entries(attendu.feature_enabled)) {
    expect(
      appel(() => featureEnabled(nom), j),
      `${libelle} feature_enabled(${nom})`,
    ).toEqual(expectedFor(`feature_enabled(${nom})`, resultat));
  }
  expect(appel(() => featureEnabled("absente", false), j)).toEqual(attendu.feature_enabled_defaut_faux);
  expect(appel(httpsEnabled, j), `${libelle} https_enabled`).toEqual(
    expectedFor("https_enabled", attendu.https_enabled),
  );
  expect(appel(httpsPorts, j), `${libelle} https_ports`).toEqual(
    expectedFor("https_ports", attendu.https_ports),
  );
  expect(appel(sessionCookieAttrs, j), `${libelle} session_cookie_attrs`).toEqual(
    expectedFor("session_cookie_attrs", attendu.session_cookie_attrs),
  );
  expect(appel(maxRecentChats, j), `${libelle} max_recent_chats`).toEqual(attendu.max_recent_chats);
  expect(appel(sandboxImportMaxPct, j), `${libelle} sandbox_import_max_pct`).toEqual(
    expectedFor("sandbox_import_max_pct", attendu.sandbox_import_max_pct),
  );
  expect(appel(dbPassword, j), `${libelle} db_password`).toEqual(attendu.db_password);
  // Retired: the `live_config_value` rows: no reader takes a raw value by dotted path, each reads its key through the typed view.
  const integre = attendu.builtin_local_mcp;
  expect(appel(builtinLocalMcp, j), `${libelle} builtin_local_mcp`).toEqual(
    expectedFor(
      "builtin_local_mcp",
      "valeur" in integre ? { valeur: sansExposeOpencode(integre.valeur) } : integre,
    ),
  );
  expect(appel(builtinLocalMcpUrl, j), `${libelle} builtin_local_mcp_url`).toEqual(
    expectedFor("builtin_local_mcp_url", attendu.builtin_local_mcp_url),
  );
  for (const [nom, resultat] of attendu.get_desktop_target) {
    expect(
      appel(() => getDesktopTarget(nom, false), j),
      `${libelle} get_desktop_target(${nom})`,
    ).toEqual(
      expectedFor(
        `get_desktop_target(${nom})`,
        "valeur" in resultat ? { valeur: avecJetonAgent(resultat.valeur) } : resultat,
      ),
    );
  }
}

function rejouerScenario(scenario: Scenario, tmp: string, env: Record<string, string>): void {
  const j = jetons(tmp);
  const capture = calculer(env);
  const { attendu } = scenario;
  if (attendu.erreur !== undefined) return verifierErreur(capture, attendu.erreur, scenario.nom);
  expect(capture.erreur, `${scenario.nom} : ${String(capture.erreur)}`).toBeUndefined();
  const { reglages, lectures } = capture.resultat as ReturnType<typeof calculerReglages>;
  const obtenus = normaliserReglages(reglages, j);
  expect(
    Object.keys(obtenus).sort(),
    "mêmes noms de réglages que le module Python, moins les retirés",
  ).toEqual(CLES);
  const attendus = avecEcartsRetraits(
    avecEcartDonnees({ ...vecteurs.reference.reglages, ...attendu.reglages }, obtenus),
  );
  const deviation = withDeviation(scenario.nom, "boot reads", []);
  const notRead = new Set(Array.isArray(deviation) ? deviation.map(String) : []);
  const expectedReads = attendus["BOOT_READ_PATHS"];
  if (Array.isArray(expectedReads))
    attendus["BOOT_READ_PATHS"] = expectedReads.filter((l) => !notRead.has(String(l)));
  for (const cle of CLES)
    expect(obtenus[cle], `${scenario.nom} › ${cle}`).toEqual(withDeviation(scenario.nom, cle, attendus[cle]));
  const enMoins = new Set([...(attendu.lectures?.en_moins ?? []), ...notRead]);
  const lecturesAttendues = [
    ...vecteurs.reference.lectures.filter((l) => !enMoins.has(l) && !LECTURES_RETIREES.includes(l)),
    ...(attendu.lectures?.en_plus ?? []),
  ].sort(comparePointsDeCode);
  expect([...lectures].sort(comparePointsDeCode), `${scenario.nom} › BOOT_READ_PATHS`).toEqual(
    lecturesAttendues,
  );
  expect(avertissements(capture), `${scenario.nom} › avertissements`).toEqual(
    withDeviation(scenario.nom, "warnings", attendu.avertissements),
  );
  for (const [chemin, mode] of Object.entries(attendu.modes ?? {})) {
    const reel = chemin.replaceAll("<TMP>", tmp);
    expect(`0o${(statSync(reel).mode & 0o777).toString(8)}`, `${scenario.nom} › mode de ${chemin}`).toBe(
      mode,
    );
  }
  if (attendu.fonctions === undefined) return;
  const restaurer = surchargerConfig(reglages);
  reinitialiserCaches();
  try {
    avecEnvDAppel(env, () => verifierFonctions(attendu.fonctions as Fonctions, j, scenario.nom));
    if (attendu.rechargement !== undefined && scenario.config_rechargee != null) {
      writeFileSync(reglages.CONFIG_JSON_PATH, scenario.config_rechargee.replaceAll("<TMP>", tmp));
      const retours = {
        desktop: [
          reloadDesktopConfigFromDisk(),
          reloadDesktopConfigFromDisk(),
          reloadDesktopConfigFromDisk(true),
        ],
        compression: [
          reloadCompressionConfigFromDisk(),
          reloadCompressionConfigFromDisk(),
          reloadCompressionConfigFromDisk(true),
        ],
        memoire: [
          reloadMemoryConfigFromDisk(),
          reloadMemoryConfigFromDisk(),
          reloadMemoryConfigFromDisk(true),
        ],
      };
      expect(retours, `${scenario.nom} › retours des rechargements`).toEqual(attendu.rechargement.retours);
      const apres = normaliser(config, j) as Record<string, unknown>;
      for (const [cle, valeur] of Object.entries(attendu.rechargement.reglages)) {
        expect(apres[cle], `${scenario.nom} › rechargé › ${cle}`).toEqual(
          withDeviation(
            scenario.nom,
            `reload.${cle}`,
            cle === "DESKTOP_TARGETS" ? avecJetonAgent(valeur) : valeur,
          ),
        );
      }
    }
  } finally {
    restaurer();
    reinitialiserCaches();
  }
}

describe("scénarios Python de shared_infra.config", () => {
  it(`couvre ${vecteurs.scenarios.length} scénarios et ${vecteurs.cles.length} réglages`, () => {
    expect(vecteurs.scenarios.length).toBeGreaterThanOrEqual(12);
    expect(vecteurs.cles.length).toBe(163);
    expect(vecteurs.scenarios[0]?.nom).toBe(vecteurs.reference.scenario);
  });

  for (const scenario of vecteurs.scenarios) {
    it(scenario.nom, () => {
      const p = preparer(scenario);
      try {
        rejouerScenario(scenario, p.tmp, p.env);
      } finally {
        nettoyer(p);
      }
    });
  }

  it("un prompt du dépôt est lu tel quel (fins de ligne universelles)", () => {
    const p = preparer(vecteurs.scenarios[0] as Scenario);
    try {
      const { resultat } = calculer(p.env);
      const fichier = path.join(RACINE, "apps/core/systems", "CHATBOT_SYSTEM.md");
      const texte = readFileSync(fichier, "utf-8").replace(/\r\n?/g, "\n");
      expect(resultat?.reglages.SYSTEM_PROMPT_DEFAULT).toBe(texte);
      expect(texte.length).toBeGreaterThan(0);
    } finally {
      nettoyer(p);
    }
  });
});

describe("differences with the Python recording", () => {
  it("each names a recorded case and documented rules", () => {
    const names = new Set([...vecteurs.scenarios, ...vecteurs.variantes].map((s) => s.nom));
    for (const [name, keys] of Object.entries(SCHEMA_DEVIATIONS)) {
      expect(names.has(name), name).toBe(true);
      for (const [key, [, ...rules]] of Object.entries(keys))
        for (const rule of rules) expect(RULES[rule], `${name} › ${key}`).toMatch(/\w/u);
    }
    for (const [helper, cases] of Object.entries(PURE_CASES_NOW))
      for (const [index, [, ...rules]] of Object.entries(cases)) {
        expect(vecteurs.fonctions_pures[helper]?.[Number(index)], `${helper} #${index}`).toBeDefined();
        for (const rule of rules) expect(RULES[rule], `${helper} #${index}`).toMatch(/\w/u);
      }
  });
});

describe("variantes Python (clés ciblées)", () => {
  // Écart voulu : les variantes « runs … » testent `llm.max_runs_per_user`, retiré.
  for (const variante of vecteurs.variantes.filter((v) => !v.nom.startsWith("runs "))) {
    it(variante.nom, () => {
      const p = preparer(variante);
      const { tmp } = p;
      try {
        const capture = calculer(p.env);
        if (
          variante.attendu.erreur !== undefined &&
          withDeviation(variante.nom, "error", variante.attendu.erreur) !== null
        )
          return verifierErreur(capture, variante.attendu.erreur, variante.nom);
        expect(capture.erreur, `${variante.nom} : ${String(capture.erreur)}`).toBeUndefined();
        const obtenus = normaliserReglages(
          (capture.resultat as ReturnType<typeof calculerReglages>).reglages,
          jetons(tmp),
        );
        const attendus = avecEcartsRetraits(avecEcartDonnees(variante.attendu.reglages ?? {}, obtenus));
        for (const [cle, deviation] of Object.entries(SCHEMA_DEVIATIONS[variante.nom] ?? {}))
          if (cle !== "error") attendus[cle] = deviation[0];
        for (const [cle, valeur] of Object.entries(attendus)) {
          expect(obtenus[cle], `${variante.nom} › ${cle}`).toEqual(valeur);
        }
      } finally {
        nettoyer(p);
      }
    });
  }
});

/** Value of config.json `section.key` once read by the schema (the functions below take parsed values). */
function viaSchema(brut: Record<string, unknown>): ConfigFile {
  return parseConfigFile(brut).file;
}

const envTextOf = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

// The as_int, as_float, as_str, as_bool and deep_get blocks left with their helpers: config.json values are read by the schema (config-file-schema.test.ts); chemin_pur (PurePosixPath) left with the path helpers (wave F1).
const PURES: Readonly<Record<string, (...args: unknown[]) => unknown>> = {
  coerce_desktop_targets: (v) =>
    normalizeDesktopTargets(viaSchema({ desktop: { targets: v } }).desktop.targets),
  parse_client_tokens: (e, c) =>
    parseClientTokens(envTextOf(e), viaSchema({ mcp: { local_client_tokens: c } }).mcp.local_client_tokens),
  parse_client_token_families: (e, c) =>
    parseClientTokenFamilies(
      envTextOf(e),
      viaSchema({ mcp: { local_client_tokens: c } }).mcp.local_client_tokens,
    ),
  safe_sandbox_name: (nom) => safeSandboxName(nom as string | null),
  mcp_integre: (hote, port, brut) => {
    const surcharge = viaSchema({ mcp: { local_servers: brut } }).mcp.local_servers?.["local-tools"];
    const d = builtinLocalMcpDepuis(hote as string, port as number, surcharge);
    return [d, appel(() => builtinLocalMcpUrlDepuis(d), [])];
  },
  retired_backend_message: (moteur) => retiredBackendMessage(moteur as string),
};

/** The recorded message of case `index` of retired_backend_message, its engine quoted as JSON text. */
function quotedAsJson(index: number, engine: string): { valeur: unknown } {
  const recorded = vecteurs.fonctions_pures["retired_backend_message"]?.[index]?.valeur;
  return {
    valeur: typeof recorded === "string" ? recorded.replace(`'${engine}'`, JSON.stringify(engine)) : recorded,
  };
}

/** Pure cases that read differently since config.json goes through its schema, by index: the value now and its rules. */
// prettier-ignore
const PURE_CASES_NOW: Readonly<Record<string, Readonly<Record<number, readonly [unknown, Rule, ...Rule[]]>>>> = {
  coerce_desktop_targets: {
    0: [{ valeur: [{ name: "a", os: "linux", agent_url: "http://a", agent_token: "", default: false, access: "list", allowed_users: ["Z", "x", "é"] }, { name: "b", os: "linux", agent_url: "http://b", agent_token: "", default: true, access: "list", allowed_users: [] }, { name: "c", os: "macos", agent_url: "http://c", agent_token: "", default: true, access: "all", allowed_users: [] }] }, "D-5", "fail closed"],
    6: [{ valeur: [{ name: "n", os: "linux", agent_url: "http://u", agent_token: "", default: false, access: "all", allowed_users: ["10"] }] }, "D-5"],
  },
  parse_client_tokens: {
    10: [{ valeur: {} }, "prototype key"],
  },
  retired_backend_message: {
    0: [quotedAsJson(0, "mysql"), "quoting"],
    1: [quotedAsJson(1, "mariadb"), "quoting"],
    3: [quotedAsJson(3, "é"), "quoting"],
    4: [quotedAsJson(4, ""), "quoting"],
  },
  mcp_integre: {
    3: [{ valeur: [{ builtin: true, transport: "streamable-http", host: "h", port: 2, mount: "/mcp" }, { valeur: "http://h:2/mcp" }] }, "D-4"],
    4: [{ valeur: [{ builtin: true, transport: "streamable-http", host: "h", port: 3, mount: "/mcp" }, { valeur: "http://h:3/mcp" }] }, "unset"],
    7: [{ valeur: [{ builtin: true, transport: "streamable-http", host: "h", port: 6, mount: "/mcp" }, { valeur: "http://h:6/mcp" }] }, "D-5", "D-4"],
  },
};

describe("fonctions pures de config.py", () => {
  for (const [nom, fonction] of Object.entries(PURES)) {
    it(`${nom} : ${vecteurs.fonctions_pures[nom]?.length ?? 0} cas`, () => {
      const cas = vecteurs.fonctions_pures[nom] ?? [];
      expect(cas.length).toBeGreaterThan(3);
      for (const [index, { entree, ...resultat }] of cas.entries()) {
        const now = PURE_CASES_NOW[nom]?.[index];
        const voulu =
          nom === "coerce_desktop_targets" && "valeur" in resultat
            ? { valeur: avecJetonAgent(resultat.valeur) }
            : nom === "mcp_integre" && "valeur" in resultat
              ? { valeur: sansExposeOpencode(resultat.valeur) }
              : resultat;
        expect(
          appel(() => fonction(...(decoder(entree) as unknown[])), []),
          `${nom}(${JSON.stringify(entree)})`,
        ).toEqual(now === undefined ? voulu : now[0]);
      }
    });
  }

  it("safe_sandbox_name : au moins 30 noms piégeux", () => {
    expect(vecteurs.fonctions_pures["safe_sandbox_name"]?.length).toBeGreaterThanOrEqual(30);
  });

  it("les tables de jetons n'héritent de rien : constructor ou __proto__ ne sont pas des jetons", () => {
    const jetons = parseClientTokens("tok:alice:git", {});
    const familles = parseClientTokenFamilies("tok:alice:git", {});
    for (const cle of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
      expect(jetons[cle], cle).toBeUndefined();
      expect(familles[cle], cle).toBeUndefined();
    }
    expect(jetons["tok"]).toBe("alice");
    expect(parseClientTokens(undefined, Object.create({ inherited: "x" }))).toEqual({});
    expect(Object.keys(parseClientTokens("__proto__:mallory", {}))).toEqual(["__proto__"]);
  });
});
