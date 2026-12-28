// SPDX-License-Identifier: MIT
/** apps/frontend/test/root/sidebar-list.test.ts — conversations of the sidebar: newest first whatever put them back in the list, project ones among the hundred most recent only, all those a search matches. */
import { createApp } from "vue";
import type { App } from "vue";
import { afterEach, expect, it, vi } from "vitest";

import { createRoot } from "../../src/app/root/root";

let app: App | null = null;
afterEach(() => {
  app?.unmount();
  vi.unstubAllGlobals();
});

it("the sidebar lists the newest conversations first, without the older ones of a project unless a search finds them", () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => new Promise(() => {})),
  );
  let root!: ReturnType<typeof createRoot>;
  app = createApp({
    setup() {
      root = createRoot();
      return () => null;
    },
  });
  app.mount(document.createElement("div"));
  const chat = (id: string, updated_at: number, project_id: string | null = null): object => ({
    id,
    title: id,
    updated_at,
    project_id,
  });
  const recent = Array.from({ length: 100 }, (_, i) => chat(`r${i}`, 1000 - i, i % 2 ? "p1" : null));
  // An undone archiving puts its rows back at the end of the list.
  const chats = [...recent, chat("old", 2), chat("old-project", 3, "p1"), chat("undone", 2000, "p1")];
  Object.assign(root, { chats });
  const ids = root.chatHistory.map((c) => c.id);
  expect(ids.slice(0, 2)).toEqual(["undone", "r0"]);
  expect(ids).toHaveLength(101);
  expect(ids).not.toContain("old-project");
  Object.assign(root, { chatSearch: " OLD" });
  expect(root.chatHistory.map((c) => c.id)).toEqual(["old-project", "old"]);
  Object.assign(root, { chatSearch: "  " });
  expect(root.chatHistory).toHaveLength(101);
  // A chat without a title is found under the name the list gives it.
  Object.assign(root, { chats: [...chats, { ...chat("untitled", 1), title: "" }], chatSearch: "nouveau" });
  expect(root.chatHistory.map((c) => c.id)).toEqual(["untitled"]);
});
