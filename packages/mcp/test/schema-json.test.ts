// SPDX-License-Identifier: MIT
/** packages/mcp/test/schema-json.test.ts — validation des sorties structurées : brouillon de `$schema`, messages, ordre et meilleure erreur de python-jsonschema (vecteurs Python). */
import { describe, expect, it } from "vitest";

import { compilerSchema, erreursSchema, meilleureErreur } from "../src";
import { lireVecteurs } from "./aides";

type Dict = Record<string, unknown>;

const CAS = lireVecteurs<{ schemas_sortie: Dict[] }>("mcp-paquet").schemas_sortie;

/** Values in the messages are spelled as JSON (the vector holds their Python repr): each recorded text and the text sent now. */
const JSON_SPELLING = new Map<string, string>([
  ["'x' is not of type 'integer'", '"x" is not of type "integer"'],
  ["'y' is not of type 'integer'", '"y" is not of type "integer"'],
  ["1 is not of type 'string'", '1 is not of type "string"'],
  ["'ab' is too short", '"ab" is too short'],
  ["'a' is expected to be empty", '"a" is expected to be empty'],
  ["'' should be non-empty", '"" should be non-empty'],
  ["'abc' is too long", '"abc" is too long'],
  ["[1, 2] is too long", "[1,2] is too long"],
  ["[1, 1] has non-unique elements", "[1,1] has non-unique elements"],
  ["{'a': 1} does not have enough properties", '{"a":1} does not have enough properties'],
  ["{'a': 1} is expected to be empty", '{"a":1} is expected to be empty'],
  ["{'a': 1, 'b': 2} has too many properties", '{"a":1,"b":2} has too many properties'],
  ["'b' is a dependency of 'a'", '"b" is a dependency of "a"'],
  ["'c' is a dependency of 'a'", '"c" is a dependency of "a"'],
  ["'x' should not be valid under {'type': 'string'}", '"x" should not be valid under {"type":"string"}'],
  [
    "[1, 2] does not contain items matching the given schema",
    "[1,2] does not contain items matching the given schema",
  ],
  ["Expected at most 1 item but found 2 extra: [2, 3]", "Expected at most 1 item but found 2 extra: [2,3]"],
  ["Expected at most 1 item but found 1 extra: 'deux'", 'Expected at most 1 item but found 1 extra: "deux"'],
  [
    "'c', 'd' do not match any of the regexes: '^a', '^b'",
    '"c", "d" do not match any of the regexes: "^a", "^b"',
  ],
  ["'z' does not match any of the regexes: '^a'", '"z" does not match any of the regexes: "^a"'],
  [
    "Additional properties are not allowed ('x', 'y' were unexpected)",
    'Additional properties are not allowed ("x", "y" were unexpected)',
  ],
  [
    "Unevaluated properties are not allowed ('x', 'y' were unexpected)",
    'Unevaluated properties are not allowed ("x", "y" were unexpected)',
  ],
  ["[] is not of type 'object'", '[] is not of type "object"'],
  ["'v' is a required property", '"v" is a required property'],
  ["'w' is a required property", '"w" is a required property'],
  ["'a' is a required property", '"a" is a required property'],
  ["'b' is a required property", '"b" is a required property'],
  ["3 is not one of [1, 2]", "3 is not one of [1,2]"],
  ["'a' is not of type 'integer'", '"a" is not of type "integer"'],
  ["'s' is not of type 'integer'", '"s" is not of type "integer"'],
  ["Expected at most 0 items but found 2 extra: [1, 2]", "Expected at most 0 items but found 2 extra: [1,2]"],
]);

/** A recorded error with its message as sent now. */
function spelledAsJson(e: unknown): unknown {
  if (typeof e !== "object" || e === null || !("message" in e) || typeof e.message !== "string") return e;
  return { ...e, message: JSON_SPELLING.get(e.message) ?? e.message };
}

describe("schémas de sortie (jsonschema)", () => {
  it("couvre les mots-clés, brouillons et cas d'erreur de schéma", () => {
    expect(CAS.length).toBeGreaterThan(45);
  });

  for (const [i, c] of CAS.entries()) {
    it(`${i} ${JSON.stringify(c["schema"]).slice(0, 90)}`, () => {
      if (c["schema_invalide"]) {
        expect(() => compilerSchema(c["schema"])).toThrow();
        return;
      }
      const valider = compilerSchema(c["schema"]);
      if (c["brouillon"] === "Draft4Validator") {
        expect(valider).toBeNull();
        expect(meilleureErreur(valider, c["schema"], c["instance"])).toBeNull();
        return;
      }
      expect(erreursSchema(valider, c["schema"], c["instance"])).toEqual(
        (c["toutes"] as unknown[]).map(spelledAsJson),
      );
      expect(meilleureErreur(valider, c["schema"], c["instance"])).toEqual(spelledAsJson(c["meilleure"]));
    });
  }

  it("brouillon imposé (manifeste : Draft202012Validator quel que soit $schema)", () => {
    const schema = { $schema: "http://json-schema.org/draft-07/schema#", prefixItems: [{ type: "integer" }] };
    expect(erreursSchema(compilerSchema(schema, "2020-12"), schema, ["a"])).toEqual([
      { chemin: [0], message: '"a" is not of type "integer"' },
    ]);
    expect(erreursSchema(compilerSchema(schema), schema, ["a"])).toEqual([]);
  });

  it("une compilation par schéma : même `$id` recompilable", () => {
    const schema = { $id: "https://exemple.invalid/s.json", type: "integer" };
    expect(erreursSchema(compilerSchema(schema), schema, "x")).toHaveLength(1);
    expect(erreursSchema(compilerSchema(schema), schema, "x")).toHaveLength(1);
  });
});
