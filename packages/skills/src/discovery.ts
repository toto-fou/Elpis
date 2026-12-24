// SPDX-License-Identifier: MIT
/** packages/skills/src/discovery.ts — skill discovery shared by the core and the tool host (llm_core/skills.py): roots, write lock, loading of folders and `.md` files, cached scan, merge by id, slug. */
import { readFile } from "node:fs/promises";
import path from "node:path";

import { realpathLenient, trimChars } from "@elpis/common";
import { config } from "@elpis/config";
import { journal } from "@elpis/http";

import {
  ancetres,
  estDossier,
  estErreurOs,
  estFichier,
  estSous,
  nomDe,
  partiesRelatives,
  rglob,
  rglobTrie,
  stemDe,
  suffixeDe,
} from "./chemins";
import { splitFrontmatter, strFrontmatter, veriteFrontmatter } from "./frontmatter";
import type { Frontmatter } from "./frontmatter";
import { validateFrontmatter } from "./validation";
import { cheminVerrouSkills, VerrouEcritureSkills } from "./verrou";

const log = (): ReturnType<typeof journal> => journal("skills");
const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const DECODER = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** `Path.read_text(encoding="utf-8")`: strict UTF-8, line ends brought to `\n`. */
async function readText(filePath: string): Promise<string> {
  return DECODER.decode(await readFile(filePath)).replace(/\r\n?/g, "\n");
}

/** `a or b` on a frontmatter value. */
function orElse(a: unknown, b: unknown): unknown {
  return veriteFrontmatter(a) ? a : b;
}

/** `str(x or "").strip()`. */
function fmText(v: unknown): string {
  return strFrontmatter(orElse(v, "")).trim();
}

// ── Racines ───────────────────────────────────────────────────────────────

/** Instance library written by the administrators (`APP_SKILLS_DIR`, else `config.SKILLS_DIR`) in physical form, so writes joined under it land where discovery scans; `learned/` inside it. */
export function globalSkillsRoot(): string {
  return realpathLenient((process.env["APP_SKILLS_DIR"] ?? "").trim() || config.SKILLS_DIR);
}

/** Read-only library shipped with the application (`APP_SHIPPED_SKILLS_DIR`, else `<root>/apps/core/skills`). */
export function shippedSkillsRoot(): string {
  const override = (process.env["APP_SHIPPED_SKILLS_DIR"] ?? "").trim();
  return override || path.posix.join(config.PROJECT_ROOT, "apps/core/skills");
}

/** Admin curation area: drafts not injected before promotion. */
export function learnedSkillsRoot(): string {
  return `${globalSkillsRoot()}/learned`;
}

/** Lock of the mutations (`_write_lock`): the routes hold it around "check + write". */
export const writeLock = new VerrouEcritureSkills(() => cheminVerrouSkills(globalSkillsRoot));

/** `with _write_lock:`; reentrant (the writers take it again). */
export function withWriteLock<T>(f: () => Promise<T>): Promise<T> {
  return writeLock.avec(f);
}

// ── Model ────────────────────────────────────────────────────────────────

/** A procedure loaded from a `.md` (legacy) or a `<name>/SKILL.md` folder (Agent Skill). */
export class SkillSpec {
  name: string;
  description = "";
  body = "";
  tags: string[] = [];
  /** `global`, `learned` or `user`. */
  source = "global";
  domain = "";
  path: string | null = null;
  skillDir: string | null = null;
  files: string[] = [];
  license = "";
  compatibility = "";
  metadata: Frontmatter = new Map();
  allowedTools = "";
  /** Global skills only: `shipped`, `modified` (instance copy over a shipped skill) or `instance`. */
  origin: "" | "shipped" | "modified" | "instance" = "";
  /** Chain of names from the root (`pkg/child`), `name` at level 0. */
  id = "";
  parentId: string | null = null;
  depth = 0;

  constructor(fields: Partial<SkillSpec> & { name: string }) {
    this.name = fields.name;
    Object.assign(this, fields);
  }

  get isFolder(): boolean {
    return this.skillDir !== null;
  }
}

// ── Chargement ───────────────────────────────────────────────────────────

/** `_is_skill_file`: `.md` except README, _TEMPLATE, `_…` and hidden ones. */
function isSkillFile(p: string): boolean {
  if (suffixeDe(p).toLowerCase() !== ".md") return false;
  const stem = stemDe(p);
  if (stem.toLowerCase() === "readme" || stem.toLowerCase() === "_template") return false;
  return !stem.startsWith("_") && !stem.startsWith(".");
}

/** Domain = first subfolder under `root`; `""` at the root. */
function domainOfPath(p: string, root: string): string {
  const rel = partiesRelatives(p, root);
  return rel !== null && rel.length > 1 ? (rel[0] ?? "") : "";
}

/** `_parse_tags`: list or CSV into a list of non-empty texts. */
export function parseTags(raw: unknown): string[] {
  if (typeof raw === "string")
    return raw
      .split(",")
      .map((x) => x.trim())
      .filter((t) => t);
  if (Array.isArray(raw)) return raw.map((t) => strFrontmatter(t).trim()).filter((t) => t);
  return [];
}

