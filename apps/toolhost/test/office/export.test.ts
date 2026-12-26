// SPDX-License-Identifier: MIT
/** apps/toolhost/test/office/export.test.ts — `office_export`: the PDF of an office file, where it goes, and what is refused. */
import { OfficePackage } from "@elpis/office";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { HAS_AGENT, openWorkspace } from "./workspace";
import type { Workspace } from "./workspace";

describe.skipIf(!HAS_AGENT)("office_export", () => {
  let work: Workspace;
  beforeAll(async () => {
    work = await openWorkspace();
    await work.call("docx_create", { path: "reports/summary.docx", content: "Words." });
  });
  afterAll(() => work.close());

  it("writes the PDF beside the file, or where it is asked", async () => {
    expect(await work.call("office_export", { path: "reports/summary.docx" })).toMatchObject({
      ok: true,
      summary: "Created /work/reports/summary.pdf",
      files_changed: [{ path: "/work/reports/summary.pdf", change: "created", old_sha256: null }],
      pages: 1,
    });
    expect(work.read("reports/summary.pdf").toString("latin1")).toMatch(/^%PDF/u);
    const asked = await work.call("office_export", { path: "reports/summary.docx", save_as: "final" });
    expect(asked).toMatchObject({
      files_changed: [{ path: "/work/final.pdf" }],
      fixes: ["'final' saved as 'final.pdf'"],
    });
  });

  it("exports a template", async () => {
    const template = OfficePackage.open(work.read("reports/summary.docx"));
    const main = "word/document.xml";
    template.retype(main, template.contentType(main).replace("document.main", "template.main"));
    work.put("model.dotx", await template.write());
    expect(await work.call("office_export", { path: "model.dotx" })).toMatchObject({
      files_changed: [{ path: "/work/model.pdf" }],
      pages: 1,
    });
  });

  it("refuses what is not an office file, or does not open", async () => {
    work.put("photo.png", "x");
    expect(await work.call("office_export", { path: "photo.png" })).toMatchObject({ error: "wrong_format" });
    work.put("broken.docx", "x");
    expect(await work.call("office_export", { path: "broken.docx" })).toMatchObject({ error: "bad_file" });
  });
});
