// SPDX-License-Identifier: MIT
/** apps/frontend/test/studio/studio-openers.test.ts — the way into the Studio from Settings › Features, once the window is closed. */
import type { InjectionKey } from "vue";
import { afterEach, describe, expect, it } from "vitest";

import FeaturesTab from "../../src/components/settings/tabs/FeaturesTab.vue";
import { SETTINGS_DOMAIN_KEY } from "../../src/features/settings/domain";
import { demonter, etat, monter } from "../chat/page/montage";
import { settle } from "./fixtures";

afterEach(demonter);

/** Settings › Features › Images, on a window that closes or stays open when asked. */
function mountFeatures(closes: boolean) {
  const order: string[] = [];
  const settings = etat({
    settings: { image_ready: true, image_prefs: { ratio: "1:1", side: 1024, n: 1, enhance: false } },
    settingsSections: { features: "images" },
    features: {},
    imageStatus: { keep_per_user: 50, stored: 3 },
    imageFixedSizes: ["1024x1024"],
    imageMaxN: 1,
    showSettingsModal: true,
    closeSettings: async () => {
      order.push("closeSettings");
      await Promise.resolve();
      if (closes) settings["showSettingsModal"] = false;
    },
    openStudio: () => void order.push("openStudio"),
  });
  const host = monter(FeaturesTab, [[SETTINGS_DOMAIN_KEY as InjectionKey<object>, settings]]);
  return { host, order };
}

describe("the Studio from Settings", () => {
  it("opens from Settings only once the window is closed", async () => {
    const { host, order } = mountFeatures(true);
    host.querySelector<HTMLButtonElement>("[data-pref-studio]")?.click();
    await settle();
    expect(order).toEqual(["closeSettings", "openStudio"]);
  });

  it("stays in Settings when unsaved changes keep the window open", async () => {
    const { host, order } = mountFeatures(false);
    host.querySelector<HTMLButtonElement>("[data-pref-studio]")?.click();
    await settle();
    expect(order).toEqual(["closeSettings"]);
  });
});
