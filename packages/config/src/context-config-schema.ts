// SPDX-License-Identifier: MIT
/** packages/config/src/context-config-schema.ts — context_config.json read through one schema, by the core and the tool host: the forms each key accepts and its default; the parse falls back key by key and says which keys did (path and reason, never the value). */
import { z } from "zod";

import {
  absentWhenNull,
  BOOLEAN_FORMS,
  decimal,
  flag,
  int,
  isPlainObject,
  isUnset,
  offUnlessReadable,
  parseJsonFile,
  section,
  table,
  tableRole,
  TEXT_FORM,
  textAsWritten,
  UNREADABLE,
  UNREADABLE_FORM,
} from "./config-file-schema";
import type { ConfigFallback } from "./config-file-schema";
import { CHARS_PER_TOKEN } from "./contexte";

/** A text as the file gives it: written in place (blank included), or a file under the project root with an inline fallback. */
export type TextNode =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "file"; readonly file: string | null; readonly inline: string | null };

/** The written forms of a text node in one object: the text written in place, or the `file` and `inline` keys of an object. */
function nodeForms(v: unknown): unknown {
  if (typeof v === "string") return { written: v };
  return isPlainObject(v) ? { file: v["file"], inline: v["inline"] } : v;
}

const TEXT_NODE = z.preprocess(
  absentWhenNull,
  z
    .preprocess(
      nodeForms,
      z
        .object(
          {
            written: TEXT_FORM.optional(),
            file: z.preprocess((v) => (v === null || v === "" ? undefined : v), TEXT_FORM.optional()),
            inline: z.preprocess(absentWhenNull, TEXT_FORM.optional()),
          },
          { error: "expected text or an object" },
        )
        .transform((n): TextNode =>
          n.written === undefined
            ? { kind: "file", file: n.file ?? null, inline: n.inline ?? null }
            : { kind: "text", text: n.written },
        ),
    )
    .optional(),
);

/** A tool's switch: an absent `enabled` key is on; `null` and blank text are off; a boolean form reads as written; any other form is off, traced. */
const TOOL_SWITCH = z.preprocess(
  (v, ctx) => (v === undefined ? true : offUnlessReadable(v, ctx)),
  BOOLEAN_FORMS,
);

/** A tool's entry: an object of settings, or a boolean form that is its switch; any other form switches the tool off, traced (a `null` or blank entry is no entry). */
function entryForms(v: unknown, ctx: z.RefinementCtx): unknown {
  if (isPlainObject(v)) return v;
  if (BOOLEAN_FORMS.safeParse(v).success) return { enabled: v };
  ctx.addIssue({
    code: "custom",
    message: "expected an object or a boolean; the tool is off",
    input: v,
    params: { replacement: false },
  });
  return v;
}

const TOOL_ENTRY = z.preprocess(
  entryForms,
  z.object({
    enabled: TOOL_SWITCH,
    description: TEXT_NODE,
    /** Seconds; 0 (absent, unreadable or not above 0) leaves the global timeout. */
    timeout_s: decimal(0).transform((s) => (s > 0 ? s : 0)),
  }),
);

const ERROR_LABEL = z.object(
  { message: textAsWritten(null), fix: textAsWritten(null) },
  { error: "expected an object" },
);

/** An unreadable gate keeps gated what it would gate: the map, every category; a rule that is not text, its category (both traced). */
function gateForms(v: unknown, ctx: z.RefinementCtx): unknown {
  if (v === undefined || v === UNREADABLE || isUnset(v)) return v;
  if (!isPlainObject(v)) {
    ctx.addIssue({
      code: "custom",
      message: "expected an object; every category stays gated",
      input: v,
      params: { replacement: UNREADABLE },
    });
    return v;
  }
  for (const [category, rule] of Object.entries(v)) {
    const comment = category.startsWith("_") && !isPlainObject(rule);
    if (comment || isUnset(rule) || typeof rule === "string" || rule === UNREADABLE) continue;
    ctx.addIssue({
      code: "custom",
      message: "expected text; the category stays gated",
      input: rule,
      path: [category],
      params: { replacement: UNREADABLE },
    });
  }
  return v;
}

const GATES = z.preprocess(
  gateForms,
  tableRole(z.union([UNREADABLE_FORM, table(z.union([TEXT_FORM, UNREADABLE_FORM]), { commentKeys: true })])),
);

