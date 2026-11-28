// SPDX-License-Identifier: MIT
/** apps/core/src/context/context-config-schema.ts — context_config.json read through one schema: the forms each key accepts and its default; an unreadable key falls back alone and is listed (path and reason, never the value). */
import { booleanFromText, CHARS_PER_TOKEN, decimalFromText, integerFromText, isUnset } from "@elpis/config";
import { z } from "zod";

import type { ValeursBudget } from "./budget";

/** The text paths the application reads, each with the caller's own fallback. */
export const TEXT_PATHS = [
  "system_prompt",
  "compression.system_prompt",
  "compression.reinjection_note",
  "context.sandbox_prefix",
  "context.compact_retry",
  "vision.image_caption",
  "result_formatting.fallback_wrapper",
  "memory.header_template",
  "skills.header",
  "assembly.separator",
] as const;
export type TextPath = (typeof TEXT_PATHS)[number];

/** A text as the file gives it: written in place, or a file under the project root with an inline fallback. */
export type TextNode =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "file"; readonly file: string | null; readonly inline: string | null };

export interface ToolEntry {
  readonly enabled: boolean;
  readonly description: TextNode | null;
  /** Seconds; 0 = no override. */
  readonly timeoutS: number;
}

export interface ErrorLabel {
  readonly message: string | null;
  readonly fix: string | null;
}

export interface ContextConfigView {
  readonly tokensPerChar: number;
  readonly warnSystemTotal: number;
  readonly warnCompressionSummary: number;
  readonly failOnOverrun: boolean;
  /** Only the window budget values the file sets. */
  readonly budget: Partial<ValeursBudget>;
  readonly texts: ReadonlyMap<TextPath, TextNode>;
  readonly tools: ReadonlyMap<string, ToolEntry>;
  readonly gatingEnabled: boolean;
  readonly gated: ReadonlyMap<string, string>;
  readonly errors: ReadonlyMap<string, ErrorLabel>;
}

export interface ContextConfigFallback {
  readonly path: string;
  readonly reason: string;
}

/** Window budget keys of `budgets`, with the kind of number each one is. */
export const BUDGET_KEYS: readonly (readonly [keyof ValeursBudget, string, "integer" | "decimal"])[] = [
  ["outputReserveRatio", "output_reserve_ratio", "decimal"],
  ["outputReserveMin", "output_reserve_min", "integer"],
  ["reserveCeilingRatio", "reserve_ceiling_ratio", "decimal"],
  ["keepRecentMsgs", "keep_recent_msgs", "integer"],
  ["emitCapMinTokens", "emit_cap_min_tokens", "integer"],
  ["emitCapRatio", "emit_cap_ratio", "decimal"],
  ["emitCapMaxTokens", "emit_cap_max_tokens", "integer"],
  ["sanitizeToolMaxTokens", "sanitize_tool_max_tokens", "integer"],
  ["headSplit", "head_split", "decimal"],
];

function readText<T>(parse: (text: string) => T | undefined, message: string) {
  return z.string({ error: message }).transform((s, ctx) => {
    const v = parse(s);
    if (v !== undefined) return v;
    ctx.addIssue({ code: "custom", message, input: s });
    return z.NEVER;
  });
}

const BOOLEAN_ERROR = "expected a boolean";
const BOOLEAN_FORMS = z.union(
  [
    z.boolean({ error: BOOLEAN_ERROR }),
    z.literal([0, 1], { error: BOOLEAN_ERROR }).transform((n) => n === 1),
    readText(booleanFromText, BOOLEAN_ERROR),
  ],
  { error: BOOLEAN_ERROR },
);
const INTEGER_ERROR = "expected an integer";
const INTEGER_FORMS = z.union(
  [
    z.number({ error: INTEGER_ERROR }).refine(Number.isSafeInteger, { error: INTEGER_ERROR }),
    readText(integerFromText, INTEGER_ERROR),
  ],
  { error: INTEGER_ERROR },
);
const DECIMAL_ERROR = "expected a finite number";
// `z.number()` refuses NaN and the infinities.
const DECIMAL_FORMS = z.union(
  [z.number({ error: DECIMAL_ERROR }), readText(decimalFromText, DECIMAL_ERROR)],
  { error: DECIMAL_ERROR },
);
const TEXT_FORM = z.string({ error: "expected text" });
const OBJECT_FORM = z.record(z.string(), z.unknown(), { error: "expected an object" });

