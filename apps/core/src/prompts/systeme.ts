// SPDX-License-Identifier: MIT
/** apps/core/src/prompts/systeme.ts — message système unique (socle, en-tête d'exécution, lecture seule, mémoire, skills) et fragments de capacité selon les outils actifs ; port de llm_core/_system_prompts.py. */
import { readdir, stat } from "node:fs/promises";
import path from "node:path";

import { bestEffort, isErrno, safeSlice, warnThrottled } from "@elpis/common";
import { config, promptFolders, promptSource, racineDepot } from "@elpis/config";
import type { TextPath } from "@elpis/config";
import { FAMILY_CATEGORY, load as chargerManifeste } from "@elpis/mcp";
import { neutraliserMarqueursTour } from "@elpis/security";

import { CTX } from "../context/config-contexte";
import { journal } from "../journal";
import { readTextLf } from "../memory/magasin";
import { discoverSkills, userSkillsDir } from "../skills/bibliotheque";
import type { SkillSpec } from "../skills/bibliotheque";
import { comparerChemins, estDossier, estErreurOs, stemDe } from "../skills/chemins";

const log = (): ReturnType<typeof journal> => journal("skills");
const texteErreur = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const SKILLS_HEADER =
  "# Skills\n\n" +
  "Known procedures (name — description). When one fits the task, load it with " +
  "`skill_get(name)` BEFORE acting and follow it; never rebuild one from memory. " +
  'A skill marked "files" ships scripts or references kept outside `/work`: read one with ' +
  "`skill_read_file(name, path)`, run a script with `skill_run_script(name, script, args)` " +
  "(it runs from `/work`: pass your files as you see them there).";

/** Repli si `apps/core/systems/PLAN_MODE.md` manque (déploiement partiel). */
const PLAN_MODE_BLOCK =
  "# Read-only mode (active)\n" +
  "\n" +
  "This conversation is in READ-ONLY mode. Investigate and plan; do not " +
  "change anything.\n" +
  "\n" +
  "- Do NOT create, edit, move or delete files, and do not commit, push or " +
  "revert anything.\n" +
  "- Do NOT run commands that modify state — no writing through a shell " +
  "redirect, no sed -i, tee, mv, rm, install or package manager, and no " +
  "workaround of any kind for the restrictions above.\n" +
  "- Reading, searching, inspecting and documentary lookups are expected: " +
  "use them freely.\n" +
  "- Your tool surface has already been reduced to read-only tools. Do not " +
  "assume a missing tool is a temporary glitch — plan around it.\n" +
  "\n" +
  "Deliver a concrete plan: what you found, what you would change (file by " +
  "file), in what order, and what could go wrong. Read-only mode is " +
  "one-shot: it ends automatically once this reply is delivered — the next " +
  "user message runs with full tools again.";

const reglages = {
  dossierPrompts: (): string => promptFolders(racineDepot(), config.DATA_DIR).shipped,
  overridesFolder: (): string => promptFolders(racineDepot(), config.DATA_DIR).overrides,
  fragmentsManifeste: fragmentsDuManifeste,
};

/** `_SYSTEM_P_DIR` : dossier des prompts système (`<dépôt>/apps/core/systems`), pour l'admin et les autres lecteurs. */
export function dossierPromptsSysteme(): string {
  return reglages.dossierPrompts();
}

/** Folder of the prompts edited from the console (`<data>/user_db/systems`). */
export function promptOverridesDir(): string {
  return reglages.overridesFolder();
}

/** File a shipped prompt is read from: its console override when there is one. */
function promptFile(stem: string): string {
  return promptSource(path.posix.join(reglages.dossierPrompts(), `${stem}.md`), {
    shipped: reglages.dossierPrompts(),
    overrides: reglages.overridesFolder(),
  });
}

/** Aide de test : dossier des prompts et fragments déclarés par le manifeste ; rend la fonction qui remet les vrais. */
export function reglerSystemePourTests(remplacement: Partial<typeof reglages>): () => void {
  const avant = { ...reglages };
  Object.assign(reglages, remplacement);
  cacheFragments.clear();
  return () => {
    Object.assign(reglages, avant);
    cacheFragments.clear();
  };
}

/** `CTX.override(chemin, défaut)`, défaut en cas d'erreur. */
function surcharge(chemin: TextPath, defaut: string): string {
  return bestEffort("[prompts] context override", () => CTX.override(chemin, defaut)) ?? defaut;
}

