// SPDX-License-Identifier: MIT
/** apps/core/src/tools/categories.ts — registre des catégories d'outils MCP, bâti sur la liste vivante (`list_tools`) et publié sur disque pour l'admin. */
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

import { comparePointsDeCode, estDict, pyJsonDumps, safeSlice, warnThrottled } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { config, decimalFromText, readJsonFile } from "@elpis/config";

import { journal } from "../journal";
import { parseCategoryRegistry } from "./category-registry-schema";
import type {
  CategoryDescriptor,
  CategoryRegistry,
  ToolAnnotations,
  ToolPolicy,
} from "./category-registry-schema";
import { manifesteMcp } from "./ports";
import { readToolDescriptors, toolAnnotationsOf, toolMeta } from "./tool-descriptor-schema";
import type { ToolDescriptor } from "./tool-descriptor-schema";

export type { ToolAnnotations, ToolPolicy } from "./category-registry-schema";

/** What the panel shows of a tool; an absent field is one the tool does not declare. */
export type ToolInfo = { name: string; title?: string; read_only?: boolean; description?: string };

const log = journal("MCP_CATEGORIES");

const STATIC_DISPLAY: Readonly<Record<string, Readonly<Dict>>> = {
  fs: { label: "Fichiers", icon: "ph-folder", color: "orange", hidden: false },
  shell: { label: "Terminal", icon: "ph-terminal-window", color: "slate", hidden: false },
  git: { label: "Git", icon: "ph-git-branch", color: "slate", hidden: false },
  chart: { label: "Graphiques", icon: "ph-chart-bar", color: "emerald", hidden: false },
  office: { label: "Documents Office", icon: "ph-file-doc", color: "sky", hidden: false },
  memory: { label: "Mémoire", icon: "ph-brain", color: "amber", hidden: false },
  browser: { label: "Navigateur", icon: "ph-globe", color: "sky", hidden: false },
  desktop: { label: "Contrôle d'écran", icon: "ph-desktop", color: "teal", hidden: false },
  task: { label: "Tâches", icon: "ph-list-checks", color: "emerald", hidden: true },
};
const GENERIC_DISPLAY = { icon: "ph-package", color: "slate", hidden: false } as const;
const DISK_TTL_SEC = 5;

/** The text when it is a non-empty string, else `fallback`. */
function textOr(v: unknown, fallback: string): string {
  return typeof v === "string" && v !== "" ? v : fallback;
}

/** `" ".join(s.split())[:n]`: runs of white space become one space, cut in UTF-16 units (never inside a surrogate pair). */
function resumer(s: string, n: number): string {
  return safeSlice(
    s
      .split(/\p{White_Space}+/u)
      .filter((part) => part !== "")
      .join(" "),
    0,
    n,
  );
}

function expanduser(p: string): string {
  if (p !== "~" && !p.startsWith("~/")) return p;
  return (process.env["HOME"] || homedir()) + p.slice(1);
}

let cheminCache = expanduser(
  process.env["TOOL_CATEGORIES_CACHE_PATH"] ||
    path.join(config.PROJECT_ROOT, "user_db", ".tool_categories_cache.json"),
);
let registre: CategoryRegistry | null = null;
const sources = new Map<string, CategoryRegistry>();
let disque: { at: number; reg: CategoryRegistry | null } = { at: 0, reg: null };

function maintenant(): number {
  return Date.now() / 1000;
}

function registreVide(): CategoryRegistry {
  return { descriptors: {}, tool_to_category: {}, tool_descriptions: {}, tool_policy: {}, source: "empty" };
}

/** Registre, sources et cache remis à zéro (tests) ; `cheminCache` redirige le fichier partagé. */
export function reinitialiserRegistre(options: { cheminCache?: string } = {}): void {
  registre = null;
  sources.clear();
  disque = { at: 0, reg: null };
  if (options.cheminCache !== undefined) cheminCache = options.cheminCache;
}

export function cheminCacheCategories(): string {
  return cheminCache;
}