async function loadFile(p: string, source: string, domain = ""): Promise<SkillSpec | null> {
  let content: string;
  try {
    content = await readText(p);
  } catch (e) {
    log().debug(`read échoué pour ${p} : ${errorText(e)}`);
    return null;
  }
  const [fm, raw] = splitFrontmatter(content);
  const body = raw.trim();
  if (!body) {
    log().debug(`corps vide pour ${nomDe(p)}`);
    return null;
  }
  const name = strFrontmatter(orElse(fm.get("name"), stemDe(p))).trim();
  if (!name) return null;
  return new SkillSpec({
    name,
    description: fmText(fm.get("description")),
    body,
    tags: parseTags(fm.get("tags")),
    source,
    domain: strFrontmatter(orElse(fm.get("domain"), orElse(domain, ""))).trim(),
    path: p,
  });
}

/** `_load_spec_from_dir`: `name` = folder name; bundled files without those of sub-skills. */
async function loadFolder(d: string, source: string, domain = ""): Promise<SkillSpec | null> {
  const skillmd = `${d}/SKILL.md`;
  let content: string;
  try {
    content = await readText(skillmd);
  } catch (e) {
    log().debug(`read échoué pour ${skillmd} : ${errorText(e)}`);
    return null;
  }
  const [fm, raw] = splitFrontmatter(content);
  const name = nomDe(d).trim();
  if (!name) return null;
  const md = fm.get("metadata");
  const files: string[] = [];
  try {
    const realDir = realpathLenient(d);
    const children = (await rglob(d, (n) => n === "SKILL.md"))
      .map((p) => path.posix.dirname(p))
      .filter((p) => realpathLenient(p) !== realDir);
    for (const f of await rglobTrie(d, () => true)) {
      if (!(await estFichier(f)) || nomDe(f) === "SKILL.md") continue;
      const rel = partiesRelatives(f, d) ?? [];
      if (rel.some((x) => x.startsWith("."))) continue;
      if (children.some((c) => estSous(f, c))) continue;
      files.push(rel.join("/"));
    }
  } catch (e) {
    if (!estErreurOs(e)) throw e;
  }
  try {
    const errs = validateFrontmatter(new Map([...fm, ["name", name]]), { dirName: name });
    if (errs.length > 0) log().warn(`${skillmd} non conforme (gardé) : ${errs.join("; ")}`);
  } catch (e) {
    log().debug(`validation de ${skillmd} impossible : ${errorText(e)}`);
  }
  return new SkillSpec({
    name,
    description: fmText(fm.get("description")),
    body: raw.trim(),
    tags: parseTags(fm.get("tags")),
    source,
    domain: strFrontmatter(orElse(fm.get("domain"), orElse(domain, ""))).trim(),
    path: skillmd,
    skillDir: d,
    files,
    license: fmText(fm.get("license")),
    compatibility: fmText(fm.get("compatibility")),
    metadata: md instanceof Map ? new Map(md) : new Map(),
    allowedTools: strFrontmatter(orElse(fm.get("allowed-tools"), orElse(fm.get("allowed_tools"), ""))).trim(),
  });
}

/** TTL of the scan cache: only covers mutations by other processes (the writers invalidate it). */
export const SCAN_CACHE_TTL_S = 15.0;
const scanCache = new Map<string, { t: number; specs: SkillSpec[] }>();

/** Call after any mutation of a store (the writers of the module do). */
export function invalidateSkillsScanCache(): void {
  scanCache.clear();
}

/** Under the write lock, the disk (other processes may have changed it); else the cache. */
export async function scanTree(
  root: string,
  source: string,
  excluded: readonly string[] = [],
): Promise<SkillSpec[]> {
  if (writeLock.tenuIci()) return scanTreeUncached(root, source, excluded);
  const key = JSON.stringify([root, source, excluded]);
  const now = performance.now() / 1000;
  const hit = scanCache.get(key);
  if (hit !== undefined && now - hit.t < SCAN_CACHE_TTL_S) return [...hit.specs];
  const specs = await scanTreeUncached(root, source, excluded);
  if (scanCache.size > 32)
    for (const [k, v] of scanCache) if (now - v.t >= SCAN_CACHE_TTL_S) scanCache.delete(k);
  scanCache.set(key, { t: now, specs });
  return [...specs];
}

