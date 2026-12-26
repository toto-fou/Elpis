// SPDX-License-Identifier: MIT
/** apps/frontend/test/i18n/pseudo-app-console.test.ts — every page of the real console in en-XA: full, switched off, empty and failing server. */
import { afterEach, describe, expect, it } from "vitest";

import { installConsolePage } from "../../src/app/page";
import AppConsole from "../../src/components/root/AppConsole.vue";
import { NAV_ADMIN } from "../../src/features/admin/registry";
import { closeRoot, mountRoot, settle } from "./fake-root";
import type { Root } from "./fake-root";
import { APP_DATA, explore } from "./pseudo";

installConsolePage();
let page: Root | null = null;
afterEach(async () => {
  await closeRoot(page);
  page = null;
});

describe("pseudo-language, console pages", () => {
  for (const [name, items, flag, failing] of [
    ["full", 1, true, false],
    ["switched off", 1, false, false],
    ["empty", 0, false, false],
    ["failing", 0, false, true],
  ] as const) {
    it(`${name} server`, async () => {
      page = await mountRoot(AppConsole, { items, flag }, {}, failing);
      const { root } = page;
      const found = new Set<string>();
      const seen = new Set<string>();
      for (const [id, entry] of Object.entries(NAV_ADMIN.pages)) {
        root.goAdminPage(id);
        await settle();
        await explore(APP_DATA, settle, found, 2, seen);
        for (const tab of entry.tabs) {
          root.goAdminTab(tab.id);
          await settle();
          await explore(APP_DATA, settle, found, 2, seen);
        }
      }
      expect([...found]).toEqual([]);
    }, 60000);
  }
});
