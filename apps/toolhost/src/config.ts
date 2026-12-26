// SPDX-License-Identifier: MIT
/** apps/toolhost/src/config.ts — configuration of the tool host (`toolhost.json`, env, app config): port of toolhost/config.py, schema checked by Ajv. */
import { readFileSync, statSync } from "node:fs";
import path from "node:path";

import { expandHome, isErrno, trimEndChars, trimWhiteSpace, underRoot, warnThrottled } from "@elpis/common";
import { config, envInt, envText, resolveRel } from "@elpis/config";
import {
  compilerSchema,
  erreursSchema,
  FAMILY_NAMES,
  load as chargerManifeste,
  parseFamilies,
  SANDBOX_FAMILIES,
} from "@elpis/mcp";
import { redactedCause, warnUnlessAbsent } from "./redacted-cause";
import { NO_FILE, parseToolhostFile } from "./toolhost-config-schema";
import type { ToolhostFile } from "./toolhost-config-schema";

const FILE_NAME = "toolhost.json";
const SCHEMA_PATH = path.join("docs", "schemas", "toolhost.schema.json");
const NETWORK_TRANSPORTS = ["http", "sse"] as const;

export interface ToolhostConfig {
  host: string;
  port: number;
  transport: string;
  transports: string[];
  token: string;
  token_file: string;
  families: string[];
  /** Families served by the host itself: those of `families` ported to TypeScript; the others are ignored. */
  familles_natives: string[];
  sandbox_dir: string;
  db_path: string;
  app_url: string;
  pw_dir: string;
  desktop_dir: string;
  identity_max_skew_s: number;
  source: "file" | "defaults";
  path: string | null;
  warnings: string[];
}

/** `ToolhostConfig` defaults. */
export function defaultConfig(): ToolhostConfig {
  return {
    host: "127.0.0.1",
    port: 8765,
    transport: "streamable-http",
    transports: ["http", "sse"],
    token: "",
    token_file: "",
    families: [...FAMILY_NAMES],
    familles_natives: [],
    sandbox_dir: "",
    db_path: "",
    app_url: "",
    pw_dir: "",
    desktop_dir: "",
    identity_max_skew_s: 60,
    source: "defaults",
    path: null,
    warnings: [],
  };
}

export function isNetwork(tc: ToolhostConfig): boolean {
  return ["streamable-http", "http", "sse"].includes(tc.transport);
}

/** `public_dict`: never the token, only its presence. */
export function publicDict(tc: ToolhostConfig): Record<string, unknown> {
  return {
    host: tc.host,
    port: tc.port,
    transport: tc.transport,
    transports: [...tc.transports],
    has_token: Boolean(tc.token),
    families: [...tc.families],
    ...(tc.familles_natives.length > 0 ? { familles_natives: [...tc.familles_natives] } : {}),
    sandbox_dir: tc.sandbox_dir,
    db_path: tc.db_path,
    app_url: tc.app_url,
    source: tc.source,
    path: tc.path ?? "",
    warnings: [...tc.warnings],
  };
}

/** `config_path()`: `TOOLHOST_CONFIG` (relative to the repository root), else `<root>/toolhost.json`. */
export function configPath(env: NodeJS.ProcessEnv = process.env): string {
  return underRoot(config.PROJECT_ROOT, (env["TOOLHOST_CONFIG"] ?? "").trim() || FILE_NAME);
}

/** A path setting (`~` expanded) read as the app's settings are: empty stays empty, absolute is kept as written, relative is resolved under the data folder. */
function resolveSetting(value: string): string {
  return resolveRel(expandHome(trimWhiteSpace(value)), config.DATA_DIR);
}

/** `_read_token_file`: first line stripped, `""` when absent; a file that is there but unreadable refuses the startup. */
export function readTokenFile(p: string): string {
  try {
    return (readFileSync(p, "utf-8").split(/\r\n|\r|\n/u, 1)[0] ?? "").trim();
  } catch (e) {
    if (isErrno(e, "ENOENT")) return "";
    throw new Error(
      `the service token file is present but unreadable (${e instanceof Error ? e.name : "error"}${isErrno(e, "EACCES") ? ", permission denied" : ""}): refusing to start; fix its permissions or content`,
      { cause: e },
    );
  }
}