export const contextConfigSchema = z.object({
  budgets: section({
    tokens_per_char: decimal(1 / CHARS_PER_TOKEN),
    warn_system_total: int(0),
    warn_compression_summary: int(0),
    fail_on_overrun: flag(false),
    output_reserve_ratio: decimal(0.18),
    output_reserve_min: int(3072),
    reserve_ceiling_ratio: decimal(0.75),
    keep_recent_msgs: int(16),
    emit_cap_min_tokens: int(2400),
    emit_cap_ratio: decimal(0.06),
    emit_cap_max_tokens: int(25_000),
    sanitize_tool_max_tokens: int(50_000),
    head_split: decimal(0.7),
  }),
  system_prompt: TEXT_NODE,
  compression: section({ system_prompt: TEXT_NODE, reinjection_note: TEXT_NODE }),
  context: section({ sandbox_prefix: TEXT_NODE, compact_retry: TEXT_NODE }),
  vision: section({ image_caption: TEXT_NODE }),
  result_formatting: section({ fallback_wrapper: TEXT_NODE }),
  memory: section({ header_template: TEXT_NODE }),
  skills: section({ header: TEXT_NODE }),
  assembly: section({ separator: TEXT_NODE }),
  tools: table(TOOL_ENTRY, { commentKeys: true }),
  tool_gating: section({ enabled: flag(false), gated: GATES }),
  errors: table(ERROR_LABEL, { commentKeys: true }),
});

export type ContextConfigFile = z.output<typeof contextConfigSchema>;
export type ToolEntry = ContextConfigFile["tools"][string];
export type ErrorLabel = ContextConfigFile["errors"][string];

/** The only context_config.json parser: a typed, deep-frozen view and the keys that fell back. */
export function parseContextConfig(raw: unknown): {
  readonly file: ContextConfigFile;
  readonly fallbacks: readonly ConfigFallback[];
} {
  return parseJsonFile(raw, contextConfigSchema, "context_config.json");
}

/** The text paths the application reads, each with the caller's own fallback. */
const TEXT_NODES = {
  system_prompt: (f: ContextConfigFile) => f.system_prompt,
  "compression.system_prompt": (f: ContextConfigFile) => f.compression.system_prompt,
  "compression.reinjection_note": (f: ContextConfigFile) => f.compression.reinjection_note,
  "context.sandbox_prefix": (f: ContextConfigFile) => f.context.sandbox_prefix,
  "context.compact_retry": (f: ContextConfigFile) => f.context.compact_retry,
  "vision.image_caption": (f: ContextConfigFile) => f.vision.image_caption,
  "result_formatting.fallback_wrapper": (f: ContextConfigFile) => f.result_formatting.fallback_wrapper,
  "memory.header_template": (f: ContextConfigFile) => f.memory.header_template,
  "skills.header": (f: ContextConfigFile) => f.skills.header,
  "assembly.separator": (f: ContextConfigFile) => f.assembly.separator,
} as const;
export type TextPath = keyof typeof TEXT_NODES;

export function isTextPath(path: string): path is TextPath {
  return Object.hasOwn(TEXT_NODES, path);
}

export function textNodeAt(file: ContextConfigFile, path: TextPath): TextNode | undefined {
  return TEXT_NODES[path](file);
}

/** A text node read alone, as the file would give it (its fallbacks are not kept). */
export function readTextNode(raw: unknown): TextNode | undefined {
  return parseContextConfig({ system_prompt: raw }).file.system_prompt;
}

/** The entry of tool `name`, or undefined (a tool the file does not name is on). */
export function toolEntryOf(file: ContextConfigFile, name: string): ToolEntry | undefined {
  return Object.hasOwn(file.tools, name) ? file.tools[name] : undefined;
}

/** Names of the tools the file switches off: the one switch set of the core and the tool host. */
export function toolsSwitchedOff(file: ContextConfigFile): Set<string> {
  return new Set(
    Object.entries(file.tools)
      .filter(([, t]) => !t.enabled)
      .map(([name]) => name),
  );
}

/** Message and fix that replace the wording of error `code`, or null. */
export function errorLabelOf(file: ContextConfigFile, code: string): ErrorLabel | null {
  return Object.hasOwn(file.errors, code) ? (file.errors[code] ?? null) : null;
}

/** Ratios and floors of the context window (`budgets`). */
export interface ValeursBudget {
  readonly outputReserveRatio: number;
  readonly outputReserveMin: number;
  readonly reserveCeilingRatio: number;
  readonly keepRecentMsgs: number;
  readonly emitCapMinTokens: number;
  readonly emitCapRatio: number;
  readonly emitCapMaxTokens: number;
  readonly sanitizeToolMaxTokens: number;
  readonly headSplit: number;
}

export function windowBudget(file: ContextConfigFile): ValeursBudget {
  const b = file.budgets;
  return Object.freeze({
    outputReserveRatio: b.output_reserve_ratio,
    outputReserveMin: b.output_reserve_min,
    reserveCeilingRatio: b.reserve_ceiling_ratio,
    keepRecentMsgs: b.keep_recent_msgs,
    emitCapMinTokens: b.emit_cap_min_tokens,
    emitCapRatio: b.emit_cap_ratio,
    emitCapMaxTokens: b.emit_cap_max_tokens,
    sanitizeToolMaxTokens: b.sanitize_tool_max_tokens,
    headSplit: b.head_split,
  });
}

/** The window budget of a file that sets none. */
export const BUDGET_DEFAUTS: ValeursBudget = windowBudget(parseContextConfig({}).file);
