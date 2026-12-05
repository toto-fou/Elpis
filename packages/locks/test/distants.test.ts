// SPDX-License-Identifier: MIT
/** packages/locks/test/distants.test.ts — dossiers sur un système de fichiers réseau (fs-local du doctor) : recorded cases of systemesDistants replayed. */
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { SYSTEMES_DISTANTS, systemesDistants } from "../src/distants";

const V = JSON.parse(readFileSync(new URL("./vecteurs/distants.json", import.meta.url), "utf-8")) as {
  montages: Record<string, string>;
  systemes: string[];
  cas: { montages: string; chemins: string[]; distants: [string, string][] }[];
};

describe("systemesDistants", () => {
  it("the network file system types", () => {
    expect([...SYSTEMES_DISTANTS].sort()).toEqual(V.systemes);
  });

  // The "separateurs" case pins that only \n (and \r\n) end a line: a vertical tab or U+2028 does not.
  for (const c of V.cas)
    it(`${c.montages} : ${JSON.stringify(c.chemins)}`, () => {
      expect(systemesDistants(c.chemins, V.montages[c.montages])).toEqual(c.distants);
    });

  it("montages de cette machine : seuls des types réseau sont rendus", () => {
    const distants = systemesDistants(["/"], undefined);
    expect(distants).not.toBeNull();
    expect((distants ?? []).every(([, fs]) => SYSTEMES_DISTANTS.has(fs))).toBe(true);
  });
});
