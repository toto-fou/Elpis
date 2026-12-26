// SPDX-License-Identifier: MIT
/** packages/mcp-tools/src/tool-arguments-schema.ts — what a tool accepts from the model: one constructor per argument kind (each names the forms it reads), the parse of a call's arguments, and the correction envelope given back to the model. */
import { decimalFromText, integerFromText, trimWhiteSpace } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { z } from "zod";

import { err } from "./boite";

/** Message of the issue an absent argument raises; every other issue message is what was expected. */
const REQUIRED = "required";
/** Message of the issue an unknown key inside an item raises. */
const UNKNOWN = "unknown";
/** Message of the issue a list or a map raises when it stops reading after `ITEM_ISSUES_MAX` refused items. */
const UNCHECKED = "unchecked";
/** At most this many issues are named in one correction; the others are counted. */
const ISSUES_MAX = 20;
/** A list or a map stops reading its items after this many refused ones. */
const ITEM_ISSUES_MAX = 3;

/** An argument schema: a value read from the model, never `undefined` (an absent argument is refused unless a default is declared). */
export type ArgumentSchema<T> = z.ZodType<T, unknown>;

/** The arguments object of one tool: `z.strictObject(shape)` when its published schema refuses unknown arguments, `z.object(shape)` when it ignores them. */
export type ToolArgumentsSchema = z.ZodObject<z.ZodRawShape, z.core.$ZodObjectConfig>;

/** A leaf: `read` returns the typed value, or `undefined` for a value it does not accept. */
function reader<T>(expected: string, read: (value: unknown) => T | undefined): ArgumentSchema<T> {
  return z
    .custom<unknown>((v) => v !== undefined, { message: REQUIRED })
    .transform((v, ctx) => {
      const r = read(v);
      if (r !== undefined) return r;
      ctx.addIssue({ code: "custom", message: expected, params: { received: v } });
      return z.NEVER;
    });
}

/** The number a JSON integer beyond 2^53 (decoded as a `bigint`) stands for, when a double holds it exactly. */
function exactDouble(v: bigint): number | undefined {
  const n = Number(v);
  return BigInt(n) === v ? n : undefined;
}

/** A whole number written in JSON (`5`, `5.0`) or as text of ASCII digits with an optional sign, optional `.0` and surrounding white space (`"5"`, `" +5 "`, `"5.0"`); `min`/`max` bound it. Not `true`, `"1_000"`, other digits, fractions or unsafe integers (2^53 and above). */
export function integer(
  bounds: { readonly min?: number; readonly max?: number } = {},
): ArgumentSchema<number> {
  const { min, max } = bounds;
  const range =
    min !== undefined && max !== undefined
      ? ` from ${min} to ${max}`
      : min !== undefined
        ? ` of at least ${min}`
        : max !== undefined
          ? ` of at most ${max}`
          : "";
  return reader(`an integer${range}`, (v) => {
    const n =
      typeof v === "string"
        ? integerFromText(v, { zeroFraction: true })
        : typeof v === "bigint"
          ? exactDouble(v)
          : v;
    if (
      typeof n !== "number" ||
      !Number.isSafeInteger(n) ||
      (min !== undefined && n < min) ||
      (max !== undefined && n > max)
    )
      return undefined;
    return n === 0 ? 0 : n;
  });
}

/** A finite JSON number, an integer beyond 2^53 that a double holds exactly (`100000000000000000000`), or a decimal written as text (`"2.5"`, `" 1e3 "`). Not an integer a double would round, booleans, `"nan"`, `"inf"` or `"1_0.5"`. */
export function number(): ArgumentSchema<number> {
  return reader("a number", (v) => {
    const n = typeof v === "string" ? decimalFromText(v) : typeof v === "bigint" ? exactDouble(v) : v;
    return typeof n === "number" && Number.isFinite(n) ? n : undefined;
  });
}