// ── Bloc des skills ──────────────────────────────────────────────────────

/** One line of at most `max` characters: a name, domain or description cannot add a line to the prompt. */
const ligne = (t: string, max: number): string => safeSlice(t.replace(/\s+/gu, " ").trim(), 0, max);

/** Largest `x` in `[0, haut]` for which `tient(x)` holds (`tient` holds up to a point, then never). */
function plusGrand(tient: (x: number) => boolean, haut: number): number {
  let bas = 0;
  while (bas < haut) {
    const milieu = Math.ceil((bas + haut) / 2);
    if (tient(milieu)) bas = milieu;
    else haut = milieu - 1;
  }
  return bas;
}

/** `## Index` by domain within `budget` characters (0: no limit): descriptions shortened evenly, then dropped, then the last names replaced by a count. */
function indexSkills(skills: readonly SkillSpec[], budget: number): string {
  const racines = skills.filter((s) => s.depth === 0);
  const parents = new Set(skills.map((s) => s.parentId));
  const descriptions = racines.map((s) => ligne(s.description, 1024));
  const rendu = (cap: number, n = racines.length): string => {
    const lignes = ["## Index"];
    let domaine: string | null = null;
    racines.slice(0, n).forEach((s, i) => {
      if (s.domain !== domaine) lignes.push(`\n### ${ligne(s.domain, 64) || "General"}`);
      domaine = s.domain;
      const d = descriptions[i] ?? "";
      const texte = d.length > cap ? `${safeSlice(d, 0, cap - 1).trimEnd()}…` : d;
      const marque = parents.has(s.id) ? " · sub-skills" : s.files.length > 0 ? " · files" : "";
      lignes.push(`- **${ligne(s.name, 64)}**${texte && cap > 0 ? ` — ${texte}` : ""}${marque}`);
    });
    if (n < racines.length)
      lignes.push(`\n_(+${racines.length - n} more: \`skill_get(name)\` loads any skill)_`);
    return lignes.join("\n");
  };
  const max = Math.max(0, ...descriptions.map((d) => d.length));
  const tient = (texte: string): boolean => !budget || texte.length <= budget;
  if (tient(rendu(max))) return rendu(max);
  const cap = plusGrand((c) => tient(rendu(c)), max);
  if (cap >= 24) return rendu(cap);
  if (tient(rendu(0))) return rendu(0);
  return rendu(
    0,
    plusGrand((n) => tient(rendu(0, n)), racines.length),
  );
}

/** Bodies of the attached skills (name or id), then the sub-skills of the attached packages, under `budget` characters: the first one cut when it alone exceeds it, those left out named. */
function corpsAttaches(
  skills: readonly SkillSpec[],
  attaches: readonly unknown[],
  budget: number,
): string | null {
  const parCle = new Map<string, SkillSpec>();
  for (const s of skills) parCle.set(s.name, s);
  for (const s of skills) parCle.set(s.id, s);
  const epingles = attaches.flatMap((nom) => {
    const sp = typeof nom === "string" ? parCle.get(nom.trim()) : undefined;
    return sp === undefined ? [] : [sp];
  });
  const choisis = new Set([
    ...epingles,
    ...epingles.flatMap((p) => skills.filter((s) => s.id.startsWith(`${p.id}/`))),
  ]);
  const blocs: string[] = [];
  const omis: string[] = [];
  let utilise = 0;
  for (const s of choisis) {
    let bloc = `## Attached procedure: ${s.id}\n${s.body.trim()}`;
    if (budget && blocs.length > 0 && utilise + bloc.length > budget) {
      omis.push(s.id);
      continue;
    }
    if (budget && bloc.length > budget)
      bloc = `${safeSlice(bloc, 0, budget).trimEnd()}\n\n…[procedure truncated]`;
    blocs.push(bloc);
    utilise += bloc.length;
  }
  if (omis.length > 0)
    blocs.push(`_(Not attached for lack of room: ${omis.join(", ")}; load them with \`skill_get\`.)_`);
  return blocs.length > 0 ? blocs.join("\n\n") : null;
}

