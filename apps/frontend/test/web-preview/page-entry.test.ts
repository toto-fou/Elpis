// SPDX-License-Identifier: MIT
/** apps/frontend/test/web-preview/page-entry.test.ts — start of a previewed page: nothing runs where the page has the origin of Elpis. */
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => vi.unstubAllGlobals());

it("a page that is not isolated shows nothing", async () => {
  vi.stubGlobal("ELPIS_VIEW", { base: "/webview/x", port: 3000, refresh: "" });
  document.body.innerHTML = '<plaintext hidden><b id="shown">page</b></plaintext>';
  await expect(import("../../src/entries/webview-page")).rejects.toThrow("not isolated");
  document.dispatchEvent(new Event("DOMContentLoaded"));
  expect(document.querySelector("body > #shown")).toBeNull();
});