const BOOLEAN_WORDS: ReadonlyMap<string, boolean> = new Map([
  ["1", true],
  ["t", true],
  ["y", true],
  ["on", true],
  ["yes", true],
  ["true", true],
  ["0", false],
  ["f", false],
  ["n", false],
  ["no", false],
  ["off", false],
  ["false", false],
]);

const asciiLowerCase = (s: string): string =>
  s.replace(/[A-Z]/gu, (c) => String.fromCharCode(c.charCodeAt(0) + 32));

/** A JSON boolean, the numbers 0 and 1, or one of the words `1 t y on yes true` / `0 f n no off false` in any case (not trimmed). */
export function boolean(): ArgumentSchema<boolean> {
  return reader("true or false", (v) => {
    if (typeof v === "boolean") return v;
    if (v === 1 || v === 0) return v === 1;
    return typeof v === "string" ? BOOLEAN_WORDS.get(asciiLowerCase(v)) : undefined;
  });
}

/** JSON text, as written (empty text included). Not a number or a boolean spelled as text. */
export function text(): ArgumentSchema<string> {
  return reader("text", (v) => (typeof v === "string" ? v : undefined));
}

/** The values of each `choice()`, for the check against the published enum. */
const CHOICES = new WeakMap<z.core.$ZodType, readonly string[]>();

/** One of `values` exactly: no case folding, no trimming. */
export function choice<const V extends readonly string[]>(...values: V): ArgumentSchema<V[number]> {
  const expected = `one of ${values.map((v) => JSON.stringify(v)).join(", ")}`;
  const schema = reader(expected, (v) => values.find((c) => c === v));
  CHOICES.set(schema, values);
  return schema;
}

/** The values of the `choice()` an argument schema reads through its modifiers (`.nullish()`, `.default()`, `.transform()`), or `undefined` when it reads none. */
export function choiceValues(schema: z.core.$ZodType): readonly string[] | undefined {
  const values = CHOICES.get(schema);
  if (values !== undefined) return values;
  const def = schema._zod.def;
  const inner: unknown[] = [
    "innerType" in def ? def.innerType : undefined,
    "in" in def ? def.in : undefined,
    "out" in def ? def.out : undefined,
  ];
  for (const s of inner) {
    const found = s instanceof z.core.$ZodType ? choiceValues(s) : undefined;
    if (found !== undefined) return found;
  }
  return undefined;
}

/** Any JSON value, handed over as decoded (an integer beyond 2^53 as a `bigint`, with its digits): the tool reads it itself (Office documents, chart data). Only its absence is refused. */
export function forwarded(): ArgumentSchema<unknown> {
  return reader("a value", (v) => v);
}

/** The arguments a published schema names, each forwarded: for a tool that reads all of them itself. */
export function forwardedArguments(published: unknown): ToolArgumentsSchema {
  const { properties = {}, required = [] } = published as {
    readonly properties?: Dict;
    readonly required?: readonly string[];
  };
  const names = Object.keys(properties);
  return z.strictObject(
    Object.fromEntries(
      names.map((name) => [name, required.includes(name) ? forwarded() : forwarded().optional()]),
    ),
  );
}

/** What an issue says was expected (`REQUIRED`, `UNCHECKED` and unknown keys aside). */
const expectedOf = (i: z.core.$ZodIssue): string =>
  i.code === "invalid_type" && i.expected === "object" ? "an object" : i.message;

/** The value an issue was raised on: the one its reader recorded, else the one at its path in `root`. */
const receivedOf = (i: z.core.$ZodIssue, root: unknown): unknown =>
  i.code === "custom" && i.params !== undefined && Object.hasOwn(i.params, "received")
    ? i.params["received"]
    : valueAt(root, i.path);