/** Publie le registre pour les process qui n'ont pas connecté le pool (l'admin) : temporaire propre au process, puis renommage. */
function ecrireCache(reg: CategoryRegistry): void {
  try {
    mkdirSync(path.dirname(cheminCache), { recursive: true });
    const tmp = `${cheminCache}.${process.pid}.tmp`;
    try {
      const texte = pyJsonDumps(reg, { ensureAscii: false });
      if (!texte.isWellFormed()) throw new Error("'utf-8' codec can't encode a lone surrogate");
      writeFileSync(tmp, texte, "utf8");
      renameSync(tmp, cheminCache);
    } finally {
      supprimerSansErreur(tmp);
    }
  } catch (e) {
    log.debug({ err: e }, "cache write skipped");
  }
}

/** `unlink()` dont l'OSError est ignorée, comme le nettoyage du temporaire en Python. */
function supprimerSansErreur(chemin: string): void {
  try {
    rmSync(chemin, { force: true });
  } catch (e) {
    warnThrottled("[tools] temporary file removal failed", e);
  }
}

function lireCache(): CategoryRegistry | null {
  try {
    return parseCategoryRegistry(readJsonFile(cheminCache));
  } catch (e) {
    log.debug({ err: e }, "cache read skipped");
    return null;
  }
}

/** `category` of a descriptor's `_meta`, else the one FastMCP nests under `_fastmcp`; an empty text is no category. */
function declaredCategory(meta: Dict): unknown {
  const own = meta["category"];
  if (own !== undefined && own !== null && own !== "") return own;
  const fastmcp = meta["_fastmcp"];
  return estDict(fastmcp) ? fastmcp["category"] : undefined;
}

/** Catégorie d'un outil et descripteur d'affichage expédié (`meta.category`), sinon le premier tag trié. */
export function extractCategory(tool: ToolDescriptor): [string, Dict | null] | [null, null] {
  const meta = toolMeta(tool);
  if (meta !== null) {
    const cat = declaredCategory(meta);
    if (estDict(cat) && typeof cat["name"] === "string" && cat["name"] !== "")
      return [cat["name"].trim().toLowerCase(), cat];
    if (typeof cat === "string" && cat.trim()) return [cat.trim().toLowerCase(), null];
  }
  const tags = Array.isArray(tool.tags) ? tool.tags : [];
  const liste = tags
    .filter((t): t is string => typeof t === "string" && t.trim() !== "")
    .map((t) => t.trim().toLowerCase())
    .sort(comparePointsDeCode);
  const connu = liste.find((t) => Object.hasOwn(STATIC_DISPLAY, t));
  if (connu !== undefined) return [connu, null];
  return liste.length > 0 ? [liste[0] ?? "", null] : [null, null];
}

/** A flag a descriptor declares: a JSON boolean, or 0/1; anything else is not a flag. */
function declaredFlag(v: unknown): boolean | undefined {
  if (typeof v === "boolean") return v;
  return v === 1 || v === 0 ? v === 1 : undefined;
}

/** A policy flag; one that is no flag takes the restrictive value, with one throttled warning naming the key. */
function policyFlag(key: string, v: unknown, restrictive: boolean): boolean {
  const flag = declaredFlag(v);
  if (flag !== undefined) return flag;
  warnThrottled("[tools] tool policy flag is not a boolean", new Error(`key '${key}' takes ${restrictive}`));
  return restrictive;
}

/** Titre lisible et lecture seule déclarés dans `annotations` (spec MCP) ; `{}` si rien. */
export function extractAnnotations(tool: ToolDescriptor): ToolAnnotations {
  const ann = toolAnnotationsOf(tool) ?? {};
  const out: ToolAnnotations = {};
  const titre = ann["title"];
  if (typeof titre === "string" && titre !== "") out.title = resumer(titre, 80);
  const declared = ann["readOnlyHint"] ?? ann["read_only_hint"];
  if (declared !== undefined && declared !== null) {
    const flag = declaredFlag(declared);
    if (flag === undefined)
      warnThrottled(
        "[tools] readOnlyHint is not a boolean, the tool is not read-only",
        new Error(`tool '${tool.name}'`),
      );
    out.read_only = flag ?? false;
  }
  return out;
}

