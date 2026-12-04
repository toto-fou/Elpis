// SPDX-License-Identifier: MIT
/** apps/core/src/cli/lanceur.ts — réglages que `./elpis` lisait par des scripts Python intégrés (écoute, HTTPS, PostgreSQL local, sauvegarde par SSH, unité de la base, dossiers d'écriture hors du dépôt, chemins de config.json) : config.json et environnement, sans charger la configuration de l'app. */
import { readFileSync } from "node:fs";

import { bestEffort, estDict, isErrno, parseJsonNonFinite, strPy, veritePy } from "@elpis/common";

import { statIfPresent } from "../ops/erreurs-os";

export const QUESTIONS = [
  "ecoute",
  "https",
  "postgres-local",
  "sauvegarde-ssh",
  "unite-base",
  "ecritures",
  "chemins",
] as const;
export type Question = (typeof QUESTIONS)[number];

export interface SourcesLanceur {
  readonly env: NodeJS.ProcessEnv;
  /** `os.path.exists` (config.json, fichiers d'unité systemd). */
  readonly existe?: (chemin: string) => boolean;
}

const LOCAUX = ["127.0.0.1", "localhost", "::1"];
const UNITES: Readonly<Record<string, readonly string[]>> = {
  postgres: ["postgresql.service"],
  postgresql: ["postgresql.service"],
};
const DOSSIERS_UNITES = ["/lib/systemd/system/", "/usr/lib/systemd/system/", "/etc/systemd/system/"];

/** Lecture de config.json au mieux : un fichier absent est normal, toute autre panne est tracée. */
function lireConfig<T>(label: string, f: () => T): T | undefined {
  return bestEffort(label, f, (e) => isErrno(e, "ENOENT"));
}

/** Whether an entry is at `p`: a dead or looping link counts as none, so a broken config.json still gets an answer. */
function entryExists(p: string): boolean {
  return statIfPresent(p) !== undefined;
}

function cheminConfig(env: NodeJS.ProcessEnv): string {
  return env["APP_CONFIG_PATH"] || "config.json";
}

/** config.json: strict UTF-8, a leading BOM refused; bare NaN/Infinity read as numbers. */
function charger(env: NodeJS.ProcessEnv): unknown {
  return parseJsonNonFinite(
    new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(readFileSync(cheminConfig(env))),
  );
}

/** `o.get(cle)` : `null` si absente ; AttributeError (levée) si `o` n'est pas un dict. */
function get(o: unknown, cle: string): unknown {
  if (!estDict(o)) throw new TypeError(`AttributeError: ${cle}`);
  return Object.hasOwn(o, cle) ? o[cle] : null;
}

function ou(v: unknown, defaut: unknown): unknown {
  return veritePy(v) ? v : defaut;
}

/** `_bind_default` : HTTPS → loopback ; `security.listen` « lan » → 0.0.0.0, autre → loopback ; clé absente → 0.0.0.0 ; illisible → loopback. */
export function ecoute(s: SourcesLanceur): string {
  if (!(s.existe ?? entryExists)(cheminConfig(s.env))) return "127.0.0.1";
  return (
    lireConfig("[launcher] read listen setting", () => {
      const sec = ou(get(charger(s.env), "security"), {});
      if (veritePy(get(ou(get(sec, "https"), {}), "enabled"))) return "127.0.0.1";
      const listen = get(sec, "listen");
      if (listen === null) return "0.0.0.0";
      return strPy(listen).trim().toLowerCase() === "lan" ? "0.0.0.0" : "127.0.0.1";
    }) ?? "127.0.0.1"
  );
}

/** `_https_enabled` : `security.https.enabled` vrai ; faux si config.json est absent ou illisible. */
export function httpsActif(s: SourcesLanceur): boolean {
  return (
    lireConfig("[launcher] read https setting", () =>
      veritePy(get(ou(get(ou(get(charger(s.env), "security"), {}), "https"), {}), "enabled")),
    ) ?? false
  );
}

/** Moteur et hôte de la base (APP_DB_* d'abord) ; `null` comme la sortie en erreur du script Python. */
function baseLocale(s: SourcesLanceur): string | null {
  return (
    lireConfig("[launcher] read database setting", () => {
      const db = ou(get(charger(s.env), "database"), {});
      const moteur = s.env["APP_DB_BACKEND"] || ou(get(db, "backend"), "sqlite");
      if (typeof moteur !== "string") return null;
      const hote = s.env["APP_DB_HOST"] || ou(get(db, "host"), "127.0.0.1");
      return typeof hote === "string" && LOCAUX.includes(hote) ? moteur.toLowerCase() : "";
    }) ?? null
  );
}

/** `_db_postgres_local` : PostgreSQL réglé sur cette machine. */
export function postgresLocal(s: SourcesLanceur): boolean {
  const moteur = baseLocale(s);
  return moteur === "postgres" || moteur === "postgresql";
}

