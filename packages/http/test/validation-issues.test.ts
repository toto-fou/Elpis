// SPDX-License-Identifier: MIT
/** packages/http/test/validation-issues.test.ts — the French message of each Zod failure, the location prefix and the input never echoed. */
import { ErreurValidation } from "@elpis/common";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { parseInput } from "../src";

/** The 422 items `schema` gives for `input` at `location`. */
function itemsOf(schema: z.ZodType, input: unknown, location: "body" | "query" | "path" = "body"): unknown {
  try {
    parseInput(location, schema, input);
  } catch (e) {
    if (e instanceof ErreurValidation) return e.erreurs;
    throw e;
  }
  throw new Error("the input was accepted");
}

/** `msg` of the single item `schema` gives for `input`. */
function messageOf(schema: z.ZodType, input: unknown): string {
  const items = itemsOf(schema, input);
  if (!Array.isArray(items) || items.length !== 1) throw new Error("expected one item");
  const item: unknown = items[0];
  if (item === null || typeof item !== "object" || !("msg" in item) || typeof item.msg !== "string")
    throw new Error("item without msg");
  return item.msg;
}

describe("parseInput", () => {
  it("gives the parsed value, defaults included", () => {
    expect(parseInput("body", z.object({ a: z.number().default(3) }), {})).toEqual({ a: 3 });
  });

  it("names a missing value 'champ requis', at any depth and for an absent body", () => {
    expect(messageOf(z.object({ a: z.string() }), {})).toBe("champ requis");
    expect(messageOf(z.object({ a: z.object({ b: z.number() }) }), { a: {} })).toBe("champ requis");
    expect(messageOf(z.object({ a: z.string() }), undefined)).toBe("champ requis");
  });

  it("names the expected type of a wrong one", () => {
    const table = {
      string: messageOf(z.string(), 1),
      number: messageOf(z.number(), "1"),
      int: messageOf(z.number().int(), 1.5),
      boolean: messageOf(z.boolean(), "true"),
      object: messageOf(z.object({}), []),
      record: messageOf(z.record(z.string(), z.number()), []),
      array: messageOf(z.array(z.number()), {}),
      tuple: messageOf(z.tuple([z.number()]), {}),
      null: messageOf(z.null(), 0),
      bigint: messageOf(z.bigint(), 1),
      "null for a string": messageOf(z.string(), null),
    };
    expect(table).toEqual({
      string: "type invalide (texte attendu)",
      number: "type invalide (nombre attendu)",
      int: "type invalide (entier attendu)",
      boolean: "type invalide (booléen attendu)",
      object: "type invalide (objet attendu)",
      record: "type invalide (objet attendu)",
      array: "type invalide (liste attendu)",
      tuple: "type invalide (liste attendu)",
      null: "type invalide (null attendu)",
      bigint: "type invalide",
      "null for a string": "type invalide (texte attendu)",
    });
  });

  it("names bounds, allowed values and everything else", () => {
    const table = {
      "too small": messageOf(z.number().min(2), 1),
      "too big": messageOf(z.string().max(1), "ab"),
      "unsafe integer": messageOf(z.number().int(), 2 ** 60),
      enum: messageOf(z.enum(["a", "b"]), "c"),
      literal: messageOf(z.literal("a"), "b"),
      format: messageOf(z.string().regex(/^a$/), "b"),
      "unknown key": messageOf(z.strictObject({ a: z.number() }), { a: 1, b: 2 }),
      union: messageOf(z.union([z.string(), z.number()]), true),
      refinement: messageOf(
        z.string().refine(() => false, "a message that is never shown"),
        "x",
      ),
      "multiple of": messageOf(z.number().multipleOf(2), 3),
    };
    expect(table).toEqual({
      "too small": "hors bornes",
      "too big": "hors bornes",
      "unsafe integer": "hors bornes",
      enum: "valeur non permise",
      literal: "valeur non permise",
      format: "valeur invalide",
      "unknown key": "valeur invalide",
      union: "valeur invalide",
      refinement: "valeur invalide",
      "multiple of": "valeur invalide",
    });
  });

  it("prefixes the location, keeps array indexes as numbers and never copies the input", () => {
    const schema = z.object({ items: z.array(z.object({ secret: z.number() })) });
    expect(itemsOf(schema, { items: [{ secret: 1 }, { secret: "hunter2" }] }, "query")).toEqual([
      {
        type: "invalid_type",
        loc: ["query", "items", 1, "secret"],
        msg: "type invalide (nombre attendu)",
        input: null,
      },
    ]);
  });

  it("lists every failure of the value in one error", () => {
    const schema = z.object({ a: z.string(), b: z.number() });
    expect(itemsOf(schema, { b: "x" })).toEqual([
      { type: "invalid_type", loc: ["body", "a"], msg: "champ requis", input: null },
      { type: "invalid_type", loc: ["body", "b"], msg: "type invalide (nombre attendu)", input: null },
    ]);
  });
});
