// SPDX-License-Identifier: MIT
/** apps/core/src/prompts/system.ts — single system message (base, runtime header, read-only, memory, skills) and capability fragments by active tools; port of llm_core/_system_prompts.py. */
import { readdir, stat } from "node:fs/promises";
import path from "node:path";

import { bestEffort, isErrno, safeSlice, warnThrottled } from "@elpis/common";
import { config, promptFolders, promptSource } from "@elpis/config";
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
const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const SKILLS_HEADER =
  "# Skills\n\n" +
  "Known procedures (name — description). When one fits the task, load it with " +
  "`skill_get(name)` BEFORE acting and follow it; never rebuild one from memory. " +
  'A skill marked "files" ships scripts or references kept outside `/work`: read one with ' +
  "`skill_read_file(name, path)`, run a script with `skill_run_script(name, script, args)` " +
  "(it runs from `/work`: pass your files as you see them there).";

/** Fallback when `apps/core/systems/PLAN_MODE.md` is missing (partial deployment). */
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

const settings = {
  shippedFolder: (): string => promptFolders(config).shipped,
  overridesFolder: (): string => promptFolders(config).overrides,
  manifestFragments: manifestFragments,
};

/** `_SYSTEM_P_DIR`: folder of the system prompts (`<repo>/apps/core/systems`), for the admin and other readers. */
export function systemPromptsDir(): string {
  return settings.shippedFolder();
}

/** Folder of the prompts edited from the console (`<data>/user_db/systems`). */
export function promptOverridesDir(): string {
  return settings.overridesFolder();
}

/** File a shipped prompt is read from: its console override when there is one. */
export function promptFile(stem: string): string {
  const folders = { shipped: settings.shippedFolder(), overrides: settings.overridesFolder() };
  return promptSource(path.posix.join(folders.shipped, `${stem}.md`), folders);
}

/** Test helper: prompt folders and fragments declared by the manifest; returns the function that restores the real ones. */
export function setPromptSettingsForTests(replacement: Partial<typeof settings>): () => void {
  const previous = { ...settings };
  Object.assign(settings, replacement);
  fragmentCache.clear();
  return () => {
    Object.assign(settings, previous);
    fragmentCache.clear();
  };
}

/** `CTX.override(key, fallback)`, the fallback on error. */
function override(key: TextPath, fallback: string): string {
  return bestEffort("[prompts] context override", () => CTX.override(key, fallback)) ?? fallback;
}

// ── Skills block ─────────────────────────────────────────────────────────

/** One line of at most `max` characters: a name, domain or description cannot add a line to the prompt. */
const oneLine = (t: string, max: number): string => safeSlice(t.replace(/\s+/gu, " ").trim(), 0, max);

/** Largest `x` in `[0, high]` for which `fits(x)` holds (`fits` holds up to a point, then never). */
function largest(fits: (x: number) => boolean, high: number): number {
  let low = 0;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fits(middle)) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** `## Index` by domain within `budget` characters (0: no limit): descriptions shortened evenly, then dropped, then the last names replaced by a count. */
function indexSkills(skills: readonly SkillSpec[], budget: number): string {
  const roots = skills.filter((s) => s.depth === 0);
  const parents = new Set(skills.map((s) => s.parentId));
  const descriptions = roots.map((s) => oneLine(s.description, 1024));
  const render = (cap: number, n = roots.length): string => {
    const lines = ["## Index"];
    let domain: string | null = null;
    roots.slice(0, n).forEach((s, i) => {
      if (s.domain !== domain) lines.push(`\n### ${oneLine(s.domain, 64) || "General"}`);
      domain = s.domain;
      const d = descriptions[i] ?? "";
      const text = d.length > cap ? `${safeSlice(d, 0, cap - 1).trimEnd()}…` : d;
      const mark = parents.has(s.id) ? " · sub-skills" : s.files.length > 0 ? " · files" : "";
      lines.push(`- **${oneLine(s.name, 64)}**${text && cap > 0 ? ` — ${text}` : ""}${mark}`);
    });
    if (n < roots.length) lines.push(`\n_(+${roots.length - n} more: \`skill_get(name)\` loads any skill)_`);
    return lines.join("\n");
  };
  const max = Math.max(0, ...descriptions.map((d) => d.length));
  const fits = (text: string): boolean => !budget || text.length <= budget;
  if (fits(render(max))) return render(max);
  const cap = largest((c) => fits(render(c)), max);
  if (cap >= 24) return render(cap);
  if (fits(render(0))) return render(0);
  return render(
    0,
    largest((n) => fits(render(0, n)), roots.length),
  );
}