type Raw = Readonly<Record<string, unknown>>;

/** Reads each key with its form and records the keys that fall back. */
class Reader {
  readonly fallbacks: ContextConfigFallback[] = [];

  private fallBack<T>(path: string, reason: string, value: T): T {
    this.fallbacks.push({ path, reason });
    return value;
  }

  private parsed<T>(path: string, raw: unknown, schema: z.ZodType<T>, fallback: T): T {
    const r = schema.safeParse(raw);
    if (r.success) return r.data;
    return this.fallBack(
      path,
      `${r.error.issues[0]?.message ?? "unreadable"}; the default applies`,
      fallback,
    );
  }

  /** An object of keys; absent, `null` or blank text, none; another form, none, traced. */
  section(raw: unknown, path: string): Raw {
    return this.object(raw, path) ?? {};
  }

  /** An object, or null when absent, unset (`null`, blank text) or unreadable (traced). */
  object(raw: unknown, path: string): Raw | null {
    if (raw === undefined || isUnset(raw)) return null;
    const read = this.parsed<Raw | null>(path, raw, OBJECT_FORM, null);
    if (read !== null && typeof raw === "object" && raw !== null && Object.hasOwn(raw, "__proto__"))
      this.fallBack(path, "a key named __proto__ is not read", null);
    return read;
  }

  /** A declared entry that is not an object, traced: `consequence` says what it reads as. */
  unreadableEntry(path: string, consequence: string): void {
    this.fallBack(path, `expected an object; ${consequence}`, null);
  }

  /** `null` and blank text are unset (the default, silently). */
  flag(raw: unknown, path: string, fallback: boolean): boolean {
    return raw === undefined || isUnset(raw) ? fallback : this.parsed(path, raw, BOOLEAN_FORMS, fallback);
  }

  /** A switch that keeps something off: absent, `fallback`; `null`, off; a boolean form, as written; anything else, off, traced. */
  offSwitch(raw: unknown, path: string, fallback: boolean): boolean {
    if (raw === undefined) return fallback;
    if (raw === null) return false;
    const r = BOOLEAN_FORMS.safeParse(raw);
    return r.success ? r.data : this.fallBack(path, "expected a boolean; the tool is off", false);
  }

  /** A finite fraction is read as its integer part, traced. */
  integer(raw: unknown, path: string, fallback: number): number {
    if (raw === undefined || isUnset(raw)) return fallback;
    if (typeof raw === "number" && Number.isFinite(raw) && !Number.isInteger(raw))
      return this.fallBack(path, "a fraction is read as its integer part", Math.trunc(raw));
    return this.parsed(path, raw, INTEGER_FORMS, fallback);
  }

  decimal(raw: unknown, path: string, fallback: number): number {
    return raw === undefined || isUnset(raw) ? fallback : this.parsed(path, raw, DECIMAL_FORMS, fallback);
  }

  /** Text written in place (blank included), or `{file, inline}`; `null`, no text; anything else, no text, traced. */
  textNode(raw: unknown, path: string): TextNode | null {
    if (raw === undefined || raw === null) return null;
    if (typeof raw === "string") return { kind: "text", text: raw };
    const node = this.object(raw, path);
    if (node === null) return null;
    const file = node["file"];
    const inline = node["inline"];
    return {
      kind: "file",
      file:
        file === undefined || file === null || file === ""
          ? null
          : this.parsed(`${path}.file`, file, TEXT_FORM, null),
      inline:
        inline === undefined || inline === null
          ? null
          : this.parsed(`${path}.inline`, inline, TEXT_FORM, null),
    };
  }

  /** Text of a table entry; anything else is left out, traced. */
  text(raw: unknown, path: string): string | null {
    return raw === undefined || raw === null ? null : this.parsed(path, raw, TEXT_FORM, null);
  }
}

/** Keys of a table that are entries: a key starting with `_` is a comment of the file. */
function entries(table: Raw): [string, unknown][] {
  return Object.entries(table).filter(([key]) => !key.startsWith("_"));
}

