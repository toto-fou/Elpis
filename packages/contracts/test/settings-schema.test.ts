// SPDX-License-Identifier: MIT
/** packages/contracts/test/settings-schema.test.ts — the account settings schema is the single source of the writable keys. */
import { describe, expect, it } from "vitest";

import { schemaCorpsReglages, schemaReglages } from "../src/index";

describe("account settings schema", () => {
  it("server-owned keys are readable but not writable", () => {
    for (const key of [
      "sandbox_mode",
      "network_profile_id",
      "enable_model_selector",
      "sandbox_path_display",
    ]) {
      expect(Object.keys(schemaCorpsReglages.shape), key).not.toContain(key);
      expect(Object.keys(schemaReglages.shape), key).toContain(key);
    }
  });
});