/** Skills block of a conversation, routine or sub-agent: header, index, then the attached bodies; turn markers made inert; `null` without any visible skill. */
export async function buildSkillsBlock(
  uid: number | null,
  attaches: readonly unknown[] = [],
): Promise<string | null> {
  let skills: SkillSpec[];
  try {
    skills = await discoverSkills(await userSkillsDir(uid), { includeLearned: false });
  } catch (e) {
    log().warn(`discover failed: ${texteErreur(e)}`);
    return null;
  }
  if (skills.length === 0) return null;
  const parties = [
    surcharge("skills.header", SKILLS_HEADER),
    indexSkills(skills, config.SKILLS_INDEX_BUDGET),
  ];
  const corps = corpsAttaches(skills, attaches, config.SKILLS_CHAR_BUDGET);
  if (corps) parties.push(corps);
  return neutraliserMarqueursTour(parties.join("\n\n"));
}

// ── Assemblage ───────────────────────────────────────────────────────────

export interface EntreesSysteme {
  customSys: string | null;
  /** Ignoré (pas de bloc « Tool Protocols »), gardé pour les appelants. */
  activeMcpServers?: unknown;
  userId?: number | null;
  pinnedSkills?: readonly unknown[] | null;
  memoryBlock?: string | null;
  today?: string | null;
  planMode?: boolean;
  modelLabel?: string | null;
}

interface MessageSysteme {
  role: "system";
  content: string;
}

/** Un seul message système, blocs dans un ordre figé (le variable en dernier pour le cache de préfixe), mémoire et skills (écrits par des outils) aux marqueurs de tour neutralisés ; vide si rien. */
export async function assembleSystemMessages(e: EntreesSysteme): Promise<MessageSysteme[]> {
  const parties: string[] = [];
  const custom = (e.customSys || "").trim();
  if (custom) parties.push(custom);
  const execution: string[] = [];
  const jour = (e.today || "").trim();
  if (jour) execution.push(`Today's date: ${jour}.`);
  const modele = (e.modelLabel || "").trim();
  if (modele) execution.push(`Backing model: ${modele}.`);
  if (execution.length > 0) parties.push(execution.join("\n"));
  if (e.planMode) parties.push((await chargerFragment("PLAN_MODE")) || PLAN_MODE_BLOCK);
  const memoire = neutraliserMarqueursTour((e.memoryBlock || "").trim());
  if (memoire) parties.push(memoire);
  const skills = await buildSkillsBlock(e.userId ?? null, e.pinnedSkills ?? []);
  if (skills) parties.push(skills);
  if (parties.length === 0) return [];
  return [{ role: "system", content: parties.join(surcharge("assembly.separator", "\n\n---\n\n")) }];
}

/** Le prompt assemblé en un texte (inspection). */
export async function preview(e: EntreesSysteme): Promise<string> {
  return (await assembleSystemMessages(e)).map((m) => m.content).join(`\n\n${"=".repeat(60)}\n\n`);
}

// ── Fragments de capacité ────────────────────────────────────────────────

const CATEGORIES_ACTION: ReadonlySet<string> = new Set(["fs", "shell", "git", "desktop", "browser"]);
const CATEGORIES_FICHIER: ReadonlySet<string> = new Set(["fs", "shell", "git"]);
const FRAGMENTS_ACTION: readonly [ReadonlySet<string>, string][] = [
  [CATEGORIES_FICHIER, "FRAGMENT_CODE"],
  [new Set(["desktop"]), "FRAGMENT_AUTOMATION"],
  [new Set(["browser"]), "FRAGMENT_WEB"],
];
const FRAGMENTS_CONTENU: readonly [ReadonlySet<string>, string][] = [
  [new Set(["chart"]), "FRAGMENT_CHART"],
  [new Set(["office"]), "FRAGMENT_OFFICE"],
  [new Set(["memory"]), "FRAGMENT_MEMORY"],
];
/** Fragments qui exigent TOUTES leurs catégories (consigne qui cite les outils d'une autre famille). */
const FRAGMENTS_CONJOINTS: readonly [ReadonlySet<string>, string][] = [
  [new Set(["office", "chart"]), "FRAGMENT_OFFICE_CHART"],
];
const CATEGORIES_CONNUES: ReadonlySet<string> = new Set([
  ...CATEGORIES_ACTION,
  ...FRAGMENTS_CONTENU.flatMap(([d]) => [...d]),
]);

const cacheFragments = new Map<string, [number, string]>();