/** The policy a key and its value stand for; empty when the value does not read (the key is then ignored). */
function normaliserPolitique(cle: keyof ToolPolicy, v: unknown): ToolPolicy {
  switch (cle) {
    case "timeout_s": {
      const s = typeof v === "number" ? v : typeof v === "string" ? decimalFromText(v) : undefined;
      return s !== undefined && Number.isFinite(s) && s > 0 ? { timeout_s: s } : {};
    }
    case "serial":
      return { serial: policyFlag(cle, v, true) };
    case "replay_safe":
      return { replay_safe: policyFlag(cle, v, false) };
    case "prune":
      return typeof v === "string" ? { prune: v.trim().toLowerCase() } : {};
    case "deny_for": {
      const roles = (Array.isArray(v) ? v : [v])
        .filter((x): x is string => typeof x === "string" && x.trim() !== "")
        .map((x) => x.trim().toLowerCase());
      return { deny_for: [...new Set(roles)].sort(comparePointsDeCode) };
    }
  }
}

const POLICY_KEYS = ["timeout_s", "serial", "replay_safe", "prune", "deny_for"] as const;

/** `meta.policy` déclaré par le serveur (timeout, sériel, rejeu, élagage, rôles exclus), clés inconnues ignorées. */
export function extractPolicy(tool: ToolDescriptor): ToolPolicy {
  const meta = toolMeta(tool);
  if (meta === null) return {};
  const own = meta["policy"];
  const fastmcp = meta["_fastmcp"];
  const pol = own !== undefined && own !== null ? own : estDict(fastmcp) ? fastmcp["policy"] : undefined;
  if (!estDict(pol)) return {};
  let out: ToolPolicy = {};
  for (const cle of POLICY_KEYS) {
    const v = pol[cle];
    if (v === null || v === undefined) continue;
    out = { ...out, ...normaliserPolitique(cle, v) };
  }
  return out;
}

/** Descripteur canonique d'une catégorie : expédié, sinon table statique, sinon générique ; `tools` à remplir. */
export function normalizeDescriptor(name: string, shipped: Dict | null | undefined): CategoryDescriptor {
  const s = shipped ?? {};
  const statique = Object.hasOwn(STATIC_DISPLAY, name) ? (STATIC_DISPLAY[name] ?? {}) : {};
  // only a JSON `true` hides a category: a hidden category passes every filter of a server
  const masque = Object.hasOwn(s, "hidden") ? s["hidden"] === true : statique["hidden"] === true;
  return {
    name,
    label: textOr(s["label"], textOr(statique["label"], name)),
    icon: textOr(s["icon"], textOr(statique["icon"], GENERIC_DISPLAY.icon)),
    color: textOr(s["color"], textOr(statique["color"], GENERIC_DISPLAY.color)),
    hidden: masque,
    tools: [],
  };
}

/** Union de deux registres, `neuf` gagnant sur les clés communes ; rien de ce que connaît `ancien` ne disparaît. */
export function mergeRegistries(ancien: CategoryRegistry, neuf: CategoryRegistry): CategoryRegistry {
  const toolToCategory = { ...ancien.tool_to_category, ...neuf.tool_to_category };
  return {
    descriptors: Object.fromEntries(
      [ancien, neuf].flatMap((reg) =>
        Object.entries(reg.descriptors).map(([k, d]): [string, CategoryDescriptor] => [k, { ...d }]),
      ),
    ),
    tool_to_category: toolToCategory,
    tool_descriptions: { ...ancien.tool_descriptions, ...neuf.tool_descriptions },
    tool_policy: { ...ancien.tool_policy, ...neuf.tool_policy },
    tool_annotations: { ...ancien.tool_annotations, ...neuf.tool_annotations },
    source: Object.keys(toolToCategory).length > 0 ? "live" : "static",
  };
}

