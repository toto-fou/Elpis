// SPDX-License-Identifier: MIT
/** apps/core/src/tools/categories.ts — registry of the MCP tool categories, built from the live list (`list_tools`) and published on disk for the admin. */
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { estDict, expandHome, safeSlice, warnThrottled, decimalFromText, nowSeconds } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { inUserDb, readJsonFile } from "@elpis/config";
import { load as loadManifest } from "@elpis/mcp";

import { APPROVAL_RULES } from "@elpis/contracts";
import { z } from "zod";

import type { CoreModule } from "../core-module";
import { journal } from "../journal";
import { parseCategoryRegistry } from "./category-registry-schema";
import type {
  CategoryDescriptor,
  CategoryRegistry,
  ToolAnnotations,
  ToolPolicy,
} from "./category-registry-schema";
import { installerManifesteMcp, manifesteMcp } from "./ports";
import { readToolDescriptors, toolAnnotationsOf, toolMeta, toolText } from "./tool-descriptor-schema";
import type { ToolDescriptor } from "./tool-descriptor-schema";

/** What the panel shows of a tool; an absent field is one the tool does not declare. */
type ToolInfo = { name: string; title?: string; read_only?: boolean; description?: string };

const log = journal("MCP_CATEGORIES");

const STATIC_DISPLAY: Readonly<Record<string, Readonly<Dict>>> = {
  fs: { label: "Files", icon: "ph-folder", color: "orange", hidden: false },
  shell: { label: "Terminal", icon: "ph-terminal-window", color: "slate", hidden: false },
  git: { label: "Git", icon: "ph-git-branch", color: "slate", hidden: false },
  chart: { label: "Charts", icon: "ph-chart-bar", color: "emerald", hidden: false },
  office: { label: "Office documents", icon: "ph-file-doc", color: "sky", hidden: false },
  memory: { label: "Memory", icon: "ph-brain", color: "amber", hidden: false },
  browser: { label: "Browser", icon: "ph-globe", color: "sky", hidden: false },
  desktop: { label: "Screen control", icon: "ph-desktop", color: "teal", hidden: false },
  task: { label: "Tasks", icon: "ph-list-checks", color: "emerald", hidden: true },
};
const GENERIC_DISPLAY = { icon: "ph-package", color: "slate", hidden: false } as const;
const DISK_TTL_SEC = 5;

/** `s` with each run of white space (Unicode White_Space) as one space, cut at `n` UTF-16 units (never inside a surrogate pair). */
function summarize(s: string, n: number): string {
  return safeSlice(
    s
      .split(/\p{White_Space}+/u)
      .filter((part) => part !== "")
      .join(" "),
    0,
    n,
  );
}

let cachePath = expandHome(
  process.env["TOOL_CATEGORIES_CACHE_PATH"] || inUserDb(".tool_categories_cache.json"),
);
let registry: CategoryRegistry | null = null;
const sources = new Map<string, CategoryRegistry>();
let disk: { at: number; reg: CategoryRegistry | null } = { at: 0, reg: null };

function emptyRegistry(): CategoryRegistry {
  return { descriptors: {}, tool_to_category: {}, tool_descriptions: {}, tool_policy: {}, source: "empty" };
}

/** Registry, sources and cache reset (tests); `cachePath` redirects the shared file. */
export function resetRegistry(options: { cachePath?: string } = {}): void {
  registry = null;
  sources.clear();
  disk = { at: 0, reg: null };
  if (options.cachePath !== undefined) cachePath = options.cachePath;
}

export function categoriesCachePath(): string {
  return cachePath;
}

/** Publishes the registry for the processes that have not connected the pool (the admin): temporary file of this process, then rename. */
function writeCache(reg: CategoryRegistry): void {
  try {
    mkdirSync(path.dirname(cachePath), { recursive: true });
    const tmp = `${cachePath}.${process.pid}.tmp`;
    try {
      writeFileSync(tmp, JSON.stringify(reg), "utf8");
      renameSync(tmp, cachePath);
    } finally {
      removeQuietly(tmp);
    }
  } catch (e) {
    log.debug({ err: e }, "cache write skipped");
  }
}

/** `unlink()` whose OSError is ignored, as when cleaning up the temporary file. */
function removeQuietly(file: string): void {
  try {
    rmSync(file, { force: true });
  } catch (e) {
    warnThrottled("[tools] temporary file removal failed", e);
  }
}

