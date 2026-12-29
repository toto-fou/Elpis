// SPDX-License-Identifier: MIT
/** apps/toolhost/test/office/pdf-read.test.ts — `pdf_read`: the text of a PDF by whole pages, in parts when it is long, the pages with some words, and what is refused. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { HAS_AGENT, openWorkspace } from "./workspace";
import type { Workspace } from "./workspace";

describe.skipIf(!HAS_AGENT)("pdf_read", () => {
  let work: Workspace;
  beforeAll(async () => {
    work = await openWorkspace();
    work.put("Contract.PDF", "%PDF-1.7");
  });
  afterAll(() => work.close());
  const read = (given: object = {}) => work.call("pdf_read", { path: "Contract.PDF", ...given });

  it("gives each page under its number, from a page on, or those with some words", async () => {
    work.printed = "Contract\n\fArticle 1\nThe Price is 10.\n\f";
    expect(await read()).toMatchObject({
      ok: true,
      pages: 2,
      text: "[page 1]\nContract\n[page 2]\nArticle 1\nThe Price is 10.\n",
    });
    expect(work.programs).toEqual([["pdftotext", "-layout", "/work/Contract.PDF", "-"]]);
    expect(await read({ page: 2 })).toMatchObject({ text: "[page 2]\nArticle 1\nThe Price is 10.\n" });
    expect(await read({ find: "price" })).toMatchObject({ text: "[page 2]\nArticle 1\nThe Price is 10.\n" });
    expect(await read({ find: "nowhere" })).toMatchObject({ ok: true, pages: 2, text: "" });
    work.printed = "The notice of\ntermination is\fpaid   late";
    expect(await read({ find: "Notice of termination" })).toMatchObject({ text: /page 1/u });
    expect(await read({ find: "paid late" })).toMatchObject({ text: /page 2/u });
  });

  it("gives a long one in parts, never a page cut in two", async () => {
    work.printed = ["a", "b", "c"].map((letter) => letter.repeat(9_000)).join("\f");
    const start = await read();
    expect(start).toMatchObject({ pages: 3, next_page: 3 });
    expect(String(start["text"])).toHaveLength(18_020);
    const end = await read({ page: start["next_page"] });
    expect(end).toMatchObject({ text: `[page 3]\n${"c".repeat(9_000)}\n` });
    expect(end["next_page"]).toBeUndefined();
    work.printed = "d".repeat(20_007) + "\fe";
    expect(await read()).toMatchObject({ next_page: 2, text: /\n\[page 1 cut: 7 characters more\]\n$/u });
  });

  it("refuses a scan, a PDF that cannot be read, another file and a missing one", async () => {
    work.printed = "\f\f";
    expect(await read()).toMatchObject({ ok: false, error: "no_text" });
    for (work.exit of [1, 3, 137])
      expect(await read({ page: work.exit })).toMatchObject({
        error: work.exit === 137 ? "internal_error" : "unreadable_pdf",
      });
    work.exit = 0;
    work.put("notes.txt", "x");
    expect(await read({ path: "notes.txt" })).toMatchObject({ error: "wrong_format" });
    expect(await read({ path: "none.pdf" })).toMatchObject({ error: "not_found" });
  });
});
