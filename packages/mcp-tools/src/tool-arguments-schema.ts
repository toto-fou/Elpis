// SPDX-License-Identifier: MIT
/** packages/mcp-tools/src/tool-arguments-schema.ts — what a tool accepts from the model: one constructor per argument kind (each names the forms it reads), the parse of a call's arguments, and the correction envelope given back to the model. */
import { trimWhiteSpace } from "@elpis/config";
import type { Dict } from "@elpis/common";
import { z } from "zod";

import { err } from "./boite";

/** Message of the issue an absent argument raises; every other issue message is what was expected. */
const REQUIRED = "required";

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
      ctx.addIssue({ code: "custom", message: expected });
      return z.NEVER;
    });
}

const INTEGER_TEXT = /^[+-]?[0-9]+(?:\.0+)?$/u;
const DECIMAL_TEXT = /^[+-]?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/u;

/** A whole number written in JSON (`5`, `5.0`) or as text of ASCII digits with an optional sign, optional `.0` and surrounding white space (`"5"`, `" +5 "`, `"5.0"`); `min`/`max` bound it. Not `true`, `"1_000"`, other digits, fractions or integers beyond 2^53. */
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
    const bare = typeof v === "string" ? trimWhiteSpace(v) : null;
    const n = typeof v === "number" ? v : bare !== null && INTEGER_TEXT.test(bare) ? Number(bare) : NaN;
    if (!Number.isSafeInteger(n) || (min !== undefined && n < min) || (max !== undefined && n > max))
      return undefined;
    return n === 0 ? 0 : n;
  });
}

/** A finite JSON number, or a decimal written as text (`"2.5"`, `" 1e3 "`). Not booleans, `"nan"`, `"inf"` or `"1_0.5"`. */
export function number(): ArgumentSchema<number> {
  return reader("a number", (v) => {
    const bare = typeof v === "string" ? trimWhiteSpace(v) : null;
    const n = typeof v === "number" ? v : bare !== null && DECIMAL_TEXT.test(bare) ? Number(bare) : NaN;
    return Number.isFinite(n) ? n : undefined;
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

/** One of `values` exactly: no case folding, no trimming. */
export function choice<const V extends readonly string[]>(...values: V): ArgumentSchema<V[number]> {
  const expected = `one of ${values.map((v) => JSON.stringify(v)).join(", ")}`;
  return reader(expected, (v) => values.find((c) => c === v));
}

/** Any JSON value, handed over as decoded: the tool reads it itself (Office documents, chart data). Only its absence is refused. */
export function forwarded(): ArgumentSchema<unknown> {
  return reader("a value", (v) => v);
}

/** Reads `value` with `schema`; its issues are re-raised under `at`. */
function readPart<T>(
  schema: ArgumentSchema<T>,
  value: unknown,
  at: PropertyKey,
  ctx: z.RefinementCtx,
): T | undefined {
  const r = schema.safeParse(value);
  if (r.success) return r.data;
  for (const issue of r.error.issues)
    ctx.addIssue({ code: "custom", message: issue.message, path: [at, ...issue.path] });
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
      let refused = false;
      items.forEach((x, i) => {
        const r = readPart(item, x, i, ctx);
        if (r === undefined) refused = true;
        else out.push(r);
      });
      return refused ? z.NEVER : out;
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
      let refused = false;
      for (const [k, x] of Object.entries(v)) {
        const r = readPart(value, x, k, ctx);
        if (r === undefined) refused = true;
        else out.push([k, r]);
      }
      return refused ? z.NEVER : Object.fromEntries(out);
    });
}

/** Decoded arguments as plain JSON values: a number object (the float wrapper of the "valeurs" decoding) reads as its primitive; a long integer stays a `bigint`, which the number readers refuse. */
function plainJson(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(plainJson);
  if (isPlainObject(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plainJson(x)]));
  if (v !== null && typeof v === "object") {
    const primitive: unknown = v.valueOf();
    if (typeof primitive === "number") return primitive;
  }
  return v;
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
    };

const ECHO_MAX = 50;

/** The received value as JSON text of at most 50 characters (long integers as digits, non-finite numbers by name). */
function echo(v: unknown): string {
  const json =
    typeof v === "bigint" || (typeof v === "number" && !Number.isFinite(v))
      ? String(v)
      : (JSON.stringify(v, (_k, x: unknown) =>
          typeof x === "bigint" || (typeof x === "number" && !Number.isFinite(x)) ? String(x) : x,
        ) ?? String(v));
  const chars = Array.from(json);
  return chars.length <= ECHO_MAX ? json : `${chars.slice(0, ECHO_MAX - 1).join("")}…`;
}

function describe(issue: ArgumentIssue): string {
  const at = issue.path.length === 0 ? "arguments" : issue.path.map(String).join(".");
  if (issue.problem === "required") return `${at}: required`;
  if (issue.problem === "unknown")
    return issue.accepted.length === 0
      ? `${at}: unknown argument`
      : `${at}: unknown argument (accepted: ${issue.accepted.join(", ")})`;
  return `${at}: expected ${issue.expected}, got ${echo(issue.received)}`;
}

/** The correction given back to the model for a call refused because of its arguments (one envelope for every tool). */
export function invalidArguments(tool: string, issues: readonly ArgumentIssue[]): Dict {
  return err("invalid_argument", `${tool}: ${issues.map(describe).join("; ")}`, {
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

/** The call's issues in the order of the declared arguments, then the unknown ones in the order received. */
function issuesOf(error: z.ZodError, schema: ToolArgumentsSchema, plain: unknown): ArgumentIssue[] {
  return error.issues.flatMap((i): ArgumentIssue[] => {
    if (i.code === "unrecognized_keys")
      return i.keys.map((k) => ({
        path: [...i.path, k],
        problem: "unknown",
        accepted: i.path.length === 0 ? Object.keys(schema.shape) : [],
      }));
    if (i.code === "custom" && i.message === REQUIRED) return [{ path: i.path, problem: "required" }];
    const expected = i.code === "invalid_type" && i.expected === "object" ? "an object" : i.message;
    return [{ path: i.path, problem: "mismatch", expected, received: valueAt(plain, i.path) }];
  });
}

type ParsedToolArguments<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly issues: readonly ArgumentIssue[] };

/** The arguments of a call read by `schema`, or every issue found; nothing is thrown, `decoded` is never changed. */
export function readToolArguments<S extends ToolArgumentsSchema>(
  schema: S,
  decoded: unknown,
): ParsedToolArguments<z.output<S>> {
  const plain = plainJson(decoded);
  const r = schema.safeParse(plain);
  return r.success ? { ok: true, value: r.data } : { ok: false, issues: issuesOf(r.error, schema, plain) };
}

/** The arguments of a call to `tool` read by `schema`, or the correction envelope to give back to the model. */
export function parseToolArguments<S extends ToolArgumentsSchema>(
  tool: string,
  schema: S,
  decoded: unknown,
): { readonly ok: true; readonly value: z.output<S> } | { readonly ok: false; readonly refusal: Dict } {
  const r = readToolArguments(schema, decoded);
  return r.ok ? r : { ok: false, refusal: invalidArguments(tool, r.issues) };
}
