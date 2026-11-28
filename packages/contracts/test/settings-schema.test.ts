// SPDX-License-Identifier: MIT
/** packages/contracts/test/settings-schema.test.ts — the account settings schema is the single source of the writable keys. */
import { describe, expect, it } from "vitest";

import { schemaCorpsReglages, schemaReglages, USER_SETTING_KEYS } from "../src/index";

describe("account settings schema", () => {
  it("the writable keys are exactly the keys of the PUT body schema", () => {
    expect([...USER_SETTING_KEYS].sort()).toEqual(Object.keys(schemaCorpsReglages.shape).sort());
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
