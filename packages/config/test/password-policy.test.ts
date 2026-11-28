// SPDX-License-Identifier: MIT
/** packages/config/test/password-policy.test.ts — `security.password_policy`: unset forms, written forms, and the unreadable ones never weaker than the default. */
import { describe, expect, it } from "vitest";

import { parseConfigFile } from "../src/config-file-schema";

const policy = (raw: unknown) =>
  parseConfigFile({ security: { password_policy: raw } }).file.security.password_policy;

describe("security.password_policy", () => {
  it("absent: no rule", () => {
    expect(parseConfigFile({}).file.security.password_policy).toEqual({
      min_length: 0,
      require_uppercase: false,
      require_lowercase: false,
      require_numbers: false,
      require_special: false,
    });
  });

  it("min_length: absent, null and a cleared field are unset; text numbers read; anything else is 12, traced", () => {
    const got = [undefined, null, "", "  ", 8, "8", 8.5, "x", true, [], {}].map(
      (v) => policy(v === undefined ? {} : { min_length: v }).min_length,
    );
    expect(got).toEqual([0, 0, 0, 0, 8, 8, 8, 12, 12, 12, 12]);
    const { fallbacks } = parseConfigFile({ security: { password_policy: { min_length: "x" } } });
    expect(fallbacks.map((f) => [f.path, f.restrictive])).toEqual([
      ["security.password_policy.min_length", true],
    ]);
  });

  it("each class: a written boolean as written, null off, anything unreadable required", () => {
    const got = [true, false, "false", "off", "1", 0, 1, null, "x", "", [], {}].map(
      (v) => policy({ require_uppercase: v }).require_uppercase,
    );
    expect(got).toEqual([true, false, false, false, true, false, true, false, true, true, true, true]);
    for (const key of ["require_lowercase", "require_numbers", "require_special"] as const)
      expect(policy({ [key]: "x" })[key]).toBe(true);
  });

  it("a section that is not an object reads as the default policy", () => {
    expect(policy("x").min_length).toBe(0);
    expect(policy(null).require_special).toBe(false);
  });
});
