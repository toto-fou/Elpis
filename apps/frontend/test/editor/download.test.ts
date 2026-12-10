// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/download.test.ts — the chat's zip of changed files: one job asked to the server, then the browser's own download; a refusal starts nothing. */
import { afterEach, expect, it, vi } from "vitest";

import { startDownload } from "../../src/features/editor/download";
import { faireClient, json } from "../aides";

afterEach(() => vi.restoreAllMocks());

it("the zip of a selection is asked once, then saved by the browser in place", async () => {
  const seen: { href: string; download: string }[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    seen.push({ href: this.getAttribute("href") ?? "", download: this.download });
  });
  const ok = faireClient({
    "POST /api/sandbox/download/job": json({ id: "j 1", name: "work.zip", files: 2, bytes: 9 }),
  });
  expect((await startDownload(ok.http, ["a.txt", "b/c.txt"])).type).toBe("ok");
  expect(JSON.parse(String(ok.appels[0]?.init?.body))).toEqual({ paths: ["a.txt", "b/c.txt"] });
  expect(seen).toEqual([{ href: "/api/sandbox/download/job/j%201", download: "work.zip" }]);
  const ko = faireClient({
    "POST /api/sandbox/download/job": json({ detail: "Aucun fichier à télécharger." }, 404),
  });
  expect((await startDownload(ko.http, ["absent"])).type).not.toBe("ok");
  expect(seen).toHaveLength(1);
});