/** Recursive scan with no global failure: skill folders, then legacy `.md` outside folders, then hierarchy. */
async function scanTreeUncached(
  root: string,
  source: string,
  excluded: readonly string[],
): Promise<SkillSpec[]> {
  if (!(await estDossier(root))) return [];
  const realRoot = realpathLenient(root);
  const specs: SkillSpec[] = [];
  const skillDirs = new Set<string>();
  for (const skillmd of await rglobTrie(root, (n) => n === "SKILL.md")) {
    const d = path.posix.dirname(skillmd);
    if (realpathLenient(d) === realRoot) continue;
    const rel = partiesRelatives(d, root) ?? [];
    if (rel.length > 0 && excluded.includes(rel[0] ?? "")) continue;
    if (rel.some((x) => x.startsWith(".") || x.startsWith("_"))) continue;
    try {
      const spec = await loadFolder(d, source, domainOfPath(d, root));
      if (spec !== null) {
        specs.push(spec);
        skillDirs.add(realpathLenient(d));
      }
    } catch (e) {
      log().warn(`parse error (dir) ${d}: ${errorText(e)}`);
    }
  }
  for (const entry of await rglobTrie(root, (n) => n.endsWith(".md"))) {
    if (nomDe(entry) === "SKILL.md") continue;
    const rel = partiesRelatives(entry, root) ?? [];
    if (rel.length > 0 && excluded.includes(rel[0] ?? "")) continue;
    if (skillDirs.size > 0 && ancetres(realpathLenient(entry)).some((a) => skillDirs.has(a))) continue;
    if (!isSkillFile(entry)) continue;
    try {
      const spec = await loadFile(entry, source, domainOfPath(entry, root));
      if (spec !== null) specs.push(spec);
    } catch (e) {
      log().warn(`parse error ${nomDe(entry)}: ${errorText(e)}`);
    }
  }
  const byDir = new Map<string, SkillSpec>();
  for (const s of specs) if (s.skillDir !== null) byDir.set(realpathLenient(s.skillDir), s);
  const assign = (spec: SkillSpec): void => {
    if (spec.id) return;
    const parent = ancetres(realpathLenient(spec.skillDir ?? "")).find((a) => byDir.has(a));
    const parentSpec = parent === undefined ? undefined : byDir.get(parent);
    if (parentSpec === undefined) {
      [spec.parentId, spec.id, spec.depth] = [null, spec.name, 0];
      return;
    }
    assign(parentSpec);
    [spec.parentId, spec.id, spec.depth] = [
      parentSpec.id,
      `${parentSpec.id}/${spec.name}`,
      parentSpec.depth + 1,
    ];
    if (spec.depth > 2) log().warn(`sous-skill au-delà de 3 niveaux (depth=${spec.depth}): ${spec.id}`);
  };
  for (const spec of specs) if (spec.skillDir !== null) assign(spec);
  for (const spec of specs) if (!spec.id) [spec.parentId, spec.id, spec.depth] = [null, spec.name, 0];
  return specs;
}

/** Shipped skills overlaid by the instance library (a shipped skill whose id the instance has is left out), each with its origin. */
async function globalSkills(): Promise<SkillSpec[]> {
  const shipped = await scanTree(shippedSkillsRoot(), "global");
  const instance = await scanTree(globalSkillsRoot(), "global", ["learned"]);
  const shippedIds = new Set(shipped.map((s) => s.id));
  const instanceIds = new Set(instance.map((s) => s.id));
  return [
    ...shipped.filter((s) => !instanceIds.has(s.id)).map((s) => new SkillSpec({ ...s, origin: "shipped" })),
    ...instance.map((s) => new SkillSpec({ ...s, origin: shippedIds.has(s.id) ? "modified" : "instance" })),
  ];
}

/** All skills, merged by id (user > learned > global), sorted by (domain, id). */
export async function discoverSkills(
  userSkillsDir: string | null = null,
  options: { includeLearned?: boolean } = {},
): Promise<SkillSpec[]> {
  const byId = new Map<string, SkillSpec>();
  for (const s of await globalSkills()) byId.set(s.id, s);
  if (options.includeLearned ?? true)
    for (const s of await scanTree(learnedSkillsRoot(), "learned")) byId.set(s.id, s);
  if (userSkillsDir !== null) for (const s of await scanTree(userSkillsDir, "user")) byId.set(s.id, s);
  return [...byId.values()].sort((a, b) =>
    a.domain !== b.domain ? (a.domain < b.domain ? -1 : 1) : a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
}

/** Actual inventory of ONE source, without merge, sorted by (domain, name). */
export async function discoverSkillsBySource(
  source: string,
  userSkillsDir: string | null = null,
): Promise<SkillSpec[]> {
  let specs: SkillSpec[];
  if (source === "global") specs = await globalSkills();
  else if (source === "learned") specs = await scanTree(learnedSkillsRoot(), "learned");
  else if (source === "user") specs = userSkillsDir !== null ? await scanTree(userSkillsDir, "user") : [];
  else throw new Error(`source invalide : ${JSON.stringify(source)}`);
  return specs.sort((a, b) =>
    a.domain !== b.domain ? (a.domain < b.domain ? -1 : 1) : a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
}

/** Safe slug for a folder or file name. */
export function slugifyName(name: string | null | undefined): string {
  const s = (name || "")
    .normalize("NFKD")
    .trim()
    .toLowerCase()
    .replaceAll(" ", "-")
    .replace(/[^a-z0-9_-]+/g, "")
    .replace(/-{2,}/g, "-");
  return trimChars(s, "-_");
}