/** Union des registres des services intégrés : une catégorie servie par deux d'entre eux (`skill` et `skill_run`) garde les outils des deux (écart : le Python ne gardait que ceux du dernier listé). */
function unirSources(registres: readonly CategoryRegistry[]): CategoryRegistry {
  return registres.reduce((fusion, partie) => {
    const reg = mergeRegistries(fusion, partie);
    for (const [nom, ancien] of Object.entries(fusion.descriptors)) {
      const d = Object.hasOwn(partie.descriptors, nom) ? reg.descriptors[nom] : undefined;
      if (d !== undefined) d.tools = [...new Set([...ancien.tools, ...d.tools])];
    }
    return reg;
  });
}

/** Registre en mémoire si ce process a connecté le pool, sinon le cache disque d'un autre process (mémorisé 5 s), sinon vide. */
export function getRegistry(): CategoryRegistry {
  if (registre !== null) return registre;
  if (disque.reg !== null && maintenant() - disque.at < DISK_TTL_SEC) return disque.reg;
  const lu = lireCache();
  disque = { at: maintenant(), reg: lu };
  return lu ?? registreVide();
}

/** Reconstruit le registre depuis une réponse `list_tools()` : union par `source`, jamais amputé par une ingestion vide ou partielle. */
export function ingestTools(
  tools: Iterable<unknown> | null | undefined,
  source: string | null = null,
): CategoryRegistry {
  const descriptors = new Map<string, CategoryDescriptor>();
  const toolToCategory = new Map<string, string>();
  const toolDescriptions = new Map<string, string>();
  const toolPolicy = new Map<string, ToolPolicy>();
  const toolAnnotations = new Map<string, ToolAnnotations>();
  for (const tool of readToolDescriptors(tools ?? [], source ?? "")) {
    const tname = tool.name;
    if (typeof tool.description === "string" && tool.description !== "")
      toolDescriptions.set(tname, resumer(tool.description, 220));
    const pol = extractPolicy(tool);
    if (Object.keys(pol).length > 0) toolPolicy.set(tname, pol);
    const ann = extractAnnotations(tool);
    if (Object.keys(ann).length > 0) toolAnnotations.set(tname, ann);
    const [cat, shipped] = extractCategory(tool);
    if (!cat) continue;
    const present = descriptors.get(cat);
    let d = present ?? normalizeDescriptor(cat, shipped);
    if (present !== undefined && shipped !== null)
      d = { ...normalizeDescriptor(cat, shipped), tools: present.tools };
    descriptors.set(cat, d);
    if (!d.tools.includes(tname)) d.tools.push(tname);
    toolToCategory.set(tname, cat);
  }
  if (toolToCategory.size === 0) {
    log.warn("ingestion vide ignorée (registre existant conservé)");
    return getRegistry();
  }
  let reg: CategoryRegistry = {
    descriptors: Object.fromEntries(descriptors),
    tool_to_category: Object.fromEntries(toolToCategory),
    tool_descriptions: Object.fromEntries(toolDescriptions),
    tool_policy: Object.fromEntries(toolPolicy),
    tool_annotations: Object.fromEntries(toolAnnotations),
    source: "live",
  };
  if (source) {
    sources.set(source, reg);
    reg = unirSources([...sources.values()]);
  }
  const existant = getRegistry();
  if (
    Object.keys(existant.tool_to_category).length > 0 &&
    descriptors.size < Object.keys(existant.descriptors).length
  ) {
    reg = mergeRegistries(existant, reg);
    log.info("ingestion partielle → mergée avec le registre existant");
  }
  registre = reg;
  disque = { at: maintenant(), reg };
  ecrireCache(reg);
  log.info(
    `ingested ${Object.keys(reg.tool_to_category).length} tools across ` +
      `${Object.keys(reg.descriptors).length} categories (source=${reg.source})`,
  );
  return reg;
}

function descripteurs(): Record<string, CategoryDescriptor> {
  return getRegistry().descriptors;
}

