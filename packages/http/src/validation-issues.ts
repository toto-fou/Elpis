// SPDX-License-Identifier: MIT
/** packages/http/src/validation-issues.ts — a Zod failure as the 422 list the interface shows (`loc : msg`, French messages, the input never echoed). */
import type { z } from "zod";

import { ErreurValidation } from "./erreurs";
import type { Emplacement } from "./erreurs";

/** One item of the 422 list. */
type ValidationItem = ErreurValidation["erreurs"][number];

/** Zod's `expected` type names, in the words the interface shows. */
const EXPECTED_NAMES: Readonly<Record<string, string>> = {
  string: "texte",
  number: "nombre",
  int: "entier",
  boolean: "booléen",
  object: "objet",
  record: "objet",
  array: "liste",
  tuple: "liste",
  null: "null",
};

/** French message of one issue (parsed with `reportInput`): an absent value is "champ requis" whatever type was expected. */
function messageOf(issue: z.core.$ZodIssue): string {
  switch (issue.code) {
    case "invalid_type": {
      if (issue.input === undefined) return "champ requis";
      const name = EXPECTED_NAMES[issue.expected];
      return name === undefined ? "type invalide" : `type invalide (${name} attendu)`;
    }
    case "too_small":
    case "too_big":
      return "hors bornes";
    case "invalid_value":
      return "valeur non permise";
    default:
      return "valeur invalide";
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