/** Reads `value` with `schema`; its issues are re-raised under `at`, with the value each one was raised on. */
function readPart<T>(
  schema: ArgumentSchema<T>,
  value: unknown,
  at: PropertyKey,
  ctx: z.RefinementCtx,
): T | undefined {
  const r = schema.safeParse(value);
  if (r.success) return r.data;
  for (const issue of r.error.issues) {
    const path = [at, ...issue.path];
    if (issue.code === "unrecognized_keys")
      for (const k of issue.keys.slice(0, ITEM_ISSUES_MAX))
        ctx.addIssue({ code: "custom", message: UNKNOWN, path: [...path, k] });
    else
      ctx.addIssue({
        code: "custom",
        message: expectedOf(issue),
        path,
        params: { received: receivedOf(issue, value) },
      });
  }
  return undefined;
}

/** The elements a value stands for, or `null` when it is no list for these options. */
function elements(v: unknown, o: ListForms): unknown[] | null {
  if (Array.isArray(v)) return v;
  if (typeof v === "string") {
    const bare = trimWhiteSpace(v);
    if (o.fromText === true && bare.startsWith("[") && bare.endsWith("]")) {
      try {
        const decoded: unknown = JSON.parse(bare);
        if (Array.isArray(decoded)) return decoded;
      } catch (e) {
        if (!(e instanceof SyntaxError)) throw e;
      }
    }
    if (o.single === true) return bare === "" ? [] : [v];
  }
  return o.single === true && v !== null ? [v] : null;
}

/** Extra list forms one tool reads: `fromText`, a JSON array written as text; `single`, any other value but `null` is a one-item list (blank text an empty one). */
interface ListForms {
  readonly fromText?: true;
  readonly single?: true;
}

