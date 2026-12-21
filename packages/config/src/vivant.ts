// SPDX-License-Identifier: MIT
/** packages/config/src/vivant.ts — config.json read live (raw cache and typed view), atomic write, hot reloads and the public functions of config.py. */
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
  ecrireTout,
  estErreurSysteme,
  gelerProfond,
  isAbsence,
  isExpectedReadError,
  readJsonFile,
  STRICT_UTF8,
} from "./brut";
import type { Dict } from "./brut";
import { copyJson, parseConfigFile } from "./config-file-schema";
import type { ConfigFile } from "./config-file-schema";
import { envInt } from "./env";
import { config } from "./instance";
import {
  builtinLocalMcpDepuis,
  builtinLocalMcpUrlDepuis,
  compressionHotSettings,
  desktopHotSettings,
  engineHotSettings,
  memoryHotSettings,
} from "./reglages";
import type { BuiltinLocalMcp, CibleDesktop } from "./reglages";
import { forgetReportedFallbacks, reportConfigFallbacks } from "./report";

export interface AttributsCookie {
  cookie_name: string;
  same_site: string;
  https_only: boolean;
  max_age: number;
}

export interface PortsHttps {
  main: number;
  admin: number;
}

const PEREMPTION_MS = 1000;
const VIDE: Readonly<Dict> = Object.freeze({});

let cacheCle: string | null = null;
let cacheValeur: Readonly<Dict> = VIDE;
let cacheA = 0;
const derniersRechargements = { desktop: 0, compression: 0, memoire: 0, moteur: 0 };
let typedViewOf: unknown = null;
let typedView: ConfigFile | null = null;

/** Vue partagée et gelée de config.json : relue si mtime, taille ou inode changent, et au plus tard après 1 s. */
export function configView(): Readonly<Dict> {
  let cle: string;
  try {
    const st = statSync(config.CONFIG_JSON_PATH, { bigint: true });
    cle = `${st.mtimeNs}:${st.size}:${st.ino}`;
  } catch (e) {
    invalidateConfigCache();
    if (!isAbsence(e)) warnThrottled("[config] config.json stat", e);
    return VIDE;
  }
  const maintenant = performance.now();
  if (cle === cacheCle && maintenant - cacheA < PEREMPTION_MS) return cacheValeur;
  const valeur = gelerProfond(readJsonFile(config.CONFIG_JSON_PATH));
  cacheCle = cle;
  cacheValeur = valeur;
  cacheA = maintenant;
  return valeur;
}

