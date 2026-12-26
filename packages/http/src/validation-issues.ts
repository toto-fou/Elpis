// SPDX-License-Identifier: MIT
/** packages/http/src/validation-issues.ts — a Zod failure as the 422 list the interface shows (`loc: msg`, the input never echoed). */
import type { z } from "zod";

import { ErreurValidation } from "./erreurs";
import type { Emplacement } from "./erreurs";

/** One item of the 422 list. */
type ValidationItem = ErreurValidation["erreurs"][number];

/** Zod's `expected` type names, in plain words. */
const EXPECTED_NAMES: Readonly<Record<string, string>> = {
  string: "text",
  number: "number",
  int: "integer",
  boolean: "boolean",
  object: "object",
  record: "object",
  array: "list",
  tuple: "list",
  null: "null",
};

/** Message of one issue (parsed with `reportInput`): an absent value is "field required" whatever type was expected. */
function messageOf(issue: z.core.$ZodIssue): string {
  switch (issue.code) {
    case "invalid_type": {
      if (issue.input === undefined) return "field required";
      const name = EXPECTED_NAMES[issue.expected];
      return name === undefined ? "invalid type" : `invalid type (${name} expected)`;
    }
    case "too_small":
    case "too_big":
      return "out of bounds";
    case "invalid_value":
      return "value not allowed";
    default:
      return "invalid value";
  }
}

type ParseAtResult<T> =
  | { readonly success: true; readonly data: T }
  | { readonly success: false; readonly items: ValidationItem[] };

/** `schema` applied to `input` read at `location`: the parsed value, or its 422 items (`input: null`, the value never copied). */
export function parseAt<S extends z.ZodType>(
  location: Emplacement,
  schema: S,
  input: unknown,
): ParseAtResult<z.output<S>> {
  const result = schema.safeParse(input, { reportInput: true });
  if (result.success) return { success: true, data: result.data };
  const items = result.error.issues.map((issue) => ({
    type: issue.code,
    loc: [location, ...issue.path.map((key) => (typeof key === "number" ? key : String(key)))],
    msg: messageOf(issue),
    input: null,
  }));
  return { success: false, items };
}

/** `schema` applied to `input` read at `location` (a body, a multipart form…): the parsed value, or a 422 `ErreurValidation`. */
export function parseInput<S extends z.ZodType>(
  location: Emplacement,
  schema: S,
  input: unknown,
): z.output<S> {
  const result = parseAt(location, schema, input);
  if (result.success) return result.data;
  throw new ErreurValidation(result.items);
}
