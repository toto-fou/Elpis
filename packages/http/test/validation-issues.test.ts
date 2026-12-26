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
    expect(messageOf(z.object({ a: z.string() }), {})).toBe("field required");
    expect(messageOf(z.object({ a: z.object({ b: z.number() }) }), { a: {} })).toBe("field required");
    expect(messageOf(z.object({ a: z.string() }), undefined)).toBe("field required");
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
      string: "invalid type (text expected)",
      number: "invalid type (number expected)",
      int: "invalid type (integer expected)",
      boolean: "invalid type (boolean expected)",
      object: "invalid type (object expected)",
      record: "invalid type (object expected)",
      array: "invalid type (list expected)",
      tuple: "invalid type (list expected)",
      null: "invalid type (null expected)",
      bigint: "invalid type",
      "null for a string": "invalid type (text expected)",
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
      "too small": "out of bounds",
      "too big": "out of bounds",
      "unsafe integer": "out of bounds",
      enum: "value not allowed",
      literal: "value not allowed",
      format: "invalid value",
      "unknown key": "invalid value",
      union: "invalid value",
      refinement: "invalid value",
      "multiple of": "invalid value",
    });
  });

  it("prefixes the location, keeps array indexes as numbers and never copies the input", () => {
    const schema = z.object({ items: z.array(z.object({ secret: z.number() })) });
    expect(itemsOf(schema, { items: [{ secret: 1 }, { secret: "hunter2" }] }, "query")).toEqual([
      {
        type: "invalid_type",
        loc: ["query", "items", 1, "secret"],
        msg: "invalid type (number expected)",
        input: null,
      },
    ]);
  });

  it("lists every failure of the value in one error", () => {
    const schema = z.object({ a: z.string(), b: z.number() });
    expect(itemsOf(schema, { b: "x" })).toEqual([
      { type: "invalid_type", loc: ["body", "a"], msg: "field required", input: null },
      { type: "invalid_type", loc: ["body", "b"], msg: "invalid type (number expected)", input: null },
    ]);
  });
});