/** A JSON array whose items `item` reads (all of them: one bad item refuses the argument), plus the forms of `o`. */
export function list<T>(item: ArgumentSchema<T>, o: ListForms = {}): ArgumentSchema<T[]> {
  return z
    .custom<unknown>((v) => v !== undefined, { message: REQUIRED })
    .transform((v, ctx) => {
      const items = elements(v, o);
      if (items === null) {
        ctx.addIssue({ code: "custom", message: "a list" });
        return z.NEVER;
      }
      const out: T[] = [];
      let refused = 0;
      for (const [i, x] of items.entries()) {
        if (refused === ITEM_ISSUES_MAX) {
          ctx.addIssue({ code: "custom", message: UNCHECKED });
          break;
        }
        const r = readPart(item, x, i, ctx);
        if (r === undefined) refused += 1;
        else out.push(r);
      }
      return refused > 0 ? z.NEVER : out;
    });
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => {
  if (v === null || typeof v !== "object" || Array.isArray(v)) return false;
  const proto: unknown = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};

/** A JSON object with any keys, each value read by `value` (environment variables, coordinates, free-form records). */
export function map<T>(value: ArgumentSchema<T>): ArgumentSchema<Record<string, T>> {
  return z
    .custom<unknown>((v) => v !== undefined, { message: REQUIRED })
    .transform((v, ctx) => {
      if (!isPlainObject(v)) {
        ctx.addIssue({ code: "custom", message: "an object" });
        return z.NEVER;
      }
      const out: [string, T][] = [];
      let refused = 0;
      for (const [k, x] of Object.entries(v)) {
        if (refused === ITEM_ISSUES_MAX) {
          ctx.addIssue({ code: "custom", message: UNCHECKED });
          break;
        }
        const r = readPart(value, x, k, ctx);
        if (r === undefined) refused += 1;
        else out.push([k, r]);
      }
      return refused > 0 ? z.NEVER : Object.fromEntries(out);
    });
}

/** One thing wrong with a call's arguments, at `path` (argument, then items or keys). */
export type ArgumentIssue =
  | { readonly path: readonly PropertyKey[]; readonly problem: "required" }
  | {
      readonly path: readonly PropertyKey[];
      readonly problem: "unknown";
      readonly accepted: readonly string[];
    }
  | {
      readonly path: readonly PropertyKey[];
      readonly problem: "mismatch";
      readonly expected: string;
      readonly received: unknown;
    }
  | { readonly path: readonly PropertyKey[]; readonly problem: "unchecked" };

/** The first `n` code points of `s`. */
function head(s: string, n: number): string {
  let end = 0;
  for (let count = 0; count < n && end < s.length; count++) end += (s.codePointAt(end) ?? 0) > 0xffff ? 2 : 1;
  return s.slice(0, end);
}

/** JSON text of `v`, stopped once it is longer than `max` characters (long integers as digits, non-finite numbers by name, texts cut before they are written). */
function boundedJson(v: unknown, max: number): string {
  let out = "";
  const write = (t: string): boolean => {
    out += t;
    return out.length <= max;
  };
  const value = (x: unknown): boolean => {
    if (typeof x === "string") return write(JSON.stringify(head(x, max)));
    if (typeof x === "bigint" || (typeof x === "number" && !Number.isFinite(x))) return write(String(x));
    if (x === null || typeof x === "number" || typeof x === "boolean") return write(JSON.stringify(x));
    if (Array.isArray(x)) {
      if (!write("[")) return false;
      for (let i = 0; i < x.length; i++) if ((i > 0 && !write(",")) || !value(x[i] ?? null)) return false;
      return write("]");
    }
    if (isPlainObject(x)) {
      if (!write("{")) return false;
      let first = true;
      for (const k in x) {
        if (!Object.hasOwn(x, k)) continue;
        if ((!first && !write(",")) || !write(`${JSON.stringify(head(k, max))}:`) || !value(x[k]))
          return false;
        first = false;
      }
      return write("}");
    }
    return write(String(x));
  };
  value(v);
  return out;
}

const ECHO_MAX = 50;

/** The received value as JSON text of at most 50 characters, read no further than needed. */
function echo(v: unknown): string {
  const chars = Array.from(boundedJson(v, ECHO_MAX));
  return chars.length <= ECHO_MAX ? chars.join("") : `${chars.slice(0, ECHO_MAX - 1).join("")}…`;
}

function describe(issue: ArgumentIssue): string {
  const at = issue.path.length === 0 ? "arguments" : issue.path.map(String).join(".");
  if (issue.problem === "required") return `${at}: required`;
  if (issue.problem === "unknown") return `${at}: unknown argument`;
  if (issue.problem === "unchecked") return `${at}: the items after these were not read`;
  return `${at}: expected ${issue.expected}, got ${echo(issue.received)}`;
}

/** The correction given back to the model for a call refused because of its arguments (one envelope for every tool): at most 20 issues named, the others counted (`omitted` more were not even listed), the accepted names once. */
export function invalidArguments(tool: string, issues: readonly ArgumentIssue[], omitted = 0): Dict {
  const shown = issues.slice(0, ISSUES_MAX);
  const parts = shown.map(describe);
  const last = shown.findLastIndex((i) => i.problem === "unknown" && i.accepted.length > 0);
  const named = shown[last];
  if (named?.problem === "unknown") parts[last] += ` (accepted: ${named.accepted.join(", ")})`;
  const more = issues.length - shown.length + omitted;
  if (more > 0) parts.push(`… and ${more} more`);
  return err("invalid_argument", `${tool}: ${parts.join("; ")}`, {
    fix: `Call ${tool} again with these arguments corrected.`,
  });
}

function valueAt(root: unknown, path: readonly PropertyKey[]): unknown {
  let v = root;
  for (const k of path)
    v =
      Array.isArray(v) && typeof k === "number"
        ? v[k]
        : isPlainObject(v) && typeof k === "string"
          ? v[k]
          : undefined;
  return v;
}

/** The call's first 20 issues in the order of the declared arguments, then the unknown ones in the order received; `omitted`: how many more. */
function issuesOf(
  error: z.ZodError,
  schema: ToolArgumentsSchema,
  plain: unknown,
): { issues: ArgumentIssue[]; omitted: number } {
  const issues: ArgumentIssue[] = [];
  let omitted = 0;
  for (const i of error.issues) {
    if (i.code === "unrecognized_keys") {
      const taken = i.keys.slice(0, Math.max(0, ISSUES_MAX - issues.length));
      omitted += i.keys.length - taken.length;
      const accepted = i.path.length === 0 ? Object.keys(schema.shape) : [];
      for (const k of taken) issues.push({ path: [...i.path, k], problem: "unknown", accepted });
    } else if (issues.length === ISSUES_MAX) omitted += 1;
    else if (i.code === "custom" && i.message === REQUIRED)
      issues.push({ path: i.path, problem: "required" });
    else if (i.code === "custom" && i.message === UNKNOWN)
      issues.push({ path: i.path, problem: "unknown", accepted: [] });
    else if (i.code === "custom" && i.message === UNCHECKED)
      issues.push({ path: i.path, problem: "unchecked" });
    else
      issues.push({
        path: i.path,
        problem: "mismatch",
        expected: expectedOf(i),
        received: receivedOf(i, plain),
      });
  }
  return { issues, omitted };
}

type ParsedToolArguments<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly issues: readonly ArgumentIssue[]; readonly omitted: number };