/** First of the candidates that holds text once trimmed, trimmed; the environment, the file and the shared settings give them in that order. */
function firstText(...candidates: (string | undefined)[]): string | undefined {
  return candidates.map((c) => (c === undefined ? "" : trimWhiteSpace(c))).find((c) => c !== "");
}

/** Port: `LOCAL_MCP_PORT`, then `bind.port`, then the shared setting (a 0 in the file or the settings is no value); 8765 otherwise. */
function port(env: NodeJS.ProcessEnv, file: ToolhostFile): number {
  return (
    envInt(env, "LOCAL_MCP_PORT") ?? (file.port || undefined) ?? (config.LOCAL_MCP_PORT || undefined) ?? 8765
  );
}

/** Network transports: env, then `bind.transports`, then `serve.transports` of the manifest, else http + sse. */
function networkTransports(env: NodeJS.ProcessEnv, file: ToolhostFile): readonly string[] | null {
  const raw = env["TOOLHOST_TRANSPORTS"];
  if (raw !== undefined) return raw.replaceAll(";", ",").split(",");
  if (file.transports !== undefined) return file.transports;
  try {
    return chargerManifeste().host().serve?.transports ?? null;
  } catch (e) {
    warnThrottled("config: reading the manifest transports", redactedCause(e));
    return null;
  }
}

function normalizeTransports(list: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of list) {
    let t = trimWhiteSpace(raw).toLowerCase();
    if (t === "streamable-http" || t === "streamable_http") t = "http";
    if ((NETWORK_TRANSPORTS as readonly string[]).includes(t) && !out.includes(t)) out.push(t);
  }
  return out;
}

/** Served families: env, else toolhost.json, else the `role: toolhost` entries of the manifest (those of the account live in the core), without any those of the sandbox; a manifest that is there but unreadable refuses the startup. */
function servedFamilies(env: NodeJS.ProcessEnv, file: ToolhostFile, warnings: string[]): string[] {
  const warn = (m: string): void => {
    warnings.push(m);
  };
  const envFamilies = env["LOCAL_MCP_TOOL_FAMILIES"];
  if (envFamilies !== undefined) return parseFamilies(envFamilies, warn);
  const declared = file.families;
  if (declared !== undefined) {
    if (declared.kind === "unreadable") return [];
    if (declared.kind === "text") return parseFamilies(declared.text, warn);
    if (declared.skippedItems > 0)
      warnings.push(`${FILE_NAME}: families: ${declared.skippedItems} item(s) that are not text ignored`);
    const wanted = new Set(declared.names.map((x) => trimWhiteSpace(x).toLowerCase()));
    for (const u of [...wanted].filter((x) => !FAMILY_NAMES.includes(x)).sort())
      warnings.push(`unknown family ignored: ${JSON.stringify(u)}`);
    return FAMILY_NAMES.filter((f) => wanted.has(f));
  }
  let served: string[];
  try {
    const m = chargerManifeste();
    if (m.source === "synthesized" && m.path !== null && m.errors.length > 0)
      throw new Error(`the MCP manifest is present but unreadable (${m.errors[0]})`);
    served = m.toolhostFamilies();
  } catch (e) {
    throw new Error(
      `${e instanceof Error ? e.message : "the MCP manifest could not be read"}: refusing to start rather than serve every tool family; fix or remove the manifest`,
      { cause: e },
    );
  }
  if (served.length > 0) return served;
  if (chargerManifeste().declaresToolhost()) {
    warnings.push("toolhost entries are declared in the manifest but none can be read: no family is served");
    return [];
  }
  return FAMILY_NAMES.filter((f) => (SANDBOX_FAMILIES as readonly string[]).includes(f));
}

