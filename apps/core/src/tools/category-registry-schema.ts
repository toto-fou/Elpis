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
const toolDescriptionsSchema = z.record(z.string(), z.string());
const toolPolicyTableSchema = z.record(z.string(), toolPolicySchema);
const toolAnnotationsTableSchema = z.record(z.string(), toolAnnotationsSchema);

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

/** The registry of a cache file; null when the file holds no readable `descriptors` and `tool_to_category` (the registry is then unknown, never "everything filtered"). */
export function parseCategoryRegistry(raw: unknown): CategoryRegistry | null {
  if (!estDict(raw)) return null;
  const descriptors = descriptorsSchema.safeParse(raw["descriptors"]);
  const toolToCategory = toolToCategorySchema.safeParse(raw["tool_to_category"]);
  if (!descriptors.success || !toolToCategory.success) return null;
  const annotations = keyOr(raw, "tool_annotations", toolAnnotationsTableSchema);
  return {
    descriptors: descriptors.data,
    tool_to_category: toolToCategory.data,
    tool_descriptions: keyOr(raw, "tool_descriptions", toolDescriptionsSchema) ?? {},
    tool_policy: keyOr(raw, "tool_policy", toolPolicyTableSchema) ?? {},
    ...(annotations === undefined ? {} : { tool_annotations: annotations }),
    source: keyOr(raw, "source", z.string()) ?? "live",
  };
}