function readCache(): CategoryRegistry | null {
  try {
    return parseCategoryRegistry(readJsonFile(cachePath));
  } catch (e) {
    log.debug({ err: e }, "cache read skipped");
    return null;
  }
}

/** Category of a tool and the display descriptor it ships (`_meta.category`: a name, or an object with a name). */
export function extractCategory(tool: ToolDescriptor): [string, Dict | null] | [null, null] {
  const cat = toolMeta(tool)?.["category"];
  if (estDict(cat) && typeof cat["name"] === "string" && cat["name"] !== "")
    return [cat["name"].trim().toLowerCase(), cat];
  if (typeof cat === "string" && cat.trim()) return [cat.trim().toLowerCase(), null];
  return [null, null];
}

/** A flag a server declares: a JSON boolean; anything else is not a flag. */
function declaredFlag(v: unknown): boolean | undefined {
  return typeof v === "boolean" ? v : undefined;
}

/** A policy flag; one that is no flag takes the restrictive value, with one throttled warning naming the key. */
function policyFlag(key: string, v: unknown, restrictive: boolean): boolean {
  const flag = declaredFlag(v);
  if (flag !== undefined) return flag;
  warnThrottled("[tools] tool policy flag is not a boolean", new Error(`key '${key}' takes ${restrictive}`));
  return restrictive;
}

/** Readable title and read-only declared in `annotations` (MCP spec); `{}` when none. */
export function extractAnnotations(tool: ToolDescriptor): ToolAnnotations {
  const ann = toolAnnotationsOf(tool) ?? {};
  const out: ToolAnnotations = {};
  const title = ann["title"];
  if (typeof title === "string" && title !== "") out.title = summarize(title, 80);
  const declared = ann["readOnlyHint"];
  if (declared !== undefined && declared !== null) {
    const flag = declaredFlag(declared);
    if (flag === undefined)
      warnThrottled(
        "[tools] a readOnlyHint is not a boolean, the tool is not read-only",
        new Error("readOnlyHint"),
      );
    out.read_only = flag ?? false;
  }
  return out;
}

/** The policy a key and its value stand for; empty when the value does not read (the key is then ignored). */
function normalizePolicy(key: keyof ToolPolicy, v: unknown): ToolPolicy {
  switch (key) {
    case "timeout_s": {
      const s = typeof v === "number" ? v : typeof v === "string" ? decimalFromText(v) : undefined;
      return s !== undefined && Number.isFinite(s) && s > 0 ? { timeout_s: s } : {};
    }
    case "serial":
      return { serial: policyFlag(key, v, true) };
    case "replay_safe":
      return { replay_safe: policyFlag(key, v, false) };
    case "prune":
      return typeof v === "string" ? { prune: v.trim().toLowerCase() } : {};
    case "deny_for": {
      const roles = (Array.isArray(v) ? v : [v])
        .filter((x): x is string => typeof x === "string" && x.trim() !== "")
        .map((x) => x.trim().toLowerCase());
      return { deny_for: [...new Set(roles)].sort() };
    }
  }
}

const POLICY_KEYS = ["timeout_s", "serial", "replay_safe", "prune", "deny_for"] as const;

/** `_meta.policy` declared by the server (timeout, serial, replay, pruning, excluded roles), unknown keys ignored. */
export function extractPolicy(tool: ToolDescriptor): ToolPolicy {
  const meta = toolMeta(tool);
  if (meta === null) return {};
  const pol = meta["policy"];
  if (!estDict(pol)) return {};
  let out: ToolPolicy = {};
  for (const key of POLICY_KEYS) {
    const v = pol[key];
    if (v === null || v === undefined) continue;
    out = { ...out, ...normalizePolicy(key, v) };
  }
  return out;
}

/** A call that waits for the user's approval under `rule` (an unknown rule is `mcp_destructive`); with `when`, only if each named argument holds one of its values. */
const confirmationSchema = z.object({
  rule: z.enum(APPROVAL_RULES).catch((ctx) => {
    warnThrottled(
      "[tools] unknown approval rule",
      new Error(`${String(ctx.value)} asks under mcp_destructive`),
    );
    return "mcp_destructive";
  }),
  when: z.record(z.string(), z.array(z.string())).optional(),
});
export type Confirmation = z.output<typeof confirmationSchema>;

