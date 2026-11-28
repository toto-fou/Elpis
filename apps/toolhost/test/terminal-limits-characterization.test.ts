// SPDX-License-Identifier: MIT
/** apps/toolhost/test/terminal-limits-characterization.test.ts — the terminal limit read from the environment (`PTY_MAX_PER_USER`) and the default name of a new session, form by form (recorded from the code of 28/11 before the typed readers). */
import { describe, expect, it } from "vitest";

import { ptyMaxParCompte } from "../src/terminal/pty";
import { nomParDefaut } from "../src/terminal/sessions";

// prettier-ignore
const LIMITS: [string | undefined, number][] = [
  [undefined, 6], ["6", 6], [" 6 ", 6], ["0", 0], ["", 6], [" ", 6], ["x", 6], ["1.5", 6], ["-1", -1], ["1_0", 10],
  ["٣", 3], ["99999999999999999999", 100000000000000000000], ["+6", 6], ["6\n", 6], ["1e1", 6],
];

// prettier-ignore
const NAMES: [string[], string][] = [
  [[], "Terminal 1"], [["Terminal 1"], "Terminal 2"], [["Terminal 2", "Terminal 1"], "Terminal 3"],
  [["Terminal 1", "Terminal 3"], "Terminal 2"], [["terminal 1"], "Terminal 1"], [["Terminal 01"], "Terminal 2"],
  [["Terminal 0"], "Terminal 1"], [["  Terminal 2  "], "Terminal 1"], [["Terminal 1 bis"], "Terminal 1"],
  [["Terminal"], "Terminal 1"], [["Terminal 99999999999999999999"], "Terminal 1"], [["Terminal ٣"], "Terminal 1"],
  [["Terminal 1", "Mon terminal"], "Terminal 2"], [["Terminal 1", "Terminal 1"], "Terminal 2"],
  [["Terminal 4294967296"], "Terminal 1"],
];

describe("terminal limits and names", () => {
  it.each(LIMITS)("PTY_MAX_PER_USER %j", (value, expected) => {
    expect(ptyMaxParCompte(value === undefined ? {} : { PTY_MAX_PER_USER: value })).toBe(expected);
  });

  it.each(NAMES)("default name after %j", (names, expected) => {
    expect(nomParDefaut(names)).toBe(expected);
  });
});