/** Bodies of the attached skills (name or id), then the sub-skills of the attached packages, under `budget` characters: the first one cut when it alone exceeds it, those left out named. */
function attachedBodies(
  skills: readonly SkillSpec[],
  attached: readonly unknown[],
  budget: number,
): string | null {
  const byKey = new Map<string, SkillSpec>();
  for (const s of skills) byKey.set(s.name, s);
  for (const s of skills) byKey.set(s.id, s);
  const pinned = attached.flatMap((name) => {
    const sp = typeof name === "string" ? byKey.get(name.trim()) : undefined;
    return sp === undefined ? [] : [sp];
  });
  const chosen = new Set([
    ...pinned,
    ...pinned.flatMap((p) => skills.filter((s) => s.id.startsWith(`${p.id}/`))),
  ]);
  const blocks: string[] = [];
  const omitted: string[] = [];
  let used = 0;
  for (const s of chosen) {
    let block = `## Attached procedure: ${s.id}\n${s.body.trim()}`;
    if (budget && blocks.length > 0 && used + block.length > budget) {
      omitted.push(s.id);
      continue;
    }
    if (budget && block.length > budget)
      block = `${safeSlice(block, 0, budget).trimEnd()}\n\n…[procedure truncated]`;
    blocks.push(block);
    used += block.length;
  }
  if (omitted.length > 0)
    blocks.push(`_(Not attached for lack of room: ${omitted.join(", ")}; load them with \`skill_get\`.)_`);
  return blocks.length > 0 ? blocks.join("\n\n") : null;
}

/** Skills block of a conversation, routine or sub-agent: header, index, then the attached bodies; turn markers made inert; `null` without any visible skill. */
export async function buildSkillsBlock(
  uid: number | null,
  attached: readonly unknown[] = [],
): Promise<string | null> {
  let skills: SkillSpec[];
  try {
    skills = await discoverSkills(await userSkillsDir(uid), { includeLearned: false });
  } catch (e) {
    log().warn(`discover failed: ${errorText(e)}`);
    return null;
  }
  if (skills.length === 0) return null;
  const parts = [override("skills.header", SKILLS_HEADER), indexSkills(skills, config.SKILLS_INDEX_BUDGET)];
  const bodies = attachedBodies(skills, attached, config.SKILLS_CHAR_BUDGET);
  if (bodies) parts.push(bodies);
  return neutraliserMarqueursTour(parts.join("\n\n"));
}

// ── Assembly ─────────────────────────────────────────────────────────────

export interface SystemInputs {
  customSys: string | null;
  /** Ignored (no "Tool Protocols" block), kept for the callers. */
  activeMcpServers?: unknown;
  userId?: number | null;
  pinnedSkills?: readonly unknown[] | null;
  memoryBlock?: string | null;
  today?: string | null;
  planMode?: boolean;
  modelLabel?: string | null;
  /** English name of the interface's language. */
  language?: string | null;
}

interface SystemMessage {
  role: "system";
  content: string;
}

/** A single system message, blocks in a fixed order (the variable ones last for the prefix cache), turn markers made inert in memory and skills (written by tools); empty when there is nothing. */
export async function assembleSystemMessages(e: SystemInputs): Promise<SystemMessage[]> {
  const parts: string[] = [];
  const custom = (e.customSys || "").trim();
  if (custom) parts.push(custom);
  const runtime: string[] = [];
  const day = (e.today || "").trim();
  if (day) runtime.push(`Today's date: ${day}.`);
  const model = (e.modelLabel || "").trim();
  if (model) runtime.push(`Backing model: ${model}.`);
  if (e.language) runtime.push(`Interface language: ${e.language}.`);
  if (runtime.length > 0) parts.push(runtime.join("\n"));
  if (e.planMode) parts.push((await loadFragment("PLAN_MODE")) || PLAN_MODE_BLOCK);
  const memory = neutraliserMarqueursTour((e.memoryBlock || "").trim());
  if (memory) parts.push(memory);
  const skills = await buildSkillsBlock(e.userId ?? null, e.pinnedSkills ?? []);
  if (skills) parts.push(skills);
  if (parts.length === 0) return [];
  return [{ role: "system", content: parts.join(override("assembly.separator", "\n\n---\n\n")) }];
}

/** The assembled prompt as one text (inspection). */
export async function preview(e: SystemInputs): Promise<string> {
  return (await assembleSystemMessages(e)).map((m) => m.content).join(`\n\n${"=".repeat(60)}\n\n`);
}

// ── Capability fragments ─────────────────────────────────────────────────

const ACTION_CATEGORIES: ReadonlySet<string> = new Set(["fs", "shell", "git", "desktop", "browser"]);
const FILE_CATEGORIES: ReadonlySet<string> = new Set(["fs", "shell", "git"]);
const ACTION_FRAGMENTS: readonly [ReadonlySet<string>, string][] = [
  [FILE_CATEGORIES, "FRAGMENT_CODE"],
  [new Set(["desktop"]), "FRAGMENT_AUTOMATION"],
  [new Set(["browser"]), "FRAGMENT_WEB"],
];
const CONTENT_FRAGMENTS: readonly [ReadonlySet<string>, string][] = [
  [new Set(["chart"]), "FRAGMENT_CHART"],
  [new Set(["office"]), "FRAGMENT_OFFICE"],
  [new Set(["memory"]), "FRAGMENT_MEMORY"],
];
/** Fragments that require ALL their categories (guidance that cites another family's tools). */
const JOINT_FRAGMENTS: readonly [ReadonlySet<string>, string][] = [
  [new Set(["office", "chart"]), "FRAGMENT_OFFICE_CHART"],
];
const KNOWN_CATEGORIES: ReadonlySet<string> = new Set([
  ...ACTION_CATEGORIES,
  ...CONTENT_FRAGMENTS.flatMap(([d]) => [...d]),
]);

