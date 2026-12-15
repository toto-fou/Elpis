// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/message/summary-sections.test.ts — a compaction summary read as sections: known headings in the interface language, others as written, inline code kept apart. */
import { describe, expect, it } from "vitest";

import { summarySections } from "../../../src/features/chat/message/summary-sections.ts";
import { t } from "../../../src/platform/i18n.ts";

const SUMMARY = [
  "## Goal",
  "Ajouter un export CSV des factures à l'API.",
  "",
  "## Progress",
  "### Done",
  "- Route `GET /invoices/export` en **flux**",
  "### In Progress",
  "- Pagination",
  "## Relevant Files",
  "- api/routes/invoices.py — routes",
  "## Contexte local",
  "* note",
].join("\n");

describe("compaction summary sections", () => {
  it("translates the compactor's headings and drops the empty Progress heading", () => {
    expect(summarySections(SUMMARY).map((s) => s.title)).toEqual([
      t("chat:compaction.section.goal"),
      t("chat:compaction.section.done"),
      t("chat:compaction.section.in_progress"),
      t("chat:compaction.section.files"),
      "Contexte local",
    ]);
  });

  it("keeps sentences, bullets and inline code apart, without bold markers", () => {
    const [goal, done] = summarySections(SUMMARY);
    expect(goal!.lines).toEqual([
      { bullet: false, parts: [{ code: false, text: "Ajouter un export CSV des factures à l'API." }] },
    ]);
    expect(done!.lines).toEqual([
      {
        bullet: true,
        parts: [
          { code: false, text: "Route " },
          { code: true, text: "GET /invoices/export" },
          { code: false, text: " en flux" },
        ],
      },
    ]);
  });

  it("keeps text before the first heading and skips code fences", () => {
    expect(summarySections("```\nfree text\n```")).toEqual([
      { title: "", lines: [{ bullet: false, parts: [{ code: false, text: "free text" }] }] },
    ]);
  });

  it("skips the lone XML tags that wrapped older summaries", () => {
    expect(summarySections("<context>\nold summary\n</context>")).toEqual([
      { title: "", lines: [{ bullet: false, parts: [{ code: false, text: "old summary" }] }] },
    ]);
  });
});
