// SPDX-License-Identifier: MIT
/** apps/core/src/tools/category-registry-schema.ts — the tool category registry (STORE): what `.tool_categories_cache.json` holds, which this process writes and the admin process reads. */
import { estDict, warnThrottled } from "@elpis/common";
import { z } from "zod";

/** What a tool declares about how it runs; every key is optional. */
const toolPolicySchema = z.object({
  timeout_s: z.number().optional(),
  serial: z.boolean().optional(),
  replay_safe: z.boolean().optional(),
  prune: z.string().optional(),
  deny_for: z.array(z.string()).optional(),
});
export type ToolPolicy = z.output<typeof toolPolicySchema>;

/** Title and read-only hint a tool declares. */
const toolAnnotationsSchema = z.object({ title: z.string().optional(), read_only: z.boolean().optional() });
export type ToolAnnotations = z.output<typeof toolAnnotationsSchema>;

/** A category as the panel shows it, with the tools that belong to it. */
const categoryDescriptorSchema = z.object({
  name: z.string(),
  label: z.string(),
  icon: z.string(),
  color: z.string(),
  hidden: z.boolean(),
  tools: z.array(z.string()),
});
export type CategoryDescriptor = z.output<typeof categoryDescriptorSchema>;

const descriptorsSchema = z.record(z.string(), categoryDescriptorSchema);
const toolToCategorySchema = z.record(z.string(), z.string());

export interface CategoryRegistry {
  descriptors: Record<string, CategoryDescriptor>;
  tool_to_category: Record<string, string>;
  tool_descriptions: Record<string, string>;
  tool_policy: Record<string, ToolPolicy>;
  tool_annotations?: Record<string, ToolAnnotations>;
  /** `live` (real tools), `static` (tools without category) or `empty` (nothing yet). */
  source: string;
}

/** A key of the file that does not parse is absent: its default, with one throttled warning naming the key. */
function keyOr<S extends z.ZodType>(
  file: Record<string, unknown>,
  key: string,
  schema: S,
): z.output<S> | undefined {
  if (!Object.hasOwn(file, key)) return undefined;
  const r = schema.safeParse(file[key]);
  if (r.success) return r.data;
  warnThrottled("[tools] category registry key unreadable", new Error(`key '${key}' ignored`));
  return undefined;
}

/** A table keyed by tool name, read entry by entry: an entry that does not parse is skipped (one throttled warning naming the table, never the entry). */
function tableOr<S extends z.ZodType>(
  file: Record<string, unknown>,
  key: string,
  entry: S,
): Record<string, z.output<S>> | undefined {
  if (!Object.hasOwn(file, key)) return undefined;
  const table = file[key];
  if (!estDict(table)) {
    warnThrottled("[tools] category registry key unreadable", new Error(`key '${key}' ignored`));
    return undefined;
  }
  const out: [string, z.output<S>][] = [];
  for (const [name, value] of Object.entries(table)) {
    const r = entry.safeParse(value);
    if (r.success) out.push([name, r.data]);
    else
      warnThrottled("[tools] category registry entry unreadable", new Error(`an entry of '${key}' skipped`));
  }
  return Object.fromEntries(out);
}

/** Roles a tool policy can deny a tool to: what a `deny_for` that does not read denies. */
const KNOWN_ROLES = ["subagent", "routine"];

/** A policy entry read key by key: a key that does not read takes its restrictive value (serial, no replay, denied to the known roles), with one throttled warning naming the table and the key. */
function readPolicyEntry(value: unknown): ToolPolicy {
  const trace = (key: string): void =>
    warnThrottled(
      "[tools] category registry policy key unreadable",
      new Error(`key '${key}' of tool_policy`),
    );
  if (!estDict(value)) {
    trace("(entry)");
    return { serial: true, replay_safe: false, deny_for: [...KNOWN_ROLES] };
  }
  const out: ToolPolicy = {};
  const present = (k: string): boolean => value[k] !== undefined && value[k] !== null;
  if (present("timeout_s")) {
    const t = z.number().safeParse(value["timeout_s"]);
    if (t.success) out.timeout_s = t.data;
    else trace("timeout_s");
  }
  for (const k of ["serial", "replay_safe"] as const) {
    if (!present(k)) continue;
    const b = z.boolean().safeParse(value[k]);
    if (b.success) out[k] = b.data;
    else {
      trace(k);
      out[k] = k === "serial";
    }
  }
  if (present("prune")) {
    const t = z.string().safeParse(value["prune"]);
    if (t.success) out.prune = t.data;
    else trace("prune");
  }
  if (present("deny_for")) {
    const a = z.array(z.string()).safeParse(value["deny_for"]);
    if (a.success) out.deny_for = a.data;
    else {
      trace("deny_for");
      out.deny_for = [...KNOWN_ROLES];
    }
  }
  return out;
}

/** `tool_policy` of the file: each entry read key by key; a table that is no object is absent. */
function policyTable(file: Record<string, unknown>): Record<string, ToolPolicy> {
  const table = file["tool_policy"];
  if (table === undefined) return {};
  if (!estDict(table)) {
    warnThrottled("[tools] category registry key unreadable", new Error("key 'tool_policy' ignored"));
    return {};
  }
  return Object.fromEntries(Object.entries(table).map(([name, v]) => [name, readPolicyEntry(v)]));
}

/** The registry of a cache file; null when the file holds no readable `descriptors` and `tool_to_category` (the registry is then unknown, never "everything filtered"). */
export function parseCategoryRegistry(raw: unknown): CategoryRegistry | null {
  if (!estDict(raw)) return null;
  const descriptors = descriptorsSchema.safeParse(raw["descriptors"]);
  const toolToCategory = toolToCategorySchema.safeParse(raw["tool_to_category"]);
  if (!descriptors.success || !toolToCategory.success) return null;
  const annotations = tableOr(raw, "tool_annotations", toolAnnotationsSchema);
  return {
    descriptors: descriptors.data,
    tool_to_category: toolToCategory.data,
    tool_descriptions: tableOr(raw, "tool_descriptions", z.string()) ?? {},
    tool_policy: policyTable(raw),
    ...(annotations === undefined ? {} : { tool_annotations: annotations }),
    source: keyOr(raw, "source", z.string()) ?? "live",
  };
}