const fragmentCache = new Map<string, [number, string]>();

/** `apps/core/systems/<stem>.md` (or its console version) trimmed, cached by mtime; `""` when missing or unreadable. */
async function loadFragment(stem: string): Promise<string> {
  const p = promptFile(stem);
  let mtime: number;
  try {
    mtime = (await stat(p)).mtimeMs;
  } catch (e) {
    if (!isErrno(e, "ENOENT")) warnThrottled("[prompts] fragment stat", e);
    return "";
  }
  const cache = fragmentCache.get(p);
  if (cache !== undefined && cache[0] === mtime) return cache[1];
  let text = "";
  try {
    text = (await readTextLf(p)).trim();
  } catch (e) {
    if (!estErreurOs(e)) throw e;
    warnThrottled("[prompts] fragment read", e);
  }
  fragmentCache.set(p, [mtime, text]);
  return text;
}

/** Persona of a `task` sub-agent (replaces the base). */
export function loadAgentPersona(stem: string): Promise<string> {
  return loadFragment(stem);
}

/** `{category: stem}` declared by the built-in manifest entries (`x-elpis.prompt_fragments`); empty without declaration. */
function manifestFragments(): Map<string, string> {
  const out = new Map<string, string>();
  try {
    for (const e of chargerManifeste().builtins())
      for (const [k, raw] of Object.entries(e.prompt_fragments)) {
        const stem = (raw || "").trim();
        if (!stem || stem.includes("/") || stem.includes("\\") || stem.includes("..")) continue;
        const key = k.trim().toLowerCase();
        out.set(Object.hasOwn(FAMILY_CATEGORY, key) ? (FAMILY_CATEGORY[key] ?? key) : key, stem);
      }
  } catch (e) {
    warnThrottled("[prompts] manifest fragments", e);
    return new Map();
  }
  return out;
}

function normalizeCategories(active: Iterable<string>): Set<string> {
  const out = new Set<string>();
  for (const c of active) {
    const s = c.trim();
    if (s) out.add(s.toLowerCase());
  }
  return out;
}

/** True when the sandbox runtime context (files, shell, git) matters this turn. */
export function capabilityWantsRuntimeContext(active: Iterable<string>): boolean {
  return [...normalizeCategories(active)].some((c) => FILE_CATEGORIES.has(c));
}

/** Active fragments: action tier (FRAGMENT_TOOLS + specialised), content tier, then unknown declared categories; `null` when none. */
export async function buildCapabilityBlock(active: Iterable<string>): Promise<string | null> {
  const cats = normalizeCategories(active);
  const stems: string[] = [];
  const declared = settings.manifestFragments();
  const pick = (trigger: ReadonlySet<string>, fallback: string): void => {
    const common = [...cats].filter((c) => trigger.has(c)).sort();
    if (common.length === 0) return;
    const declaredCategory = common.find((c) => declared.has(c));
    const stem = declaredCategory === undefined ? fallback : (declared.get(declaredCategory) ?? fallback);
    if (!stems.includes(stem)) stems.push(stem);
  };
  if ([...cats].some((c) => ACTION_CATEGORIES.has(c))) {
    stems.push("FRAGMENT_TOOLS");
    for (const [trigger, stem] of ACTION_FRAGMENTS) pick(trigger, stem);
  }
  for (const [trigger, stem] of CONTENT_FRAGMENTS) pick(trigger, stem);
  for (const [all, stem] of JOINT_FRAGMENTS)
    if ([...all].every((c) => cats.has(c)) && !stems.includes(stem)) stems.push(stem);
  for (const c of [...cats].filter((x) => declared.has(x) && !KNOWN_CATEGORIES.has(x)).sort()) {
    const stem = declared.get(c) ?? "";
    if (!stems.includes(stem)) stems.push(stem);
  }
  const blocks: string[] = [];
  for (const s of stems) {
    const b = await loadFragment(s);
    if (b) blocks.push(b);
  }
  return blocks.length > 0 ? blocks.join("\n\n") : null;
}

/** Stems of the `.md` files of `apps/core/systems/` (except `_…`), sorted. */
export async function listKnownCategories(): Promise<string[]> {
  const dir = settings.shippedFolder();
  if (!(await estDossier(dir))) return [];
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (e) {
    if (!isErrno(e, "ENOENT")) warnThrottled("[prompts] fragments listing", e);
    return [];
  }
  return names
    .filter((n) => n.endsWith(".md"))
    .map((n) => path.posix.join(dir, n))
    .sort(comparerChemins)
    .map(stemDe)
    .filter((s) => !s.startsWith("_"));
}