const UNREADABLE_TOOL: ToolEntry = Object.freeze({ enabled: false, description: null, timeoutS: 0 });

/** A tool's entry; one that is declared but not an object keeps the tool off (it may be a switch written another way). */
function tool(reader: Reader, raw: unknown, path: string): ToolEntry {
  const entry = OBJECT_FORM.safeParse(raw);
  if (!entry.success) {
    reader.unreadableEntry(path, "the tool is off");
    return UNREADABLE_TOOL;
  }
  return toolOf(reader, entry.data, path);
}

function toolOf(reader: Reader, entry: Raw, path: string): ToolEntry {
  const timeout = reader.decimal(entry["timeout_s"], `${path}.timeout_s`, 0);
  return {
    enabled: reader.offSwitch(entry["enabled"], `${path}.enabled`, true),
    description: reader.textNode(entry["description"], `${path}.description`),
    timeoutS: timeout > 0 ? timeout : 0,
  };
}

/** The only context_config.json parser: a typed, frozen view and the keys that fell back. */
export function parseContextConfig(raw: unknown): {
  view: ContextConfigView;
  fallbacks: readonly ContextConfigFallback[];
} {
  const reader = new Reader();
  const root = reader.section(raw, "");
  const budgets = reader.section(root["budgets"], "budgets");
  const budget: Partial<Record<keyof ValeursBudget, number>> = {};
  for (const [name, key, kind] of BUDGET_KEYS) {
    const v = budgets[key];
    if (v === undefined || isUnset(v)) continue;
    const read =
      kind === "integer"
        ? reader.integer(v, `budgets.${key}`, Number.NaN)
        : reader.decimal(v, `budgets.${key}`, Number.NaN);
    if (!Number.isNaN(read)) budget[name] = read;
  }
  const texts = new Map<TextPath, TextNode>();
  for (const textPath of TEXT_PATHS) {
    const [first, second] = textPath.split(".") as [string, string | undefined];
    const holder = second === undefined ? root : reader.section(root[first], first);
    const node = reader.textNode(second === undefined ? holder[first] : holder[second], textPath);
    if (node !== null) texts.set(textPath, node);
  }
  const tools = new Map<string, ToolEntry>();
  for (const [name, entry] of entries(reader.section(root["tools"], "tools")))
    if (!isUnset(entry)) tools.set(name, tool(reader, entry, `tools.${name}`));
  const gating = reader.section(root["tool_gating"], "tool_gating");
  const gated = new Map<string, string>();
  for (const [category, rule] of entries(reader.section(gating["gated"], "tool_gating.gated"))) {
    const text = reader.text(rule, `tool_gating.gated.${category}`);
    if (text !== null) gated.set(category, text);
  }
  const errors = new Map<string, ErrorLabel>();
  for (const [code, label] of entries(reader.section(root["errors"], "errors"))) {
    const fields = reader.object(label, `errors.${code}`);
    if (fields === null) continue;
    errors.set(code, {
      message: reader.text(fields["message"], `errors.${code}.message`),
      fix: reader.text(fields["fix"], `errors.${code}.fix`),
    });
  }
  const view: ContextConfigView = {
    tokensPerChar: reader.decimal(
      budgets["tokens_per_char"],
      "budgets.tokens_per_char",
      1.0 / CHARS_PER_TOKEN,
    ),
    warnSystemTotal: reader.integer(budgets["warn_system_total"], "budgets.warn_system_total", 0),
    warnCompressionSummary: reader.integer(
      budgets["warn_compression_summary"],
      "budgets.warn_compression_summary",
      0,
    ),
    failOnOverrun: reader.flag(budgets["fail_on_overrun"], "budgets.fail_on_overrun", false),
    budget: Object.freeze(budget),
    texts,
    tools,
    gatingEnabled: reader.flag(gating["enabled"], "tool_gating.enabled", false),
    gated,
    errors,
  };
  return { view: Object.freeze(view), fallbacks: reader.fallbacks };
}

/** A text node read alone (the fallbacks are not kept). */
export function readTextNode(raw: unknown): TextNode | null {
  return new Reader().textNode(raw, "");
}