/** Catégories découvertes triées par nom, cachées exclues par défaut ; `default_on` vient du manifeste `mcp.json`. */
export function getCategories(includeHidden = false): (CategoryDescriptor & { default_on: boolean })[] {
  let descs = Object.values(descripteurs());
  if (!includeHidden) descs = descs.filter((d) => !d.hidden);
  let actives: Set<string>;
  try {
    actives = new Set(manifesteMcp().defaultOnCategories());
  } catch {
    actives = new Set();
  }
  return descs
    .map((d) => ({ ...d, default_on: actives.has(d.name) }))
    .sort((a, b) => comparePointsDeCode(a.name, b.name));
}

/** `{catégorie: [outils]}` vivant ; vide tant qu'aucun pool n'a parlé : « inconnu », jamais « tout filtrer ». */
export function getToolCategoriesDict(includeHidden = true): Record<string, string[]> {
  return Object.fromEntries(
    Object.entries(descripteurs())
      .filter(([, d]) => includeHidden || !d.hidden)
      .map(([nom, d]): [string, string[]] => [nom, [...d.tools]]),
  );
}

/** Tous les noms d'outils connus ; vide = inconnu (ne rien rejeter). */
export function allToolNames(includeHidden = true): Set<string> {
  const reg = getRegistry();
  const t2c = reg.tool_to_category;
  if (includeHidden) return new Set(Object.keys(t2c));
  const caches = new Set(
    Object.entries(reg.descriptors)
      .filter(([, d]) => d.hidden)
      .map(([nom]) => nom),
  );
  return new Set(
    Object.entries(t2c)
      .filter(([, c]) => !caches.has(c))
      .map(([t]) => t),
  );
}

export function categorize(toolName: string | null | undefined): string {
  if (!toolName) return "other";
  const t2c = getRegistry().tool_to_category;
  return Object.hasOwn(t2c, toolName) ? (t2c[toolName] ?? "other") : "other";
}

export function isHidden(category: string | null | undefined): boolean {
  const descs = descripteurs();
  const nom = (category || "").trim().toLowerCase();
  return Object.hasOwn(descs, nom) && descs[nom]?.hidden === true;
}

export function getHiddenCategories(): string[] {
  return Object.entries(descripteurs())
    .filter(([, d]) => d.hidden)
    .map(([nom]) => nom)
    .sort(comparePointsDeCode);
}

/** Politique d'exécution déclarée pour l'outil, `{}` si inconnue (les appelants gardent leurs replis). */
export function toolPolicy(toolName: string | null | undefined): ToolPolicy {
  if (!toolName) return {};
  const politiques = getRegistry().tool_policy;
  return Object.hasOwn(politiques, toolName) ? { ...politiques[toolName] } : {};
}

/** Fiche d'un outil pour le panneau : nom, titre, description courte, lecture seule (champs absents = non déclarés). */
export function toolInfo(toolName: string | null | undefined): ToolInfo {
  const reg = getRegistry();
  const nom = toolName || "";
  const fiche: ToolInfo = { name: nom };
  const annotations = reg.tool_annotations ?? {};
  const ann = Object.hasOwn(annotations, nom) ? annotations[nom] : undefined;
  if (ann?.title) fiche.title = ann.title;
  if (ann?.read_only !== undefined) fiche.read_only = ann.read_only;
  const desc = Object.hasOwn(reg.tool_descriptions, nom) ? reg.tool_descriptions[nom] : undefined;
  if (desc) fiche.description = desc;
  return fiche;
}

/** Outils retirés au rôle (`subagent`, `routine`…) par leur politique ; registre vide ou sans politique = `fallback`. */
export function toolsDeniedFor(
  role: string | null | undefined,
  fallback: Iterable<string> | null = [],
): Set<string> {
  const reg = getRegistry();
  const politiques = Object.entries(reg.tool_policy);
  if (politiques.length === 0 || reg.source === "empty" || Object.keys(reg.tool_to_category).length === 0)
    return new Set(fallback ?? []);
  const r = (role || "").trim().toLowerCase();
  return new Set(politiques.filter(([, p]) => p.deny_for?.includes(r) === true).map(([outil]) => outil));
}

/** `"live"` (outils réels), `"static"` (outils sans catégorie) ou `"empty"` (rien encore). */
export function registrySource(): string {
  return getRegistry().source;
}

export const manifestSource = registrySource;
