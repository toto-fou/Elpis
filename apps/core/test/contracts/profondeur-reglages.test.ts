// SPDX-License-Identifier: MIT
/** apps/core/test/contracts/profondeur-reglages.test.ts — a settings body nested deeper than 128 levels is a 422 `too_big` (never a 500 at the write): 128 pass, 129 and 5,000 refused. */
import { parseInput } from "@elpis/http";
import { schemaCorpsReglages } from "@elpis/contracts";
import { describe, expect, it } from "vitest";

/** A settings document `levels` deep in all, the root object counting as one. */
function document(levels: number): Record<string, unknown> {
  let interieur: unknown = {};
  for (let i = 0; i < levels - 2; i++) interieur = { a: interieur };
  return { sampling_override: interieur };
}

describe("settings body depth", () => {
  it("128 levels pass", () => {
    expect(() => parseInput("body", schemaCorpsReglages, document(128))).not.toThrow();
  });

  it.each([129, 5000])("%i levels: 422 too_big on body, nothing echoed", (n) => {
    expect(() => parseInput("body", schemaCorpsReglages, document(n))).toThrow(
      expect.objectContaining({
        erreurs: [{ type: "too_big", loc: ["body"], msg: "out of bounds", input: null }],
      }),
    );
  });
});
