// SPDX-License-Identifier: MIT
/** packages/http/src/json-body.ts — the request body read as JSON: strict UTF-8, standard JSON, well-formed strings; one 400 for anything unreadable. */
import type { FastifyRequest } from "fastify";
import { z } from "zod";

import { HttpError } from "./erreurs";
import { parseInput } from "./validation-issues";

type JsonBody = { readonly present: false } | { readonly present: true; readonly value: unknown };

/** The only text of an unreadable body (invalid JSON, not UTF-8, UTF-16 or UTF-32, NaN or Infinity, lone surrogate). */
const UNREADABLE_BODY = "Corps JSON invalide.";

/** Fatal on any byte sequence that is not UTF-8; a leading byte order mark is dropped. */
const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true });
/** A `\uD800`-`\uDFFF` escape: only then can a parsed string hold a lone surrogate. */
const SURROGATE_ESCAPE = /\\u[dD][89a-fA-F]/;

/** Every key and string of a parsed JSON value is well-formed UTF-16 (iterative: depth costs no stack). */
function isWellFormedValue(root: unknown): boolean {
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const value = stack.pop();
    if (typeof value === "string") {
      if (!value.isWellFormed()) return false;
    } else if (Array.isArray(value)) {
      for (const item of value) stack.push(item);
    } else if (value !== null && typeof value === "object") {
      for (const [key, item] of Object.entries(value)) {
        if (!key.isWellFormed()) return false;
        stack.push(item);
      }
    }
  }
  return true;
}

function decode(bytes: Uint8Array): string {
  try {
    return STRICT_UTF8.decode(bytes);
  } catch (e) {
    if (e instanceof TypeError) throw new HttpError(400, UNREADABLE_BODY);
    throw e;
  }
}

function parse(text: string): unknown {
  try {
    const value: unknown = JSON.parse(text);
    return value;
  } catch (e) {
    if (e instanceof SyntaxError) throw new HttpError(400, UNREADABLE_BODY);
    throw e;
  }
}

/** Nesting no body may exceed, whatever its schema: far above any real body, far below what `JSON.stringify` writes back (about 4,000 levels), so a deep body is a 422, never a 500 from a writer. */
const BODY_MAX_DEPTH = 1000;
const depthOnly = z.unknown().superRefine((value, ctx) => {
  const stack: [unknown, number][] = [[value, 0]];
  for (let top = stack.pop(); top !== undefined; top = stack.pop()) {
    const [v, depth] = top;
    if (v === null || typeof v !== "object") continue;
    if (depth >= BODY_MAX_DEPTH) {
      ctx.addIssue({
        code: "too_big",
        origin: "object",
        maximum: BODY_MAX_DEPTH,
        inclusive: true,
        message: "nesting too deep",
      });
      return;
    }
    for (const child of Array.isArray(v) ? v : Object.values(v))
      if (child !== null && typeof child === "object") stack.push([child, depth + 1]);
  }
});

/** The body as JSON whatever its Content-Type: absent when it has no bytes, else its value; anything unreadable is a 400 `Corps JSON invalide.`, nesting beyond the bound a 422. */
export function readJsonBody(req: Pick<FastifyRequest, "corpsBrut">): JsonBody {
  const bytes = req.corpsBrut;
  if (bytes.length === 0) return { present: false };
  const text = decode(bytes);
  const value = parse(text);
  if (SURROGATE_ESCAPE.test(text) && !isWellFormedValue(value)) throw new HttpError(400, UNREADABLE_BODY);
  parseInput("body", depthOnly, value);
  return { present: true, value };
}

/** The body parsed by `schema` (an absent body is `undefined`, so only an optional or defaulted schema accepts it): its value, a 400 when unreadable, or a 422 listing each failure. */
export function parseBody<S extends z.ZodType>(
  req: Pick<FastifyRequest, "corpsBrut">,
  schema: S,
): z.output<S> {
  const body = readJsonBody(req);
  const parsed = parseInput("body", schema, body.present ? body.value : undefined);
  return parsed;
}
