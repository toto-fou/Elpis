// SPDX-License-Identifier: MIT
/** apps/core/test/llm/identifiers.test.ts — numeric identifiers of accounts, connectors and groups, and the allow-list of provider types read from config. */
import "./environnement-fournisseurs";

import { describe, expect, it } from "vitest";

import { allowedProviderTypes } from "../../src/llm/connecteurs";
import { parseId } from "../../src/llm/identifiers";

describe("parseId", () => {
  it("non-negative safe integers, bigint and ASCII digits; anything else is no identifier", () => {
    expect([3, 0, "12", " 7 ", "012", 5n].map(parseId)).toEqual([3, 0, 12, 7, 12, 5]);
    expect(
      [
        -1,
        3.5,
        "3.5",
        "+4",
        "-4",
        "1_0",
        "١٢",
        "",
        " ",
        "x",
        true,
        null,
        undefined,
        [],
        {},
        2 ** 53,
        -5n,
      ].map(parseId),
    ).toEqual(Array.from({ length: 17 }, () => null));
  });

  it("seeded proof: the result is a non-negative safe integer or null, whatever the value", () => {
    let seed = 0x2468ace;
    const next = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const pool: unknown[] = [
      0,
      1,
      -1,
      1.5,
      2 ** 53,
      2 ** 53 - 1,
      NaN,
      Infinity,
      "",
      "0",
      "9".repeat(20),
      " 5",
      "5 ",
      "a",
      [],
      {},
      null,
      undefined,
      true,
      7n,
      -7n,
      10n ** 30n,
    ];
    for (let i = 0; i < 10_000; i++) {
      const id = parseId(pool[Math.floor(next() * pool.length)]);
      expect(id === null || (Number.isSafeInteger(id) && id >= 0)).toBe(true);
    }
  });
});

describe("allowed provider types of the config", () => {
  it("a list of text; an item that is not a known text is left out, anything else gives none", () => {
    const read = (llm: unknown): string[] => allowedProviderTypes({ llm });
    expect(read({ allowed_provider_types: ["mistral", "nope", 5, ["openai"], { a: 1 }, "openai"] })).toEqual([
      "mistral",
      "openai",
    ]);
    expect([read("texte"), read({}), read({ allowed_provider_types: "openai" }), read(null)]).toEqual([
      [],
      [],
      [],
      [],
    ]);
  });
});