/** `_sauvegarde_ssh` : sauvegarde distante active par scp (sftp, défaut) ou rsync. */
export function sauvegardeSsh(s: SourcesLanceur): boolean {
  return (
    lireConfig("[launcher] read backup setting", () => {
      const r = ou(get(ou(get(charger(s.env), "backup"), {}), "remote"), {});
      if (!veritePy(get(r, "enabled"))) return false;
      const connecteur = ou(get(r, "connector"), "sftp");
      return connecteur === "sftp" || connecteur === "rsync";
    }) ?? false
  );
}

/** `_db_local_unit` : unité systemd du serveur de base de cette machine, `""` sinon. */
export function uniteBase(s: SourcesLanceur): string {
  const moteur = baseLocale(s);
  const existe = s.existe ?? entryExists;
  for (const unite of moteur ? (UNITES[moteur] ?? []) : [])
    if (DOSSIERS_UNITES.some((d) => existe(d + unite))) return unite;
  return "";
}

/** Valeur texte de `config.json` au chemin donné ; `""` si absente ou non textuelle. */
function texteConfig(conf: unknown, ...cles: string[]): string {
  let v = conf;
  for (const c of cles) v = estDict(v) && Object.hasOwn(v, c) ? v[c] : null;
  return typeof v === "string" ? v.trim() : "";
}

/** `ecritures` : une ligne « services<TAB>dossier » par dossier absolu écrit hors du dépôt (cache des aperçus Office et historique des fichiers, à l'hôte d'outils seul ; destination montée de la sauvegarde distante). */
export function ecritures(s: SourcesLanceur): string {
  const conf: unknown =
    lireConfig("[launcher] read config.json", () =>
      (s.existe ?? entryExists)(cheminConfig(s.env)) ? charger(s.env) : {},
    ) ?? {};
  const montee = texteConfig(conf, "backup", "remote", "connector") === "mounted";
  const lignes: [string, string][] = [
    [
      "toolhost",
      (s.env["APP_OFFICE_CACHE_DIR"] ?? "").trim() || texteConfig(conf, "office_preview", "cache_dir"),
    ],
    ["toolhost", (s.env["APP_FILE_HISTORY_DIR"] ?? "").trim()],
    ["main admin", montee ? texteConfig(conf, "backup", "remote", "dest_path") : ""],
  ];
  return lignes
    .filter(([, d]) => d.startsWith("/"))
    .map(([services, d]) => `${services}\t${d}`)
    .join("\n");
}

/** Réglages de chemins de config.json comparés par `./elpis` à ceux que fixent des unités à un compte par service. */
const CHEMINS_CONFIG: readonly (readonly string[])[] = [
  ["app", "sandbox_dir"],
  ["app", "db_path"],
  ["rag", "store_dir"],
  ["app", "memory_dir"],
  ["skills", "dir"],
  ["skills", "user_dir"],
  ["skins", "dir"],
  ["mcp", "servers_dir"],
  ["office_preview", "cache_dir"],
];

/** `chemins` : une ligne « clé<TAB>valeur » par chemin réglé dans config.json (destination de la sauvegarde « montée » comprise) ; valeur à caractère de contrôle écartée. */
export function chemins(s: SourcesLanceur): string {
  const conf: unknown =
    lireConfig("[launcher] read config.json", () =>
      (s.existe ?? entryExists)(cheminConfig(s.env)) ? charger(s.env) : {},
    ) ?? {};
  const lignes: [string, string][] = CHEMINS_CONFIG.map((cles) => [
    cles.join("."),
    texteConfig(conf, ...cles),
  ]);
  if (texteConfig(conf, "backup", "remote", "connector") === "mounted")
    lignes.push(["backup.remote.dest_path", texteConfig(conf, "backup", "remote", "dest_path")]);
  return lignes
    .filter(([, v]) => v !== "" && ![...v].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f))
    .map(([cle, v]) => `${cle}\t${v}`)
    .join("\n");
}

/** Réponse écrite par `exploitation.mjs lanceur QUESTION` : adresse, « oui »/« non », unité, dossiers ou rien. */
export function repondre(question: Question, s: SourcesLanceur): string {
  switch (question) {
    case "ecoute":
      return ecoute(s);
    case "https":
      return httpsActif(s) ? "oui" : "non";
    case "postgres-local":
      return postgresLocal(s) ? "oui" : "non";
    case "sauvegarde-ssh":
      return sauvegardeSsh(s) ? "oui" : "non";
    case "ecritures":
      return ecritures(s);
    case "chemins":
      return chemins(s);
    default:
      return uniteBase(s);
  }
}

export function estQuestion(q: string): q is Question {
  return (QUESTIONS as readonly string[]).includes(q);
}
