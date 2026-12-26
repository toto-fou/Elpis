// SPDX-License-Identifier: MIT
/** apps/frontend/test/i18n/pseudo-app-chat.test.ts — the real chat page in en-XA: every turn layout, context display and questionnaire. */
import { afterEach, describe, expect, it, vi } from "vitest";

import App from "../../src/components/root/App.vue";
import { WORKFLOWS, CONTEXT_DISPLAYS } from "../../src/features/settings/chat-display";
import { variants } from "./chat-thread";
import { DATA } from "./fake-server";
import { closeRoot, mountRoot, settle } from "./fake-root";
import type { Root } from "./fake-root";
import type * as Loader from "../../src/features/editor/loader";
import { APP_DATA, explore } from "./pseudo";

// Monaco needs a real browser: the editor stays on its loading state.
vi.mock("../../src/features/editor/loader", async (original) => ({
  ...(await original<typeof Loader>()),
  loadMonaco: () => new Promise(() => {}),
}));

let page: Root | null = null;
afterEach(async () => {
  await closeRoot(page);
  page = null;
});

describe("pseudo-language, chat page", () => {
  for (const [i, workflow] of WORKFLOWS.entries()) {
    it(`${workflow} layout: finished, running, failed and cut turns`, async () => {
      page = await mountRoot(App, { items: 1, flag: true });
      const { root } = page;
      const found = new Set<string>();
      const seen = new Set<string>();
      for (const messages of variants) {
        root.settings = {
          ...root.settings,
          chat_workflow: workflow,
          context_display: CONTEXT_DISPLAYS[i],
          thinking_display: "expanded",
        };
        root.currentChatId = DATA;
        root.messages = structuredClone(messages);
        await settle();
        await explore(APP_DATA, settle, found, 1, seen);
      }
      expect([...found]).toEqual([]);
    });
  }

  it("questionnaire of the assistant in the composer", async () => {
    page = await mountRoot(App, { items: 1, flag: true });
    const { root } = page;
    root.currentChatId = DATA;
    root.messages = [{ role: "user", content: DATA }];
    const items = [
      { q: DATA, options: [DATA], multi: true, _sel: [], _free: "" },
      { q: DATA, options: [], multi: false, _sel: [], _free: "" },
    ];
    root.askUserPanel = { items, idx: 0, open: true, draft: "" };
    await settle();
    const found = new Set<string>();
    await explore(APP_DATA, settle, found);
    expect([...found]).toEqual([]);
  });
});