/** Families ported to TS that the host can serve (registry `mcp/registry.ts`, schema enumeration). */
export const PORTED_NATIVE_FAMILIES: readonly string[] = [
  "browser",
  "desktop",
  "fs",
  "git",
  "office",
  "shell",
  "skill_run",
];

/** Ported and served families (`families`), canonical order. */
export function portedNatives(served: readonly string[]): string[] {
  return FAMILY_NAMES.filter((f) => served.includes(f) && PORTED_NATIVE_FAMILIES.includes(f));
}

/** Every ported family of `families` is native; `familles_natives` of toolhost.json (elpis-tools no longer exists) is reported and ignored. */
function nativeFamilies(file: ToolhostFile, served: readonly string[], warnings: string[]): string[] {
  if (file.nativeFamiliesDeclared)
    warnings.push(
      "familles_natives ignored: every family of families that is written in TypeScript is served by " +
        "the host (remove a family from families to stop serving it)",
    );
  return portedNatives(served);
}

/** Clock skew the identity envelope tolerates: 60 s when unset or 0, the value from 1 up (1 s when the key does not read), 60 s with a warning below 1. */
function clockSkew(file: ToolhostFile, warnings: string[]): number {
  const x = file.identityMaxSkewS;
  if (x === 0) return 60;
  if (x >= 1) return x;
  warnings.push(`identity_max_skew_s=${String(x)} refused (finite, at least 1): 60 s`);
  return 60;
}

/** Errors against the schema `docs/schemas/toolhost.schema.json` (Ajv), reported as plain warnings. */
export function schemaErrors(raw: unknown): string[] {
  let schema: unknown;
  try {
    schema = JSON.parse(readFileSync(path.join(config.PROJECT_ROOT, SCHEMA_PATH), "utf-8"));
  } catch (e) {
    warnUnlessAbsent("config: reading the toolhost schema", e);
    return [`schema: ${SCHEMA_PATH} unreadable under ${config.PROJECT_ROOT}: configuration not checked`];
  }
  const validate = compilerSchema(schema);
  if (validate === null) return [];
  return erreursSchema(validate, schema, raw).map(
    (e) => `schema: ${e.chemin.join(".") || "(root)"}: ${e.message}`,
  );
}

/** `mcp_upstream*`: elpis-tools no longer exists, a declared upstream (env or file) is reported and ignored. */
function warnObsoleteUpstream(env: NodeJS.ProcessEnv, file: ToolhostFile, warnings: string[]): void {
  for (const [variable, key, declared] of [
    ["TOOLHOST_MCP_UPSTREAM", "mcp_upstream", file.upstream],
    ["TOOLHOST_MCP_UPSTREAM_SSE", "mcp_upstream_sse", file.upstreamSse],
  ] as const)
    if (envText(env, variable) !== undefined || declared)
      warnings.push(`${key} ignored: elpis-tools no longer exists, the families are served by the host`);
}

/** Whether `p` is a regular file; a missing entry is the expected case, any other failure is traced. */
function isRegularFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch (e) {
    warnUnlessAbsent("config: reading the toolhost.json entry", e);
    return false;
  }
}

