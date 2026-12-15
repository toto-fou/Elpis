// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/beta.test.ts — beta features of the account: available by the admin, the entry's default, switched off and on by the account. */
import type { BetaFeature, BetaRegistry } from "@elpis/contracts";
import { describe, expect, it } from "vitest";
import { ref } from "vue";

import { createBeta } from "../../src/features/settings/beta";
import type { AppSettings } from "../../src/features/settings/types";

const FAKE = {
  fake: { accountDefault: true },
  shy: { accountDefault: false },
} as const satisfies BetaRegistry;
const id = (name: string): BetaFeature => name as BetaFeature;

describe("beta features", () => {
  it("on as the entry's default; the account's switch is kept in its settings; off while the admin has not made it available", () => {
    const settings = ref({} as AppSettings);
    const b = createBeta(settings, FAKE);
    expect([b.isBetaAvailable(id("fake")), b.isBetaOn(id("fake")), b.isBetaOn(id("shy"))]).toEqual([
      true,
      true,
      false,
    ]);
    b.setBeta(id("fake"), false);
    b.setBeta(id("shy"), true);
    expect(settings.value.beta_features).toEqual({ fake: false, shy: true });
    expect([b.isBetaOn(id("fake")), b.isBetaOn(id("shy"))]).toEqual([false, true]);
    b.setBeta(id("fake"), true);
    settings.value.beta = { fake: { available: false, enabled: true } } as unknown as AppSettings["beta"];
    expect([b.isBetaAvailable(id("fake")), b.isBetaOn(id("fake"))]).toEqual([false, false]);
  });

  it("a feature the registry does not list is off", () => {
    expect(createBeta(ref({} as AppSettings)).isBetaOn(id("fake"))).toBe(false);
  });
});
