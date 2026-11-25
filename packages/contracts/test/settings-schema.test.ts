// SPDX-License-Identifier: MIT
/** packages/contracts/test/settings-schema.test.ts — the account settings schema is the single source of the writable keys and of the closed-choice sets. */
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { schemaCorpsReglages, schemaReglages, SETTING_CHOICES, USER_SETTING_KEYS } from "../src/index";

const unwrap = (s: z.ZodType): z.ZodType => (s instanceof z.ZodOptional ? (s.unwrap() as z.ZodType) : s);

describe("account settings schema", () => {
  it("the writable keys are exactly the keys of the PUT body schema", () => {
    expect([...USER_SETTING_KEYS].sort()).toEqual(Object.keys(schemaCorpsReglages.shape).sort());
  });

  it("every enum of the writable schema is listed in SETTING_CHOICES, with the same values", () => {
    const enums = Object.entries(schemaCorpsReglages.shape)
      .map(([key, s]) => [key, unwrap(s as z.ZodType)] as const)
      .filter((e): e is readonly [string, z.ZodEnum] => e[1] instanceof z.ZodEnum);
    expect(Object.keys(SETTING_CHOICES).sort()).toEqual(enums.map(([key]) => key).sort());
    for (const [key, e] of enums)
      expect(SETTING_CHOICES[key as keyof typeof SETTING_CHOICES]).toEqual(e.options);
  });

  it("server-owned keys are readable but not writable", () => {
    for (const key of [
      "sandbox_mode",
      "network_profile_id",
      "enable_model_selector",
      "sandbox_path_display",
    ]) {
      expect(USER_SETTING_KEYS.has(key as never), key).toBe(false);
      expect(Object.keys(schemaReglages.shape), key).toContain(key);
    }
  });
});