/** `load()`: `toolhost.json` (or defaults); `LOCAL_MCP_*` and `TOOLHOST_*` of the environment win. */
export function loadConfig(configFile?: string, env: NodeJS.ProcessEnv = process.env): ToolhostConfig {
  const p = configFile ?? configPath(env);
  const warnings: string[] = [];
  let source: ToolhostConfig["source"] = "defaults";
  let content: unknown = {};
  const fileName = path.basename(p);
  if (isRegularFile(p)) {
    try {
      content = JSON.parse(readFileSync(p, "utf-8"));
      source = "file";
    } catch (e) {
      warnings.push(`${fileName} unreadable: ${e instanceof Error ? e.message : "error"}`);
    }
  }
  let file = parseToolhostFile(content);
  if (file === null) {
    warnings.push(`${fileName}: JSON object expected`);
    source = "defaults";
    file = NO_FILE;
  }
  if (source === "file") warnings.push(...schemaErrors(content));
  for (const key of file.unreadable)
    if (key !== "families") warnings.push(`${fileName}: ${key}: unreadable form, the default is used`);
  if (file.unreadable.includes("families"))
    warnings.push(`${fileName}: families: unreadable form, no family is served`);
  const host = firstText(envText(env, "LOCAL_MCP_HOST"), file.host, config.LOCAL_MCP_HOST) ?? "127.0.0.1";
  let transport = (
    firstText(envText(env, "LOCAL_MCP_TRANSPORT"), file.transport) ?? "streamable-http"
  ).toLowerCase();
  if (transport === "http" || transport === "streamable_http") transport = "streamable-http";
  let transports = normalizeTransports(networkTransports(env, file) ?? ["http", "sse"]);
  if (transport === "stdio") transports = [];
  else if (transports.length === 0) {
    transports = ["http"];
    warnings.push("no network transport recognized: falling back to http");
  }
  const tokenFile = resolveSetting(file.tokenFile ?? config.LOCAL_MCP_TOKEN_FILE);
  const tokenEnv = (env["LOCAL_MCP_TOKEN"] ?? "").trim();
  let token = tokenFile ? tokenEnv || readTokenFile(tokenFile) : tokenEnv;
  if (!token) token = (config.LOCAL_MCP_TOKEN || "").trim();
  if (token && ![...token].every((c) => c.charCodeAt(0) < 0x80))
    warnings.push("service token not ASCII: no request can present it, API closed");
  const fams = servedFamilies(env, file, warnings);
  const sandboxDir = resolveSetting(file.sandboxDir ?? (env["APP_SANDBOX_DIR"] || config.SANDBOX_DIR));
  const dbPath = resolveSetting(file.dbPath ?? (source === "file" ? "user_db/toolhost.db" : ""));
  const text = (variable: string, value: string | undefined): string =>
    trimWhiteSpace(envText(env, variable) ?? value ?? "");
  warnObsoleteUpstream(env, file, warnings);
  return {
    host,
    port: port(env, file),
    transport,
    transports,
    token,
    token_file: tokenFile,
    families: fams,
    familles_natives: nativeFamilies(file, fams, warnings),
    sandbox_dir: sandboxDir,
    db_path: dbPath,
    app_url: trimEndChars(text("TOOLHOST_APP_URL", file.appUrl), "/"),
    pw_dir: text("PW_SCREENS_DIR", file.pwDir),
    desktop_dir: text("DESKTOP_SCREENS_DIR", file.desktopDir),
    identity_max_skew_s: clockSkew(file, warnings),
    source,
    path: source === "file" ? p : null,
    warnings,
  };
}

/** `bind_allowed`: without a token, the loopback is the only acceptable boundary. */
export function isBindAllowed(host: string, hasToken: boolean): boolean {
  return hasToken || ["127.0.0.1", "localhost", "::1"].includes((host ?? "").trim().toLowerCase());
}

/** `apply_environment`: the host configuration, spread to the environment the shared modules read (before they are used). */
export function applyEnvironment(tc: ToolhostConfig, env: NodeJS.ProcessEnv = process.env): void {
  if (tc.sandbox_dir) env["APP_SANDBOX_DIR"] = tc.sandbox_dir;
  if (tc.db_path) {
    env["APP_DB_PATH"] = tc.db_path;
    env["APP_DB_BACKEND"] = "sqlite";
  }
  if (tc.pw_dir) env["PW_SCREENS_DIR"] = tc.pw_dir;
  if (tc.desktop_dir) env["DESKTOP_SCREENS_DIR"] = tc.desktop_dir;
  if (tc.token) env["LOCAL_MCP_TOKEN"] = tc.token;
  if (tc.app_url) env["TOOLHOST_APP_URL"] = tc.app_url;
  env["LOCAL_MCP_TRANSPORT"] = tc.transport;
  env["LOCAL_MCP_HOST"] = tc.host;
  env["LOCAL_MCP_PORT"] = String(tc.port);
}
