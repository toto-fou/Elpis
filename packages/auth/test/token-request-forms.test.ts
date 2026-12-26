// SPDX-License-Identifier: MIT
/** packages/auth/test/token-request-forms.test.ts — a tool-token request as the route hands it over, one form at a time: the duration in days (number or text), the token name and the families. */
import { describe, expect, it } from "vitest";

import { nomPropre, validerDemandeOutils } from "../src/jetons";
import type { Politique } from "../src/jetons";

const POLICY: Politique = {
  tools_enabled: true,
  tools_families: ["fs", "shell", "git"],
  max_days: 0,
  max_per_user: 20,
};
const NOW = 1000;
const BOM = String.fromCodePoint(0xfeff);
const NBSP = String.fromCodePoint(0xa0);

/** Seconds from now to the expiry, `null` without one, or the refusal text. */
function expiry(days: number | string | undefined): number | null | string {
  try {
    const [, expire] = validerDemandeOutils(["fs"], days, POLICY, NOW);
    return expire === null ? null : expire - NOW;
  } catch (e) {
    return `refused: ${(e as Error).message}`;
  }
}

const DAYS: [string, number | string | undefined, number | null | string][] = [
  ["absent", undefined, null],
  ["0", 0, null],
  ["30", 30, 30 * 86400],
  ["7.5", 7.5, "refused: Invalid duration."],
  ["-1", -1, "refused: Invalid duration."],
  ['"30"', "30", 30 * 86400],
  ['" 30 "', " 30 ", 30 * 86400],
  ['"+30"', "+30", 30 * 86400],
  ['"30.0"', "30.0", "refused: Invalid duration."],
  ['"1_0"', "1_0", "refused: Invalid duration."],
  ["Arabic-Indic digits", "٣٠", "refused: Invalid duration."],
  ['""', "", "refused: Invalid duration."],
  ['"x"', "x", "refused: Invalid duration."],
  ["BOM before", `${BOM}30`, "refused: Invalid duration."],
  ["NEL after", "30\u0085", 30 * 86400],
];

const NAMES: [string, string, string][] = [
  ["spaces and tab", "  a \t b ", "a b"],
  ["no-break space", `a${NBSP}b`, "a b"],
  ["BOM before", `${BOM}a`, "a"],
  ["NEL inside", "a\u0085b", "a\u0085b"],
  ["empty", "", "outils"],
  ["blank", "  ", "outils"],
  ["90 letters", "é".repeat(90), "é".repeat(80)],
];

const FAMILIES: [string, string[], string[] | string][] = [
  ["padded", [" fs "], ["fs"]],
  ["twice", ["fs", "fs"], ["fs"]],
  ["policy order", ["git", "fs"], ["fs", "git"]],
  ["not allowed", ["chart"], "refused: Family not allowed: chart."],
  ["none", [], "refused: Tick at least one tool family."],
  ["BOM before", [`${BOM}fs`], ["fs"]],
];

describe("tool-token request forms", () => {
  it.each(DAYS)("days %s", (_label, days, expected) => {
    expect(expiry(days)).toBe(expected);
  });

  it.each(NAMES)("name: %s", (_label, name, expected) => {
    expect(nomPropre(name, "outils")).toBe(expected);
  });

  it.each(FAMILIES)("families: %s", (_label, families, expected) => {
    let got: string[] | string;
    try {
      got = validerDemandeOutils(families, undefined, POLICY, NOW)[0];
    } catch (e) {
      got = `refused: ${(e as Error).message}`;
    }
    expect(got).toEqual(expected);
  });
});
