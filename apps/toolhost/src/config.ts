// SPDX-License-Identifier: MIT
/** apps/toolhost/src/config.ts — configuration de l'hôte d'outils (`toolhost.json`, env, config de l'app) : port de toolhost/config.py, schéma validé par Ajv. */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

import {
  decoderJsonPy,
  estFichierPy,
  isErrno,
  lireTextePy,
  reprPy,
  warnThrottled,
  trimEndChars,
} from "@elpis/common";
import { config, envInt, envText, pyJoin, pyPath, realpathPy, trimWhiteSpace } from "@elpis/config";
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

export const NOM_FICHIER = "toolhost.json";
export const CHEMIN_SCHEMA = path.join("docs", "schemas", "toolhost.schema.json");
const TRANSPORTS_RESEAU = ["http", "sse"] as const;

export interface ToolhostConfig {
  host: string;
  port: number;
  transport: string;
  transports: string[];
  token: string;
  token_file: string;
  families: string[];
  /** Familles servies par l'hôte lui-même : celles de `families` portées en TypeScript ; les autres sont ignorées. */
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

/** `ToolhostConfig()` du Python : défauts du dataclass. */
export function configParDefaut(): ToolhostConfig {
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

export function estReseau(tc: ToolhostConfig): boolean {
  return ["streamable-http", "http", "sse"].includes(tc.transport);
}

/** `public_dict` : jamais le jeton, seulement sa présence. */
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

function racine(): string {
  return config.PROJECT_ROOT;
}

/** `Path.expanduser()` pour `~` et `~/…` (le Python lève sur un `~utilisateur` inconnu ; ici gardé tel quel). */
function expanduser(p: string): string {
  if (p !== "~" && !p.startsWith("~/")) return p;
  return (process.env["HOME"] || homedir()) + p.slice(1);
}

/** `config_path()` : `TOOLHOST_CONFIG` (relatif à la racine du dépôt), sinon `<racine>/toolhost.json`. */
export function configPath(env: NodeJS.ProcessEnv = process.env): string {
  const brut = (env["TOOLHOST_CONFIG"] ?? "").trim();
  if (brut) {
    const p = pyPath(expanduser(brut));
    return p.startsWith("/") ? p : pyJoin(racine(), p);
  }
  return pyJoin(racine(), NOM_FICHIER);
}

/** `_rel` : vide → vide ; absolu gardé (normalisé) ; relatif résolu sous la racine (liens suivis). */
function relatif(valeur: string | undefined, defaut: string): string {
  const s = trimWhiteSpace(valeur ?? defaut);
  if (!s) return "";
  const q = pyPath(expanduser(s));
  return q.startsWith("/") ? q : realpathPy(pyJoin(racine(), q));
}

/** `_read_token_file` : première ligne nettoyée, `""` si absent ; un fichier présent mais illisible refuse le démarrage. */
export function lireFichierJeton(p: string): string {
  try {
    return (lireTextePy(p).split(/\r\n|\r|\n/u, 1)[0] ?? "").trim();
  } catch (e) {
    if (isErrno(e, "ENOENT")) return "";
    throw new Error(
      `the service token file is present but unreadable (${e instanceof Error ? e.name : "error"}${isErrno(e, "EACCES") ? ", permission denied" : ""}): refusing to start; fix its permissions or content`,
      { cause: e },
    );
  }
}

/** First of the candidates that holds text once trimmed, trimmed; the environment, the file and the shared settings give them in that order. */
function premierTexte(...candidats: (string | undefined)[]): string | undefined {
  return candidats.map((c) => (c === undefined ? "" : trimWhiteSpace(c))).find((c) => c !== "");
}

/** Port: `LOCAL_MCP_PORT`, then `bind.port`, then the shared setting (a 0 in the file or the settings is no value); 8765 otherwise. */
function port(env: NodeJS.ProcessEnv, file: ToolhostFile): number {
  return (
    envInt(env, "LOCAL_MCP_PORT") ?? (file.port || undefined) ?? (config.LOCAL_MCP_PORT || undefined) ?? 8765
  );
}

/** Transports réseau : env, puis `bind.transports`, puis `serve.transports` du manifeste, sinon http + sse. */
function transportsReseau(env: NodeJS.ProcessEnv, file: ToolhostFile): readonly string[] | null {
  const brut = env["TOOLHOST_TRANSPORTS"];
  if (brut !== undefined) return brut.replaceAll(";", ",").split(",");
  if (file.transports !== undefined) return file.transports;
  try {
    return chargerManifeste().host().serve?.transports ?? null;
  } catch (e) {
    warnThrottled("config: reading the manifest transports", redactedCause(e));
    return null;
  }
}

function normaliserTransports(liste: readonly string[]): string[] {
  const out: string[] = [];
  for (const brut of liste) {
    let t = trimWhiteSpace(brut).toLowerCase();
    if (t === "streamable-http" || t === "streamable_http") t = "http";
    if ((TRANSPORTS_RESEAU as readonly string[]).includes(t) && !out.includes(t)) out.push(t);
  }
  return out;
}

/** Familles servies : env, sinon toolhost.json, sinon les entrées `role: toolhost` du manifeste (celles du compte vivent dans le core), sans elles celles du bac ; manifeste présent mais illisible : le démarrage est refusé. */
function familles(env: NodeJS.ProcessEnv, file: ToolhostFile, warnings: string[]): string[] {
  const avertir = (m: string): void => {
    warnings.push(m);
  };
  const envFam = env["LOCAL_MCP_TOOL_FAMILIES"];
  if (envFam !== undefined) return parseFamilies(envFam, avertir);
  const declaree = file.families;
  if (declaree !== undefined) {
    if (declaree.kind === "text") return parseFamilies(declaree.text, avertir);
    if (declaree.skippedItems > 0)
      warnings.push(`${NOM_FICHIER}: families: ${declaree.skippedItems} item(s) that are not text ignored`);
    const voulues = new Set(declaree.names.map((x) => trimWhiteSpace(x).toLowerCase()));
    for (const u of [...voulues].filter((x) => !FAMILY_NAMES.includes(x)).sort())
      warnings.push(`famille inconnue ignorée : ${reprPy(u)}`);
    return FAMILY_NAMES.filter((f) => voulues.has(f));
  }
  if (file.unreadable.includes("families")) return [];
  let servies: string[];
  try {
    const m = chargerManifeste();
    if (m.source === "synthesized" && m.path !== null && m.errors.length > 0)
      throw new Error(`the MCP manifest is present but unreadable (${m.errors[0]})`);
    servies = m.toolhostFamilies();
  } catch (e) {
    throw new Error(
      `${e instanceof Error ? e.message : "the MCP manifest could not be read"}: refusing to start rather than serve every tool family; fix or remove the manifest`,
      { cause: e },
    );
  }
  if (servies.length > 0) return servies;
  if (chargerManifeste().declaresToolhost()) {
    warnings.push("toolhost entries are declared in the manifest but none can be read: no family is served");
    return [];
  }
  return FAMILY_NAMES.filter((f) => (SANDBOX_FAMILIES as readonly string[]).includes(f));
}

/** Familles portées en TS que l'hôte sait servir (registre `mcp/registre.ts`, énumération du schéma). */
export const FAMILLES_NATIVES_PORTEES: readonly string[] = [
  "browser",
  "desktop",
  "fs",
  "git",
  "office",
  "shell",
  "skill_run",
];

/** Familles portées et servies (`families`), ordre canonique. */
export function nativesPortees(servies: readonly string[]): string[] {
  return FAMILY_NAMES.filter((f) => servies.includes(f) && FAMILLES_NATIVES_PORTEES.includes(f));
}

/** Toutes les familles portées de `families` sont natives ; `familles_natives` de toolhost.json (elpis-tools n'existe plus) est signalé et ignoré. */
function famillesNatives(file: ToolhostFile, servies: readonly string[], warnings: string[]): string[] {
  if (file.nativeFamiliesDeclared)
    warnings.push(
      "familles_natives ignoré : toute famille portée en TypeScript de families est servie par l'hôte (retirez une famille de families pour ne pas la servir)",
    );
  return nativesPortees(servies);
}

/** Clock skew the identity envelope tolerates: 60 s when unset (0 included) or unreadable, the value when it is at least 1, 60 s with a warning below 1. */
function decalage(file: ToolhostFile, warnings: string[]): number {
  const x = file.identityMaxSkewS;
  if (x === undefined || x === 0) return 60;
  if (x >= 1) return x;
  warnings.push(`identity_max_skew_s=${String(x)} refusé (fini, au moins 1) : 60 s`);
  return 60;
}

/** Erreurs du schéma `docs/schemas/toolhost.schema.json` (Ajv) ; le Python ne valide pas : de simples avertissements. */
export function erreursDuSchema(raw: unknown): string[] {
  let schema: unknown;
  try {
    schema = JSON.parse(readFileSync(path.join(racine(), CHEMIN_SCHEMA), "utf-8"));
  } catch (e) {
    warnUnlessAbsent("config: reading the toolhost schema", e);
    return [`schéma : ${CHEMIN_SCHEMA} illisible sous ${racine()} : configuration non vérifiée`];
  }
  const valider = compilerSchema(schema);
  if (valider === null) return [];
  return erreursSchema(valider, schema, raw).map(
    (e) => `schéma : ${e.chemin.join(".") || "(racine)"} : ${e.message}`,
  );
}

/** `mcp_upstream*` : elpis-tools n'existe plus, un amont déclaré (env ou fichier) est signalé et ignoré. */
function signalerAmontObsolete(env: NodeJS.ProcessEnv, file: ToolhostFile, warnings: string[]): void {
  for (const [variable, cle, declare] of [
    ["TOOLHOST_MCP_UPSTREAM", "mcp_upstream", file.upstream],
    ["TOOLHOST_MCP_UPSTREAM_SSE", "mcp_upstream_sse", file.upstreamSse],
  ] as const)
    if (envText(env, variable) !== undefined || declare)
      warnings.push(`${cle} ignoré : elpis-tools n'existe plus, les familles sont servies par l'hôte`);
}

/** `json.loads` sur un texte : messages de CPython, BOM refusé comme lui. */
function lireJsonPy(texte: string): unknown {
  if (texte.startsWith("\ufeff"))
    throw new Error("Unexpected UTF-8 BOM (decode using utf-8-sig): line 1 column 1 (char 0)");
  return decoderJsonPy(texte);
}

/** `load()` : `toolhost.json` (ou défauts) ; `LOCAL_MCP_*` et `TOOLHOST_*` de l'environnement priment. */
export function chargerConfig(chemin?: string, env: NodeJS.ProcessEnv = process.env): ToolhostConfig {
  const p = chemin ?? configPath(env);
  const warnings: string[] = [];
  let source: ToolhostConfig["source"] = "defaults";
  let lu: unknown = {};
  const nom = path.basename(p);
  if (estFichierPy(p)) {
    try {
      lu = lireJsonPy(lireTextePy(p));
      source = "file";
    } catch (e) {
      warnings.push(`${nom} illisible : ${e instanceof Error ? e.message : "erreur"}`);
    }
  }
  let file = parseToolhostFile(lu);
  if (file === null) {
    warnings.push(`${nom} : objet JSON attendu`);
    source = "defaults";
    file = NO_FILE;
  }
  if (source === "file") warnings.push(...erreursDuSchema(lu));
  for (const cle of file.unreadable)
    if (cle !== "families") warnings.push(`${nom}: ${cle}: unreadable form, the default is used`);
  if (file.unreadable.includes("families"))
    warnings.push(`${nom}: families: unreadable form, no family is served`);
  const host = premierTexte(envText(env, "LOCAL_MCP_HOST"), file.host, config.LOCAL_MCP_HOST) ?? "127.0.0.1";
  let transport = (
    premierTexte(envText(env, "LOCAL_MCP_TRANSPORT"), file.transport) ?? "streamable-http"
  ).toLowerCase();
  if (transport === "http" || transport === "streamable_http") transport = "streamable-http";
  let transports = normaliserTransports(transportsReseau(env, file) ?? ["http", "sse"]);
  if (transport === "stdio") transports = [];
  else if (transports.length === 0) {
    transports = ["http"];
    warnings.push("aucun transport réseau reconnu — repli sur http");
  }
  const tokenFile = relatif(file.tokenFile, config.LOCAL_MCP_TOKEN_FILE || "");
  const tokenEnv = (env["LOCAL_MCP_TOKEN"] ?? "").trim();
  let token = tokenFile ? tokenEnv || lireFichierJeton(tokenFile) : tokenEnv;
  if (!token) token = (config.LOCAL_MCP_TOKEN || "").trim();
  if (token && ![...token].every((c) => c.charCodeAt(0) < 0x80))
    warnings.push("jeton de service non ASCII : aucune requête ne peut le présenter, API fermée");
  const fams = familles(env, file, warnings);
  const sandboxDir = relatif(file.sandboxDir, env["APP_SANDBOX_DIR"] || config.SANDBOX_DIR || "");
  let dbPath = relatif(file.dbPath, "");
  if (source === "file" && !dbPath) dbPath = realpathPy(pyJoin(racine(), "user_db/toolhost.db"));
  const texte = (variable: string, valeur: string | undefined): string =>
    trimWhiteSpace(envText(env, variable) ?? valeur ?? "");
  signalerAmontObsolete(env, file, warnings);
  return {
    host,
    port: port(env, file),
    transport,
    transports,
    token,
    token_file: tokenFile,
    families: fams,
    familles_natives: famillesNatives(file, fams, warnings),
    sandbox_dir: sandboxDir,
    db_path: dbPath,
    app_url: trimEndChars(texte("TOOLHOST_APP_URL", file.appUrl), "/"),
    pw_dir: texte("PW_SCREENS_DIR", file.pwDir),
    desktop_dir: texte("DESKTOP_SCREENS_DIR", file.desktopDir),
    identity_max_skew_s: decalage(file, warnings),
    source,
    path: source === "file" ? p : null,
    warnings,
  };
}

/** `bind_allowed` : sans jeton, la boucle locale est la seule frontière acceptable. */
export function bindAutorise(hote: string, avecJeton: boolean): boolean {
  return avecJeton || ["127.0.0.1", "localhost", "::1"].includes((hote ?? "").trim().toLowerCase());
}

/** `apply_environment` : la configuration de l'hôte propagée à l'environnement que lisent les modules partagés (avant leur usage). */
export function appliquerEnvironnement(tc: ToolhostConfig, env: NodeJS.ProcessEnv = process.env): void {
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