/** `_meta.policy.confirm` of a tool; without it, an explicit `destructiveHint: true` of a third-party server asks under `mcp_destructive` (Elpis' own tools act in the sandbox unless their policy says otherwise); null: nothing to approve. An unreadable `confirm` asks too, with one throttled warning. */
export function extractConfirm(tool: ToolDescriptor, thirdParty: boolean): Confirmation | null {
  const pol = toolMeta(tool)?.["policy"];
  const v = estDict(pol) ? pol["confirm"] : undefined;
  if (v === undefined || v === null)
    return thirdParty && toolAnnotationsOf(tool)?.["destructiveHint"] === true
      ? { rule: "mcp_destructive" }
      : null;
  const r = confirmationSchema.safeParse(v);
  if (r.success) return r.data;
  warnThrottled(
    "[tools] tool policy 'confirm' unreadable",
    new Error(`'${tool.name}' asks under mcp_destructive`),
  );
  return { rule: "mcp_destructive" };
}

/** A label, icon or colour a category ships: text, or the default when it is none (an empty text is kept). */
function displayText(v: unknown, fallback: string): string {
  return typeof v === "string" ? v : fallback;
}

/** Canonical descriptor of a category: shipped, else static table, else generic; `tools` left to fill. */
export function normalizeDescriptor(name: string, shipped: Dict | null | undefined): CategoryDescriptor {
  const s = shipped ?? {};
  const fixed = Object.hasOwn(STATIC_DISPLAY, name) ? (STATIC_DISPLAY[name] ?? {}) : {};
  // only a JSON `true` hides a category: a hidden category passes every filter of a server
  const hidden = Object.hasOwn(s, "hidden") ? s["hidden"] === true : fixed["hidden"] === true;
  return {
    name,
    label: displayText(s["label"], displayText(fixed["label"], name)),
    icon: displayText(s["icon"], displayText(fixed["icon"], GENERIC_DISPLAY.icon)),
    color: displayText(s["color"], displayText(fixed["color"], GENERIC_DISPLAY.color)),
    hidden,
    tools: [],
  };
}

/** Union of two registries, `next` winning on shared keys; nothing `previous` knows disappears. */
function mergeRegistries(previous: CategoryRegistry, next: CategoryRegistry): CategoryRegistry {
  const toolToCategory = { ...previous.tool_to_category, ...next.tool_to_category };
  return {
    descriptors: Object.fromEntries(
      [previous, next].flatMap((reg) =>
        Object.entries(reg.descriptors).map(([k, d]): [string, CategoryDescriptor] => [k, { ...d }]),
      ),
    ),
    tool_to_category: toolToCategory,
    tool_descriptions: { ...previous.tool_descriptions, ...next.tool_descriptions },
    tool_policy: { ...previous.tool_policy, ...next.tool_policy },
    tool_annotations: { ...previous.tool_annotations, ...next.tool_annotations },
    source: Object.keys(toolToCategory).length > 0 ? "live" : "static",
  };
}

/** Union of the built-in service registries: a category served by two of them (`skill` and `skill_run`) keeps the tools of both. */
function mergeSources(registries: readonly CategoryRegistry[]): CategoryRegistry {
  return registries.reduce((merged, part) => {
    const reg = mergeRegistries(merged, part);
    for (const [name, previous] of Object.entries(merged.descriptors)) {
      const d = Object.hasOwn(part.descriptors, name) ? reg.descriptors[name] : undefined;
      if (d !== undefined) d.tools = [...new Set([...previous.tools, ...d.tools])];
    }
    return reg;
  });
}

/** In-memory registry when this process connected the pool, else another process's disk cache (kept 5 s), else empty. */
export function getRegistry(): CategoryRegistry {
  if (registry !== null) return registry;
  if (disk.reg !== null && nowSeconds() - disk.at < DISK_TTL_SEC) return disk.reg;
  const read = readCache();
  disk = { at: nowSeconds(), reg: read };
  return read ?? emptyRegistry();
}

/** Rebuilds the registry from a `list_tools()` reply: union by `source`, never cut down by an empty or partial ingestion. */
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
    const description = toolText(tool, "description");
    if (description !== null && description !== "") toolDescriptions.set(tname, summarize(description, 220));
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
    log.warn("empty ingestion ignored (existing registry kept)");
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
    reg = mergeSources([...sources.values()]);
  }
  const existing = getRegistry();
  if (
    Object.keys(existing.tool_to_category).length > 0 &&
    descriptors.size < Object.keys(existing.descriptors).length
  ) {
    reg = mergeRegistries(existing, reg);
    log.info("partial ingestion merged with the existing registry");
  }
  registry = reg;
  disk = { at: nowSeconds(), reg };
  writeCache(reg);
  log.info(
    `ingested ${Object.keys(reg.tool_to_category).length} tools across ` +
      `${Object.keys(reg.descriptors).length} categories (source=${reg.source})`,
  );
  return reg;
}

