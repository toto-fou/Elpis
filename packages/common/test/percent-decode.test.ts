// SPDX-License-Identifier: MIT
/** packages/common/test/percent-decode.test.ts — `percentDecode` over 6,000 seeded escape forms (dot and separator escapes, invalid and truncated UTF-8, encoded surrogates, malformed `%`, text around escapes), outputs recorded from CPython 3.13 `urllib.parse.unquote`. */
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { percentDecode } from "../src/url";

/** [input, CPython output ("=" for the input)]. */
const ROWS = JSON.parse(
  readFileSync(new URL("./percent-decode.golden.json", import.meta.url), "utf-8"),
) as readonly [string, string][];

describe("percentDecode golden", () => {
  it("every input decodes as CPython unquote does", () => {
    const differences = ROWS.filter(
      ([input, out]) => percentDecode(input) !== (out === "=" ? input : out),
    ).map(
      ([input, out]) =>
        `${JSON.stringify(input)}: ${JSON.stringify(out)} -> ${JSON.stringify(percentDecode(input))}`,
    );
    expect(differences.slice(0, 20)).toEqual([]);
  });

  it("the corpus holds forms decodeURIComponent refuses and forms it reads", () => {
    const refused = ROWS.filter(([input]) => {
      try {
        decodeURIComponent(input);
        return false;
      } catch (e) {
        if (e instanceof URIError) return true;
        throw e;
      }
    }).length;
    expect(ROWS.length).toBe(6000);
    expect(refused).toBeGreaterThan(4000);
    expect(ROWS.length - refused).toBeGreaterThan(1000);
  });
});
