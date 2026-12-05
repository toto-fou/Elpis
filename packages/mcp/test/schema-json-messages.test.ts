// SPDX-License-Identifier: MIT
/** packages/mcp/test/schema-json-messages.test.ts — the texts that tell the model (or the administrator) why a value does not match a JSON Schema, one keyword at a time, and the warnings of the tool-family list. */
import { describe, expect, it } from "vitest";

import { compilerSchema, meilleureErreur, parseFamilies } from "../src";

/** Row builder: keeps each row on its own line. */
const r = (
  label: string,
  schema: unknown,
  instance: unknown,
  message: string,
): [string, unknown, unknown, string] => [label, schema, instance, message];

const MESSAGES: [string, unknown, unknown, string][] = [
  r("type text", { type: "integer" }, "x", '"x" is not of type "integer"'),
  r("type null", { type: "string" }, null, 'null is not of type "string"'),
  r("type bool", { type: "string" }, true, 'true is not of type "string"'),
  r("type list", { type: "string" }, ["a", 1], '["a",1] is not of type "string"'),
  r(
    "type obj",
    { type: "string" },
    { a: 1, b: [true, null] },
    '{"a":1,"b":[true,null]} is not of type "string"',
  ),
  r("type multi", { type: ["integer", "null"] }, "x", '"x" is not of type "integer", "null"'),
  r("type float", { type: "string" }, 1.5, '1.5 is not of type "string"'),
  r(
    "type big integer",
    { type: "string" },
    123456789012345678901n,
    '123456789012345678901 is not of type "string"',
  ),
  r(
    "type big integer inside",
    { type: "string" },
    { n: [2n ** 70n] },
    '{"n":[1180591620717411303424]} is not of type "string"',
  ),
  r("enum", { enum: [1, "a", null, true] }, 2, '2 is not one of [1,"a",null,true]'),
  r("const", { const: { a: "b" } }, 1, '{"a":"b"} was expected'),
  r("minimum", { minimum: 3 }, 2, "2 is less than the minimum of 3"),
  r("exclusiveMaximum", { exclusiveMaximum: 3.5 }, 4, "4 is greater than or equal to the maximum of 3.5"),
  r("multipleOf", { multipleOf: 0.5 }, 0.3, "0.3 is not a multiple of 0.5"),
  r("minLength", { minLength: 2 }, "a", '"a" is too short'),
  r("maxItems", { maxItems: 1 }, [1, "b"], '[1,"b"] is too long'),
  r("minProperties", { minProperties: 2 }, { a: 1 }, '{"a":1} does not have enough properties'),
  r("uniqueItems", { uniqueItems: true }, ["a", "a"], '["a","a"] has non-unique elements'),
  r("required", { required: ["n"] }, {}, '"n" is a required property'),
  r("dependentRequired", { dependentRequired: { a: ["b"] } }, { a: 1 }, '"b" is a dependency of "a"'),
  r("pattern", { pattern: "^a" }, "b'c", '"b\'c" does not match "^a"'),
  r("not", { not: { type: "string" } }, "x", '"x" should not be valid under {"type":"string"}'),
  r("false schema", { properties: { a: false } }, { a: "v" }, 'False schema does not allow "v"'),
  r(
    "prefixItems extra",
    { prefixItems: [{}], items: false },
    [1, "deux", null],
    'Expected at most 1 item but found 2 extra: ["deux",null]',
  ),
  r(
    "patternProperties",
    { patternProperties: { "^a": {} }, additionalProperties: false },
    { "b'": 1, c: 2 },
    '"b\'", "c" do not match any of the regexes: "^a"',
  ),
  r(
    "additionalProperties",
    { additionalProperties: false },
    { x: 1, é: 2 },
    'Additional properties are not allowed ("x", "é" were unexpected)',
  ),
  r(
    "unevaluatedItems",
    { prefixItems: [{}], unevaluatedItems: false },
    [1, "x", false],
    'Unevaluated items are not allowed ("x", false were unexpected)',
  ),
  r(
    "oneOf",
    { oneOf: [{ type: "integer" }, { minimum: 0 }] },
    1,
    '1 is valid under each of {"minimum":0}, {"type":"integer"}',
  ),
  r("anyOf", { anyOf: [{ type: "integer" }] }, "s", '"s" is not valid under any of the given schemas'),
  r(
    "control chars",
    { type: "integer" },
    "a\nb\u0001é\u{1f600}",
    '"a\\nb\\u0001é😀" is not of type "integer"',
  ),
  r(
    "nested",
    { type: "object", properties: { n: { type: "integer" } } },
    { n: "x" },
    '"x" is not of type "integer"',
  ),
];

describe("messages of a value that does not match its schema", () => {
  it.each(MESSAGES)("%s", (_label, schema, instance, message) => {
    expect(meilleureErreur(compilerSchema(schema, "2020-12"), schema, instance)?.message).toBe(message);
  });
});

describe("warnings of the tool-family list", () => {
  it("unknown names and a list with no known name", () => {
    const warnings: string[] = [];
    parseFamilies("Bogus,-zz, 'q',x\ny", (w) => warnings.push(w));
    parseFamilies("bogus", (w) => warnings.push(w));
    expect(warnings).toEqual([
      'famille d\'outils inconnue ignorée : "bogus"',
      "famille d'outils inconnue ignorée : \"'q'\"",
      'famille d\'outils inconnue ignorée : "x\\ny"',
      'famille d\'outils inconnue ignorée : "zz"',
      "aucune famille connue dans \"Bogus,-zz, 'q',x\\ny\" → toutes les familles",
      'famille d\'outils inconnue ignorée : "bogus"',
      'aucune famille connue dans "bogus" → toutes les familles',
    ]);
  });
});
