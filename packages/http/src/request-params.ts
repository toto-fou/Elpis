// SPDX-License-Identifier: MIT
/** packages/http/src/request-params.ts — path and query parameters read as text and parsed by one schema per parameter; the text forms they accept live here only. */
import type { FastifyRequest } from "fastify";
import { z } from "zod";

import { ErreurValidation } from "./erreurs";
import { analyserRequete, decouperCible } from "./url";
import { parseAt } from "./validation-issues";

/** A schema per parameter name; a raw value is a string, or `undefined` when the request does not have it. */
type ParamShape = Readonly<Record<string, z.ZodType<unknown, string | undefined>>>;

type Parsed<S extends ParamShape> = z.output<z.ZodObject<S>>;

interface ParamsSpec<P extends ParamShape, Q extends ParamShape> {
  readonly path?: P;
  readonly query?: Q;
}

interface Params<P extends ParamShape, Q extends ParamShape> {
  readonly path: Parsed<P>;
  readonly query: Parsed<Q>;
}

/** Inclusive bounds of a number, or of a text's length in UTF-16 code units. */
interface ParamBounds {
  readonly min?: number;
  readonly max?: number;
}

const INTEGER_TEXT = /^-?[0-9]+$/;
const NUMBER_TEXT = /^-?[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$/;
/** The boolean words a parameter accepts, compared in lower case. */
const TRUE_WORDS: ReadonlySet<string> = new Set(["1", "t", "y", "on", "yes", "true"]);
const FALSE_WORDS: ReadonlySet<string> = new Set(["0", "f", "n", "no", "off", "false"]);

function boundedNumber(schema: z.ZodNumber, bounds: ParamBounds): z.ZodNumber {
  let out = schema;
  if (bounds.min !== undefined) out = out.min(bounds.min);
  if (bounds.max !== undefined) out = out.max(bounds.max);
  return out;
}

/** Text matching `pattern` read as a number (`-0` as 0); anything else is an `invalid_type` issue. */
function numberFromText(pattern: RegExp, expected: "int" | "number"): z.ZodType<number, string> {
  return z.string().transform((text, ctx) => {
    if (pattern.test(text)) return Number(text) + 0;
    ctx.issues.push({ code: "invalid_type", expected, input: text });
    return z.NEVER;
  });
}

/** A safe integer written in ASCII digits with an optional leading `-` (`" 5 "`, `"+5"`, `"5.0"`, `"1_000"` are refused). */
export function intParam(bounds: ParamBounds = {}): z.ZodType<number, string> {
  return numberFromText(INTEGER_TEXT, "int").pipe(boundedNumber(z.number().int(), bounds));
}

/** A finite number written as JSON writes it, leading zeros allowed (`"inf"`, `"nan"`, `".5"`, `"+5"` are refused). */
export function numberParam(bounds: ParamBounds = {}): z.ZodType<number, string> {
  return numberFromText(NUMBER_TEXT, "number").pipe(boundedNumber(z.number(), bounds));
}

/** A boolean word: `1 t y on yes true` or `0 f n no off false`, any letter case, nothing around it. */
export function boolParam(): z.ZodType<boolean, string> {
  return z.string().transform((text, ctx) => {
    const word = text.toLowerCase();
    if (TRUE_WORDS.has(word)) return true;
    if (FALSE_WORDS.has(word)) return false;
    ctx.issues.push({ code: "invalid_type", expected: "boolean", input: text });
    return z.NEVER;
  });
}

/** The text as sent, empty included. */
export function textParam(bounds: ParamBounds = {}): z.ZodType<string, string> {
  let out = z.string();
  if (bounds.min !== undefined) out = out.min(bounds.min);
  if (bounds.max !== undefined) out = out.max(bounds.max);
  return out;
}

/** Own string value of `key`, `undefined` when absent. */
function ownText(record: unknown, key: string): string | undefined {
  if (record === null || typeof record !== "object" || !Object.hasOwn(record, key)) return undefined;
  const value: unknown = Reflect.get(record, key);
  return typeof value === "string" ? value : undefined;
}

/** The raw values of the shape's keys that the request has (a repeated query key gives its last value). */
function rawValues(
  shape: ParamShape | undefined,
  read: (key: string) => string | undefined,
): Record<string, string> {
  const entries: [string, string][] = [];
  for (const key of Object.keys(shape ?? {})) {
    const value = read(key);
    if (value !== undefined) entries.push([key, value]);
  }
  return Object.fromEntries(entries);
}

/** The route's path and query parameters parsed together: one 422 lists every failure of both; unknown query keys are ignored. */
export function parseParams<
  P extends ParamShape = Record<never, never>,
  Q extends ParamShape = Record<never, never>,
>(req: Pick<FastifyRequest, "params" | "originalUrl">, spec: ParamsSpec<P, Q>): Params<P, Q> {
  const pairs = analyserRequete(decouperCible(req.originalUrl).requete);
  const lastValues = new Map(pairs);
  const path = parseAt(
    "path",
    z.object(spec.path),
    rawValues(spec.path, (key) => ownText(req.params, key)),
  );
  const query = parseAt(
    "query",
    z.object(spec.query),
    rawValues(spec.query, (key) => lastValues.get(key)),
  );
  if (!path.success || !query.success) {
    throw new ErreurValidation([...(path.success ? [] : path.items), ...(query.success ? [] : query.items)]);
  }
  return { path: path.data, query: query.data };
}
