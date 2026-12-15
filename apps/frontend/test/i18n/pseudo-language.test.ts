// SPDX-License-Identifier: MIT
/** apps/frontend/test/i18n/pseudo-language.test.ts — zones moved to the catalogues, shown in the en-XA pseudo-language: every visible text and every title or aria-label is marked, so none is written in the code. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { nextTick } from "vue";
import type { InjectionKey } from "vue";

import SettingsRail from "../../src/components/settings/SettingsRail.vue";
import { SETTINGS_DOMAIN_KEY } from "../../src/features/settings/domain";
import { changeLanguage } from "../../src/platform/i18n";
import { demonter, etat, monter } from "../chat/page/montage";
import { unmarked } from "./pseudo";

beforeEach(async () => {
  await changeLanguage("en-XA");
});
afterEach(async () => {
  demonter();
  await changeLanguage("fr");
});

describe("pseudo-language", () => {
  it("Settings rail", async () => {
    const rg = { settingsTab: "profile", settingsSections: {} };
    const h = monter(SettingsRail, [[SETTINGS_DOMAIN_KEY as InjectionKey<object>, etat(rg)]]);
    await nextTick();
    expect(unmarked(h, [])).toEqual([]);
  });
});