export function invalidateConfigCache(): void {
  cacheCle = null;
  cacheValeur = VIDE;
  cacheA = 0;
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
export function reinitialiserCaches(): void {
  invalidateConfigCache();
  forgetReportedFallbacks();
  derniersRechargements.desktop = 0;
  derniersRechargements.compression = 0;
  derniersRechargements.memoire = 0;
  derniersRechargements.moteur = 0;
}

/** Copie modifiable de config.json, pour un lire-modifier-écrire. */
export function readConfigJson(): Dict {
  return Object.fromEntries(Object.entries(configView()).map(([key, value]) => [key, copyJson(value)]));
}

/** Session cookie attributes, the one source of the middleware and of logout; `same_site: none` forces `https_only`. */
export function sessionCookieAttrs(): AttributsCookie {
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
export function featureEnabled(nom: string, defaut = true): boolean {
  const features = configFile().features;
  return (Object.hasOwn(features, nom) ? features[nom] : undefined) ?? defaut;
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
export function httpsPorts(): PortsHttps {
  const https = configFile().security.https;
  return { main: https.main_port, admin: https.admin_port };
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

/** `APP_DB_PASSWORD`, sinon `.db_password` du dossier de la base (relu à chaque connexion), sinon `""`. `trim()` natif suffit : le fichier est `ELPIS_` + hex écrit par deploy/configure.py. */
export function dbPassword(): string {
  const explicite = process.env["APP_DB_PASSWORD"];
  if (explicite) return explicite;
  try {
    return STRICT_UTF8.decode(readFileSync(besideDatabase(".db_password"))).trim();
  } catch (e) {
    if (estErreurSysteme(e)) return "";
    throw e;
  }
}

/** Dossier interne de la racine des bacs qu'un nom de compte croiserait : celui des instantanés de tous les comptes. */
const NOMS_INTERNES = /^_snapshots$/iu;

/** Nom canonique du dossier et du conteneur sandbox : garde `[A-Za-z0-9_-]`, supprime le reste, `guest` si vide ; un compte au nom d'un dossier interne reçoit `<nom>.compte` (un nom de compte n'a jamais de point). */
export function safeSandboxName(username: string | null | undefined): string {
  if (!username) return "guest";
  const nom = String(username).replace(/[^A-Za-z0-9_-]/g, "");
  if (!nom) return "guest";
  return NOMS_INTERNES.test(nom) ? `${nom}.compte` : nom;
}

export function builtinLocalMcp(): BuiltinLocalMcp {
  return builtinLocalMcpDepuis(
    config.LOCAL_MCP_HOST,
    config.LOCAL_MCP_PORT,
    config.LOCAL_MCP_SERVERS_RAW?.["local-tools"],
  );
}

export function builtinLocalMcpUrl(): string {
  return builtinLocalMcpUrlDepuis(builtinLocalMcp());
}

const CARACTERES_TEMPORAIRES = "abcdefghijklmnopqrstuvwxyz0123456789_";

/** `tempfile.mkstemp` : `<préfixe>XXXXXXXX<suffixe>` créé en exclusif et en 0600. */
function creerTemporaire(dossier: string, prefixe: string, suffixe: string): { fd: number; chemin: string } {
  const drapeaux = constants.O_RDWR | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW;
  for (let essai = 0; essai < 10_000; essai++) {
    let nom = "";
    for (let i = 0; i < 8; i++)
      nom += CARACTERES_TEMPORAIRES.charAt(randomInt(CARACTERES_TEMPORAIRES.length));
    const chemin = `${dossier}/${prefixe}${nom}${suffixe}`;
    try {
      return { fd: openSync(chemin, drapeaux, 0o600), chemin };
    } catch (e) {
      if ((e as { code?: unknown }).code !== "EEXIST") throw e;
    }
  }
  throw new Error(`aucun nom de fichier temporaire libre dans ${dossier}`);
}

function supprimerSiPossible(chemin: string): void {
  bestEffort(
    "[config] remove temporary file",
    () => unlinkSync(chemin),
    (e) => isErrno(e, "ENOENT"),
  );
}

/** Écriture atomique : temporaire unique du même dossier, vidé sur disque, mode du fichier repris (0644 s'il est neuf), renommé. */
export function writeTextAtomic(chemin: string, contenu: string): void {
  const dossier = path.posix.dirname(chemin);
  mkdirSync(dossier, { recursive: true });
  if (!contenu.isWellFormed()) throw new Utf8EncodeError("lone surrogate, not encodable as UTF-8");
  const nom = path.posix.basename(chemin);
  const { fd, chemin: temporaire } = creerTemporaire(dossier, `${nom}.`, ".tmp");
  let aNettoyer: string | null = temporaire;
  try {
    try {
      ecrireTout(fd, Buffer.from(contenu, "utf-8"));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    try {
      chmodSync(temporaire, statSync(chemin).mode & 0o777);
    } catch (e) {
      if (!estErreurSysteme(e)) throw e;
      chmodSync(temporaire, 0o644);
    }
    renameSync(temporaire, chemin);
    aNettoyer = null;
  } finally {
    if (aNettoyer !== null) supprimerSiPossible(aNettoyer);
  }
}

/** Writes config.json for a person to read (two-space indent, non-ASCII text as is, final newline), then forces a reread. */
export function writeConfigJson(nouvelle: Readonly<Dict>): void {
  writeTextAtomic(config.CONFIG_JSON_PATH, `${JSON.stringify(nouvelle, null, 2)}\n`);
  invalidateConfigCache();
}

function mtimeConfig(): number | null {
  try {
    return statSync(config.CONFIG_JSON_PATH).mtimeMs;
  } catch (e) {
    if (estErreurSysteme(e)) return null;
    throw e;
  }
}

/** Recomputes VISION_* and DESKTOP_* as at boot, env first; true when reread. */
export function reloadDesktopConfigFromDisk(force = false): boolean {
  const mtime = mtimeConfig();
  if (mtime === null || (!force && mtime <= derniersRechargements.desktop)) return false;
  Object.assign(config, desktopHotSettings(process.env, configFile()));
  derniersRechargements.desktop = mtime;
  return true;
}

/** Copie des cibles desktop, fraîches du disque par défaut. */
export function getDesktopTargets(recharger = true): CibleDesktop[] {
  if (recharger) {
    bestEffort("[config] desktop targets reload", () => reloadDesktopConfigFromDisk(), isExpectedReadError);
  }
  return [...config.DESKTOP_TARGETS];
}

/** Cible nommée, sinon celle marquée `default`, sinon la première ; `null` sans cible. */
export function getDesktopTarget(nom = "", recharger = true): CibleDesktop | null {
  const cibles = getDesktopTargets(recharger);
  if (nom) {
    for (const cible of cibles) if (cible.name === nom) return cible;
  }
  for (const cible of cibles) if (cible.default) return cible;
  return cibles[0] ?? null;
}

/** Recomputes COMPRESSION_*, COMPACTION_* (but per_run_max) and PRUNE_* (but every_iters), env first; true when reread. */
export function reloadCompressionConfigFromDisk(force = false): boolean {
  const mtime = mtimeConfig();
  if (mtime === null || (!force && mtime <= derniersRechargements.compression)) return false;
  Object.assign(config, compressionHotSettings(process.env, configFile()));
  derniersRechargements.compression = mtime;
  return true;
}

/** Après une écriture de `llm.compression` par ce process : son repère suit le fichier (pas de relecture inutile). */
export function marquerCompressionAJour(): void {
  const mtime = bestEffort("[config] config mtime", mtimeConfig, isExpectedReadError);
  if (mtime !== null && mtime !== undefined) derniersRechargements.compression = mtime;
}

/** Recomputes the built-in engine's address, key, model and type (`engineHotSettings`), env first; true when reread. */
export function reloadEngineConfigFromDisk(force = false): boolean {
  const mtime = mtimeConfig();
  if (mtime === null || (!force && mtime <= derniersRechargements.moteur)) return false;
  Object.assign(config, engineHotSettings(process.env, configFile()));
  derniersRechargements.moteur = mtime;
  return true;
}

/** Recomputes MEMORY_ENABLED, MEMORY_MD_CHAR_LIMIT and USER_MD_CHAR_LIMIT, env first; true when reread. */
export function reloadMemoryConfigFromDisk(force = false): boolean {
  const mtime = mtimeConfig();
  if (mtime === null || (!force && mtime <= derniersRechargements.memoire)) return false;
  Object.assign(config, memoryHotSettings(process.env, configFile()));
  derniersRechargements.memoire = mtime;
  return true;
}
