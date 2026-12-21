// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/modals/ax-memory.test.ts — AX memory window of the chat: opened on its list, a site's tree read once, failures said in the chat's own texts. */
import { expect, it, vi } from "vitest";

import { createAxWindow } from "../../../src/features/chat/modals/ax-memory";
import { clientSurFetch, json } from "../../aides";

it("opens on the list, reads a tree at the first unfolding only", async () => {
  const urls: string[] = [];
  const http = clientSurFetch((url) => {
    urls.push(url);
    return url.endsWith("/tree-ascii") ? json({ ascii: "root" }) : json({ sites: [{ site: "a.example" }] });
  });
  const ax = createAxWindow({ http, ctx: { showToast: vi.fn() } });
  await ax.openAxModal();
  expect([ax.showAxModal.value, ax.axSites.value]).toEqual([true, [{ site: "a.example" }]]);
  await ax.toggleAxSite("a.example");
  await ax.toggleAxSite("a.example");
  await ax.toggleAxSite("a.example");
  expect([ax.axExpanded.value, ax.axTrees.value]).toEqual([{ "a.example": true }, { "a.example": "root" }]);
  expect(urls.filter((u) => u.endsWith("/tree-ascii"))).toHaveLength(1);
});

it("unreadable list or tree: said in a sentence, never by a text key", async () => {
  const showToast = vi.fn();
  const ax = createAxWindow({ http: clientSurFetch(() => json({}, 500)), ctx: { showToast } });
  await ax.openAxModal();
  await ax.toggleAxSite("a.example");
  expect(showToast).toHaveBeenCalledTimes(2);
  for (const [message, type] of showToast.mock.calls) {
    expect(type).toBe("error");
    expect(message).toMatch(/administrat/);
  }
});
