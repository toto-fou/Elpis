// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/language-menu.test.ts — the console's account menu: the language choice shown when several languages are offered, the current one checked, a click saves the choice. */
import { createApp, defineComponent, h, nextTick } from "vue";
import type { App } from "vue";
import { afterEach, describe, expect, it } from "vitest";

import ConsoleSidebar from "../../src/components/admin/ConsoleSidebar.vue";
import { ADMIN_KEY } from "../../src/features/admin/domain";
import type { AdminDomain } from "../../src/features/admin/domain";
import { NAV_ADMIN } from "../../src/features/admin/registry";

let app: App | null = null;
afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

function mount(severalLanguages: boolean): { hote: HTMLElement; choisies: string[] } {
  const choisies: string[] = [];
  const adm = {
    showSidebar: true,
    adminNav: NAV_ADMIN.entries,
    adminPage: NAV_ADMIN.pages["images"],
    adminTab: "images",
    adminIsAdmin: true,
    overviewAttention: 0,
    settings: { assistant_name: "Elpis" },
    user: { username: "alice", role: "admin" },
    APP_SKINS: [],
    mainAppUrl: "/",
    adminMeOpen: true,
    severalLanguages,
    languagesOffered: [
      { code: "fr", name: "Français" },
      { code: "en", name: "English" },
    ],
    chosenLanguage: "en",
    setLanguage: (code: string) => {
      choisies.push(code);
      return Promise.resolve(true);
    },
    goAdminPage: () => Promise.resolve(true),
    goAdminEntry: () => undefined,
    openPalette: () => undefined,
  } as unknown as AdminDomain;
  const hote = document.createElement("div");
  document.body.appendChild(hote);
  app = createApp(defineComponent({ setup: () => () => h(ConsoleSidebar) }));
  app.provide(ADMIN_KEY, adm);
  app.mount(hote);
  return { hote, choisies };
}

const languages = (hote: HTMLElement): HTMLButtonElement[] =>
  [...hote.querySelectorAll<HTMLButtonElement>(".adm-menu__item")].filter((b) =>
    ["Français", "English"].includes(b.textContent?.trim() ?? ""),
  );

describe("console account menu: language", () => {
  it("each language offered, the current one checked; a click saves", async () => {
    const { hote, choisies } = mount(true);
    await nextTick();
    const items = languages(hote);
    expect(items.map((b) => [b.textContent?.trim(), b.getAttribute("aria-pressed")])).toEqual([
      ["Français", "false"],
      ["English", "true"],
    ]);
    items[0]!.click();
    items[1]!.click();
    expect(choisies).toEqual(["fr", "en"]);
  });

  it("a single language offered: no language block", async () => {
    const { hote } = mount(false);
    await nextTick();
    expect(languages(hote)).toEqual([]);
  });
});