/** The arguments of a call read by `schema`, or every issue found; nothing is thrown, `decoded` is never changed. */
export function readToolArguments<S extends ToolArgumentsSchema>(
  schema: S,
  decoded: unknown,
): ParsedToolArguments<z.output<S>> {
  const r = schema.safeParse(decoded);
  return r.success ? { ok: true, value: r.data } : { ok: false, ...issuesOf(r.error, schema, decoded) };
}

/** The arguments of a call to `tool` read by `schema`, or the correction envelope to give back to the model. */
export function parseToolArguments<S extends ToolArgumentsSchema>(
  tool: string,
  schema: S,
  decoded: unknown,
): { readonly ok: true; readonly value: z.output<S> } | { readonly ok: false; readonly refusal: Dict } {
  const r = readToolArguments(schema, decoded);
  return r.ok ? r : { ok: false, refusal: invalidArguments(tool, r.issues, r.omitted) };
}

/** How the argument names or the required ones of `schema` differ from the published JSON Schema; `optionalAnyway`: arguments published as required that the tool reads when absent, by design. */
export function argumentNamesDisagreements(
  published: unknown,
  schema: ToolArgumentsSchema,
  optionalAnyway: readonly string[] = [],
): string[] {
  if (!isPlainObject(published) || !isPlainObject(published["properties"]))
    return ["published schema: no properties"];
  const names = Object.keys(published["properties"]);
  const publishedRequired = Array.isArray(published["required"]) ? published["required"].map(String) : [];
  const declared = Object.keys(schema.shape);
  const out = [
    ...names.filter((k) => !declared.includes(k)).map((k) => `${k}: published, not in the schema`),
    ...declared.filter((k) => !names.includes(k)).map((k) => `${k}: in the schema, not published`),
  ];
  for (const [k, argument] of Object.entries(schema.shape)) {
    const required = !z.safeParse(argument, undefined).success;
    const expected = publishedRequired.includes(k) && !optionalAnyway.includes(k);
    if (names.includes(k) && required !== expected)
      out.push(
        `${k}: ${required ? "required" : "optional"} in the schema, published ${expected ? "required" : "optional"}`,
      );
  }
  return out;
}

/** Throws when the argument names or the required ones of a tool's schema differ from its published definition: checked once, when the tool is built. */
export function checkArgumentNames(
  tool: string,
  published: unknown,
  schema: ToolArgumentsSchema,
  optionalAnyway: readonly string[] = [],
): void {
  const differences = argumentNamesDisagreements(published, schema, optionalAnyway);
  if (differences.length > 0)
    throw new Error(
      `${tool}: argument schema differs from its published definition: ${differences.join("; ")}`,
    );
}
