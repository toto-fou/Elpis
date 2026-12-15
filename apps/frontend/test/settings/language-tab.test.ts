// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/language-tab.test.ts — Settings › Language: the offered languages, the choice passed on, and a single language locked with "ask your administrator". */
import { createApp, h, reactive } from "vue";
import type { App } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import LanguageTab from "../../src/components/settings/tabs/LanguageTab.vue";
import { SETTINGS_DOMAIN_KEY } from "../../src/features/settings/domain";
import type { SettingsDomain } from "../../src/features/settings/domain";

let app: App | null = null;
afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

function mount(several: boolean) {
  const chooseLanguage = vi.fn();
  const domain = reactive({
    chosenLanguage: "fr",
    languagesOffered: several
      ? [
          { code: "fr", name: "Français" },
          { code: "en", name: "English" },
        ]
      : [{ code: "fr", name: "Français" }],
    severalLanguages: several,
    chooseLanguage,
  }) as unknown as SettingsDomain;
  const host = document.createElement("div");
  document.body.appendChild(host);
  app = createApp({ render: () => h(LanguageTab) });
  app.provide(SETTINGS_DOMAIN_KEY, domain);
  app.mount(host);
  return { host, chooseLanguage };
}

describe("Settings › Language", () => {
  it("offers each offered language, the current one selected, and passes the choice on", () => {
    const { host, chooseLanguage } = mount(true);
    const select = host.querySelector<HTMLSelectElement>("#set-langue")!;
    expect(select.disabled).toBe(false);
    expect([...select.options].map((o) => o.value)).toEqual(["fr", "en"]);
    expect(select.value).toBe("fr");
    select.value = "en";
    select.dispatchEvent(new Event("change"));
    expect(chooseLanguage).toHaveBeenCalledWith("en");
  });

  it("a single language: the choice is locked and says to ask the administrator", () => {
    const { host } = mount(false);
    expect(host.querySelector<HTMLSelectElement>("#set-langue")!.disabled).toBe(true);
    expect(host.querySelector("#set-langue-aide")!.textContent).toContain("administrat");
  });
});