/** `apps/core/systems/<stem>.md` (or its console version) trimmed, cached by mtime; `""` when missing or unreadable. */
async function chargerFragment(stem: string): Promise<string> {
  const p = promptFile(stem);
  let mtime: number;
  try {
    mtime = (await stat(p)).mtimeMs;
  } catch (e) {
    if (!isErrno(e, "ENOENT")) warnThrottled("[prompts] fragment stat", e);
    return "";
  }
  const cache = cacheFragments.get(p);
  if (cache !== undefined && cache[0] === mtime) return cache[1];
  let texte = "";
  try {
    texte = (await readTextLf(p)).trim();
  } catch (e) {
    if (!estErreurOs(e)) throw e;
    warnThrottled("[prompts] fragment read", e);
  }
  cacheFragments.set(p, [mtime, texte]);
  return texte;
}

/** Persona d'un sous-agent `task` (remplace le socle). */
export function loadAgentPersona(stem: string): Promise<string> {
  return chargerFragment(stem);
}

/** `{catégorie: stem}` déclarés par les entrées intégrées du manifeste (`x-elpis.prompt_fragments`) ; vide sans déclaration. */
function fragmentsDuManifeste(): Map<string, string> {
  const out = new Map<string, string>();
  try {
    for (const e of chargerManifeste().builtins())
      for (const [k, brut] of Object.entries(e.prompt_fragments)) {
        const stem = (brut || "").trim();
        if (!stem || stem.includes("/") || stem.includes("\\") || stem.includes("..")) continue;
        const cle = k.trim().toLowerCase();
        out.set(Object.hasOwn(FAMILY_CATEGORY, cle) ? (FAMILY_CATEGORY[cle] ?? cle) : cle, stem);
      }
  } catch (e) {
    warnThrottled("[prompts] manifest fragments", e);
    return new Map();
  }
  return out;
}

function normaliserCategories(actives: Iterable<string>): Set<string> {
  const out = new Set<string>();
  for (const c of actives) {
    const s = c.trim();
    if (s) out.add(s.toLowerCase());
  }
  return out;
}

/** Vrai si le contexte d'exécution de la sandbox (fichiers, shell, git) est pertinent ce tour. */
export function capabilityWantsRuntimeContext(actives: Iterable<string>): boolean {
  return [...normaliserCategories(actives)].some((c) => CATEGORIES_FICHIER.has(c));
}

/** Fragments actifs : étage action (FRAGMENT_TOOLS + spécialisés), étage contenu, puis catégories déclarées inconnues ; `null` si rien. */
export async function buildCapabilityBlock(actives: Iterable<string>): Promise<string | null> {
  const cats = normaliserCategories(actives);
  const stems: string[] = [];
  const declares = reglages.fragmentsManifeste();
  const choisir = (declencheur: ReadonlySet<string>, defaut: string): void => {
    const communs = [...cats].filter((c) => declencheur.has(c)).sort();
    if (communs.length === 0) return;
    const declare = communs.find((c) => declares.has(c));
    const stem = declare === undefined ? defaut : (declares.get(declare) ?? defaut);
    if (!stems.includes(stem)) stems.push(stem);
  };
  if ([...cats].some((c) => CATEGORIES_ACTION.has(c))) {
    stems.push("FRAGMENT_TOOLS");
    for (const [declencheur, stem] of FRAGMENTS_ACTION) choisir(declencheur, stem);
  }
  for (const [declencheur, stem] of FRAGMENTS_CONTENU) choisir(declencheur, stem);
  for (const [toutes, stem] of FRAGMENTS_CONJOINTS)
    if ([...toutes].every((c) => cats.has(c)) && !stems.includes(stem)) stems.push(stem);
  for (const c of [...cats].filter((x) => declares.has(x) && !CATEGORIES_CONNUES.has(x)).sort()) {
    const stem = declares.get(c) ?? "";
    if (!stems.includes(stem)) stems.push(stem);
  }
  const blocs: string[] = [];
  for (const s of stems) {
    const b = await chargerFragment(s);
    if (b) blocs.push(b);
  }
  return blocs.length > 0 ? blocs.join("\n\n") : null;
}

/** Stems des `.md` de `apps/core/systems/` (hors `_…`), triés. */
export async function listKnownCategories(): Promise<string[]> {
  const dossier = reglages.dossierPrompts();
  if (!(await estDossier(dossier))) return [];
  let noms: string[];
  try {
    noms = await readdir(dossier);
  } catch (e) {
    if (!isErrno(e, "ENOENT")) warnThrottled("[prompts] fragments listing", e);
    return [];
  }
  return noms
    .filter((n) => n.endsWith(".md"))
    .map((n) => path.posix.join(dossier, n))
    .sort(comparerChemins)
    .map(stemDe)
    .filter((s) => !s.startsWith("_"));
}