function categoryDescriptors(): Record<string, CategoryDescriptor> {
  return getRegistry().descriptors;
}

/** Discovered categories sorted by name, hidden ones left out by default; `default_on` comes from the `mcp.json` manifest. */
export function getCategories(includeHidden = false): (CategoryDescriptor & { default_on: boolean })[] {
  let descs = Object.values(categoryDescriptors());
  if (!includeHidden) descs = descs.filter((d) => !d.hidden);
  let actives: Set<string>;
  try {
    actives = new Set(manifesteMcp().defaultOnCategories());
  } catch {
    actives = new Set();
  }
  return descs
    .map((d) => ({ ...d, default_on: actives.has(d.name) }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** Live `{category: [tools]}`; empty while no pool has spoken: "unknown", never "filter everything". */
export function getToolCategoriesDict(includeHidden = true): Record<string, string[]> {
  return Object.fromEntries(
    Object.entries(categoryDescriptors())
      .filter(([, d]) => includeHidden || !d.hidden)
      .map(([name, d]): [string, string[]] => [name, [...d.tools]]),
  );
}

/** Every known tool name; empty = unknown (reject nothing). */
export function allToolNames(): Set<string> {
  return new Set(Object.keys(getRegistry().tool_to_category));
}

export function categorize(toolName: string | null | undefined): string {
  if (!toolName) return "other";
  const t2c = getRegistry().tool_to_category;
  return Object.hasOwn(t2c, toolName) ? (t2c[toolName] ?? "other") : "other";
}

export function isHidden(category: string | null | undefined): boolean {
  const descs = categoryDescriptors();
  const name = (category || "").trim().toLowerCase();
  return Object.hasOwn(descs, name) && descs[name]?.hidden === true;
}

export function getHiddenCategories(): string[] {
  return Object.entries(categoryDescriptors())
    .filter(([, d]) => d.hidden)
    .map(([name]) => name)
    .sort();
}

/** Execution policy declared for the tool, `{}` when unknown (callers keep their fallbacks). */
export function toolPolicy(toolName: string | null | undefined): ToolPolicy {
  if (!toolName) return {};
  const policies = getRegistry().tool_policy;
  return Object.hasOwn(policies, toolName) ? { ...policies[toolName] } : {};
}

/** Card of a tool for the panel: name, title, short description, read-only (absent fields = not declared). */
export function toolInfo(toolName: string | null | undefined): ToolInfo {
  const reg = getRegistry();
  const name = toolName || "";
  const info: ToolInfo = { name };
  const annotations = reg.tool_annotations ?? {};
  const ann = Object.hasOwn(annotations, name) ? annotations[name] : undefined;
  if (ann?.title) info.title = ann.title;
  if (ann?.read_only !== undefined) info.read_only = ann.read_only;
  const desc = Object.hasOwn(reg.tool_descriptions, name) ? reg.tool_descriptions[name] : undefined;
  if (desc) info.description = desc;
  return info;
}

/** Tools withdrawn from a role (`subagent`, `routine`…) by their policy; empty registry or no policy = `fallback`. */
export function toolsDeniedFor(
  role: string | null | undefined,
  fallback: Iterable<string> | null = [],
): Set<string> {
  const reg = getRegistry();
  const policies = Object.entries(reg.tool_policy);
  if (policies.length === 0 || reg.source === "empty" || Object.keys(reg.tool_to_category).length === 0)
    return new Set(fallback ?? []);
  const r = (role || "").trim().toLowerCase();
  return new Set(policies.filter(([, p]) => p.deny_for?.includes(r) === true).map(([tool]) => tool));
}

/** `"live"` (real tools), `"static"` (tools without category) or `"empty"` (nothing yet). */
export function registrySource(): string {
  return getRegistry().source;
}

export const manifestSource = registrySource;

/** The registry reads the categories on by default in the `mcp.json` manifest. */
export const module: CoreModule = {
  name: "tool-categories",
  wire: {
    jobs: () => installerManifesteMcp({ defaultOnCategories: () => loadManifest().defaultOnCategories() }),
  },
};
