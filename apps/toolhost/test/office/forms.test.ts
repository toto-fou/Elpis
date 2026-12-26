// SPDX-License-Identifier: MIT
/** apps/toolhost/test/office/forms.test.ts — every form the definitions of the Office tools announce, sent as they write it: done, with nothing to correct and nothing to say. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import golden from "../../src/mcp/office/office.golden.json" with { type: "json" };
import { HAS_AGENT, openWorkspace } from "./workspace";
import type { Answer, Workspace } from "./workspace";

const CHART = "!a1b2c3d4e5f6";
const DOT =
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR42mM4IScnJ3cCAAcjAglX6bIeAAAAAElFTkSuQmCC";
const MONTHS = [
  { Month: "Jan", Region: "North", Revenue: 1200, Cost: 900, Status: "Open" },
  { Month: "Feb", Region: "South", Revenue: 1300, Cost: 950, Status: "Late" },
  { Month: "Mar", Region: "North", Revenue: 1250, Cost: 990, Status: "Paid" },
];

type Fields = Record<string, unknown>;
interface Definition {
  readonly name: string;
  readonly inputSchema: { readonly properties: Record<string, { items?: { properties: Fields } }> };
}
/** The values a definition announces for a field of its operations, of its slides. */
function announced(tool: string, list: string, field: string): string[] {
  const definition = (golden.outils as unknown as Definition[]).find(({ name }) => name === tool);
  const { enum: values } = definition?.inputSchema.properties[list]?.items?.properties[field] as {
    enum: string[];
  };
  return [...values].sort();
}
const used = (list: readonly Fields[], field: string): string[] =>
  [...new Set(list.map((item) => String(item[field])))].sort();

describe.skipIf(!HAS_AGENT)("the forms announced", () => {
  let work: Workspace;
  beforeAll(async () => {
    work = await openWorkspace();
    work.put("images/site.png", Buffer.from(DOT, "base64"));
    work.put("data/sales.csv", "Month,Region,Revenue,Cost,Status\nApr,South,1400,980,Open\n");
    work.chart(CHART.slice(1), {
      title: { text: "Revenue" },
      xAxis: { type: "category", data: ["Q1", "Q2"] },
      yAxis: { type: "value" },
      series: [{ type: "bar", name: "2026", data: [11, 15] }],
      _elpis: { kind: "bar" },
    });
  });
  afterAll(() => work.close());

  const done = async (tool: string, given: Fields): Promise<Answer> => {
    const answer = await work.call(tool, given);
    const { ok, fixes, warnings, error, message } = answer;
    expect({ ok, fixes, warnings, error, message }).toEqual({ ok: true });
    return answer;
  };

  it("by docx_create, docx_read and docx_edit", async () => {
    const content = [
      "# Results\n\nWords[^1] on **2026**, see @tbl:sales and @fig:site.\n\n- one\n- two\n\n- [ ] to do\n- [x] done",
      "> [!NOTE] Title\n> A callout.\n\n> [!TIP]\n> Another.\n\n> [!IMPORTANT]\n> A third.\n\n> [!WARNING]\n> A fourth.\n\n> [!CAUTION]\n> The last.",
      "Table: Sales by region {#tbl:sales}\n\n| Region | Sales |\n|---|---:|\n| North | 12 |\n| South | 15 |",
      `![The site](images/site.png){#fig:site width=60%}\n\n${CHART}\n\n![Caption](${CHART})`,
      "[TOC]\n\n\\newpage\n\n::: landscape\nWide words.\n:::\n\n::: columns 2\nTwo columns.\n:::",
      "## Details\n\nDear {{client}},\n\n> A quote.\n\n```js\nlet a = 1;\n```\n\n[^1]: A note.",
    ].join("\n\n");
    const page = { size: "A4", orientation: "portrait", margins_cm: 2 };
    const look = {
      theme: { accent: "#00693C", font: "Arial", heading_font: "Georgia", font_size: 11 },
      page,
    };
    const front = {
      title: "Year",
      subtitle: "2026",
      author: "Ann",
      date: "24 December 2026",
      cover: true,
      toc: 2,
    };
    const around = {
      header: "Elpis",
      footer: "Draft",
      page_numbers: true,
      watermark: "DRAFT",
      lang: "en-GB",
    };
    await done("docx_create", { path: "plan.docx", content, ...front, ...look, ...around });
    await done("docx_create", {
      path: "like.docx",
      content: "# New\n\nWords.",
      template: "plan.docx",
      lang: "en",
    });
    const read = await done("docx_read", { path: "plan.docx" });
    const blocks = Object.entries(read["content"] as Record<string, unknown>);
    const at = (words: string): number =>
      Number(blocks.find(([, b]) => JSON.stringify(b).includes(words))?.[0]);
    const table = at("North");
    await done("docx_read", { path: "plan.docx", find: "callout" });
    await done("docx_read", { path: "plan.docx", start: 3, limit: 2 });
    await done("docx_read", { path: "plan.docx", table, start: 1, limit: 1 });
    const ops = [
      { op: "set", block: at("Wide words"), text: "**Wider** words." },
      { op: "insert", after: at("Two columns"), content: "After a block." },
      { op: "insert", before: "Details", content: "Before a heading." },
      { op: "insert", after: "start", content: "First." },
      { op: "insert", after: "end", content: "Last." },
      { op: "insert", at_end_of: "Results", content: "At the end of a section." },
      { op: "append", content: "## More\n\n- a point" },
      { op: "delete", block: at("A quote") },
      { op: "set_cell", table, row: 2, col: 2, text: "13" },
      { op: "add_row", table, values: ["East", "9"], after: 2 },
      { op: "add_row", table, values: ["West", "7"] },
      { op: "delete_row", table, row: 3 },
      { op: "replace", find: "words", replace: "terms", match_case: true, regex: false },
      { op: "fill", values: { client: "ACME" } },
      { op: "page", header: "New", footer: "Final", page_numbers: false, watermark: "", size: "A4" },
      { op: "page", orientation: "landscape", margins_cm: 1.5 },
      { op: "meta", title: "Plan", author: "Bob", subject: "2027" },
      { op: "format", block: "Details", new_page: true, keep_next: true, space_before: 12, align: "center" },
      { op: "format", block: table, widths: [70, 30], row_height: "1.2cm", keep_together: true },
      { op: "comment", block: "Details", text: "Is it?", author: "Bob" },
    ];
    const compare = { op: "compare", with: "plan.docx" };
    const reviews = [compare, { op: "accept" }, { op: "reject" }];
    expect(used([...ops, ...reviews], "op")).toEqual(announced("docx_edit", "ops", "op"));
    await done("docx_edit", { path: "plan.docx", ops });
    const more = [{ op: "append", content: "One more." }];
    await done("docx_edit", { path: "plan.docx", ops: more, save_as: "next.docx" });
    await done("docx_edit", { path: "next.docx", ops: [compare], save_as: "diff.docx" });
    await done("docx_edit", { path: "diff.docx", ops: [{ op: "accept" }], save_as: "accepted.docx" });
    await done("docx_edit", { path: "diff.docx", ops: [{ op: "reject" }] });
    const again = Object.keys((await done("docx_read", { path: "plan.docx" }))["content"] as Fields).length;
    expect(again).toBeGreaterThan(blocks.length);
    const others = [
      {
        op: "set",
        block: table,
        rows: [
          ["Region", "Sales"],
          ["All", "40"],
        ],
      },
      { op: "set", block: at("The site"), image: "images/site.png" },
      { op: "set", block: at(CHART.slice(1)) || at("chart"), chart: CHART },
      { op: "delete", block: [at("A callout"), at("Another")] },
      { op: "delete", block: `${at("A third")}-${at("The last")}` },
    ];
    await done("docx_create", { path: "plan.docx", content, ...front, ...look, ...around });
    await done("docx_edit", { path: "plan.docx", ops: others });
  });

  it("by pptx_create, pptx_read and pptx_edit", async () => {
    const slides = [
      { layout: "title", title: "Review", subtitle: "2026", author: "Ann", date: "24 December 2026" },
      { layout: "agenda", title: "Agenda", items: ["Results", "Plan"] },
      { layout: "section", title: "Results", subtitle: "What we did" },
      { layout: "bullets", title: "Growth holds", bullets: ["Point", "  sub-point"], takeaway: "It holds." },
      { layout: "bullets", title: "In words", text: "A few words.", notes: "Say it slowly." },
      { layout: "kpi", title: "Figures", items: [{ value: "18,4 M€", label: "Revenue", delta: "+12 %" }] },
      { layout: "chart", title: "Sales grow", chart: CHART },
      { layout: "table", title: "Regions", table: { header: ["Region", "Sales"], rows: [["North", 12]] } },
      { layout: "image", title: "The site", image: "images/site.png", caption: "Seen from the air" },
      { layout: "two_content", title: "Side by side", left: ["One", "Two"], right: CHART },
      { layout: "two_content", title: "Again", left: "A text.", right: ["Three"] },
      {
        layout: "comparison",
        title: "Now and then",
        left: { title: "Now", items: ["Slow"] },
        right: { title: "Then", items: ["Fast"] },
      },
      {
        layout: "timeline",
        title: "Milestones",
        milestones: [{ date: "2026", title: "Start", text: "Go", done: true }],
      },
      {
        layout: "process",
        title: "Steps",
        steps: [
          { title: "Plan", text: "First" },
          { title: "Do", text: "Then" },
        ],
      },
      { layout: "quote", title: "They say", text: "Good work.", author: "Bob" },
      { layout: "closing", title: "Thank you {{client}}", contact: "ann@example.org" },
    ];
    expect(used(slides, "layout")).toEqual(announced("pptx_create", "slides", "layout"));
    const look = { theme: { accent: "#00693C", font: "Arial", heading_font: "Georgia" }, size: "4:3" };
    const around = { title: "Review", author: "Ann", footer: "Elpis", slide_numbers: true, lang: "en-GB" };
    await done("pptx_create", { path: "review.pptx", slides, ...look, ...around });
    await done("pptx_create", {
      path: "text.pptx",
      markdown: "# Deck\n\n## A slide\n\n- a point",
      lang: "en",
    });
    await done("pptx_create", { path: "like.pptx", slides: slides.slice(0, 4), template: "review.pptx" });
    await done("pptx_read", { path: "review.pptx", find: "holds" });
    const at = async (slide: number, words: string): Promise<number> => {
      const read = await done("pptx_read", { path: "review.pptx", slide });
      const [one] = read["slides"] as { shapes: { shape: number }[] }[];
      return one?.shapes.find((shape) => JSON.stringify(shape).includes(words))?.shape ?? 0;
    };
    const ops = [
      { op: "set", slide: 4, shape: await at(4, "sub-point"), text: ["New point", "  sub-point"] },
      { op: "set", slide: 1, shape: await at(1, "title"), text: "Yearly review" },
      {
        op: "set",
        slide: 8,
        shape: await at(8, "North"),
        rows: [
          ["Region", "Sales"],
          ["All", "40"],
        ],
      },
      { op: "add_slides", slides: [{ layout: "section", title: "First" }], after: "start" },
      { op: "add_slides", slides: [{ layout: "section", title: "Before the third" }], before: 3 },
      { op: "add_slides", slides: [{ layout: "section", title: "Last" }], after: "end" },
      { op: "delete_slide", slide: [5, 11] },
      { op: "move_slide", slide: 6, after: 2 },
      { op: "move_slide", slide: 15, before: 14 },
      { op: "duplicate_slide", slide: 7 },
      { op: "duplicate_slide", slide: 7, after: 1 },
      { op: "notes", slide: 1, text: "Welcome everyone." },
      { op: "replace", find: "Results", replace: "Outcome" },
      { op: "fill", values: { client: "ACME" } },
      { op: "meta", title: "Deck", author: "Bob", subject: "2027" },
    ];
    expect(used(ops, "op")).toEqual(announced("pptx_edit", "ops", "op"));
    await done("pptx_edit", { path: "review.pptx", ops, save_as: "changed.pptx" });
    const others = [
      { op: "set", slide: 8, shape: await at(8, "North"), row: 2, column: 2, text: "13" },
      { op: "set", slide: 9, shape: await at(9, "picture"), image: "images/site.png" },
      { op: "set", slide: 7, shape: await at(7, "chart"), chart: CHART },
    ];
    await done("pptx_edit", { path: "review.pptx", ops: others });
  });

  it("by xlsx_create, xlsx_read and xlsx_edit", async () => {
    const sheets = [
      {
        name: "Sales",
        title: "Sales of 2026",
        note: "In euros",
        data: MONTHS,
        formulas: { Margin: "=[Revenue]-[Cost]", Rate: "=[Margin]/[Revenue]" },
        formats: { Revenue: "€", Rate: "%" },
        totals: { Revenue: "sum", Rate: "average" },
        highlight: { Margin: "sign", Revenue: "<1250", Status: { Late: "bad" } },
        choices: { Status: ["Open", "Late", "Paid"] },
        charts: [{ type: "bar", x: "Month", y: "Revenue", title: "Revenue by month" }],
      },
      { name: "Loaded", source: "data/sales.csv", columns: ["Month", "Revenue"], totals: true },
      {
        name: "Plain",
        data: {
          header: ["Client", "Stock", "Day"],
          rows: [
            ["{{client}}", 4, "2026-12-24"],
            ["Beta", 40, "2026-12-25"],
          ],
        },
        formats: { Day: "date" },
      },
      {
        name: "By region",
        pivot: { from: "Sales", rows: "Region", columns: "Status", values: { Revenue: "sum" }, top: 5 },
      },
      { name: "By month", pivot: { from: "Plain", rows: "Day", period: "month", values: { Stock: "sum" } } },
      { name: "Summary", kpis: [{ label: "Revenue", value: "=SUM(Sales[Revenue])", format: "€" }] },
    ];
    const around = { title: "Sales", author: "Ann", theme: "emerald", lang: "en-GB" };
    await done("xlsx_create", { path: "sales.xlsx", sheets, ...around });
    await done("xlsx_create", { path: "from.xlsx", sheets: [{ name: "Copy", source: "sales.xlsx#Sales" }] });
    await done("xlsx_read", { path: "sales.xlsx" });
    await done("xlsx_read", { path: "sales.xlsx", sheet: "Sales", start: 1, limit: 2 });
    await done("xlsx_read", { path: "sales.xlsx", find: "North" });
    await done("xlsx_read", { path: "sales.xlsx", sheet: "Sales", formulas: true });
    const more = { Month: "Apr", Region: "South", Revenue: 1400, Cost: 1000, Status: "Open" };
    const ops = [
      { op: "set", sheet: "Plain", cell: "B2", value: 5 },
      {
        op: "set",
        sheet: "Plain",
        cell: "E1:F2",
        value: [
          ["Seen", "Twice"],
          [1, "=E2*2"],
        ],
      },
      { op: "set", sheet: "Sales", where: { Month: "Feb" }, value: { Status: "Paid" } },
      { op: "append", sheet: "Sales", rows: [more] },
      { op: "append", sheet: "Sales", source: "data/sales.csv" },
      { op: "insert", sheet: "Plain", row: 2, count: 1 },
      { op: "insert", sheet: "Plain", column: "B", count: 1 },
      { op: "delete", sheet: "Plain", column: "B" },
      { op: "delete", sheet: "Plain", row: 2 },
      { op: "delete", sheet: "Plain", where: { Stock: ">30" } },
      {
        op: "add_column",
        sheet: "Sales",
        name: "Tax",
        formula: "=[Revenue]*0.2",
        after: "Revenue",
        format: "€",
      },
      { op: "sort", sheet: "Sales", by: "Revenue", descending: true },
      {
        op: "format",
        sheet: "Plain",
        range: "A1:B2",
        bold: true,
        italic: false,
        color: "#00693C",
        fill: "#F2F2F2",
      },
      {
        op: "format",
        sheet: "Plain",
        column: "Stock",
        format: "0.0",
        align: "center",
        wrap: true,
        size: 12,
        width: 14,
      },
      { op: "format", sheet: "Plain", column: "Client", width: "auto" },
      { op: "replace", find: "South", replace: "Midi", sheet: "Sales" },
      { op: "fill", values: { client: "ACME" } },
      { op: "meta", title: "All sales", author: "Bob" },
      { op: "add_sheet", name: "New", data: [{ A: 1, B: 2 }], totals: true },
      { op: "rename_sheet", sheet: "New", name: "Newer" },
      { op: "delete_sheet", sheet: "Newer" },
      { op: "add_chart", sheet: "Plain", type: "pie", x: "Client", y: "Stock", title: "Stock", at: "H2" },
    ];
    expect(used(ops, "op")).toEqual(announced("xlsx_edit", "ops", "op"));
    await done("xlsx_edit", { path: "sales.xlsx", ops });
    const others = ["bar", "line", "area", "pie", "donut", "scatter", "radar"].map((type) => ({
      op: "add_chart",
      sheet: "Sales",
      type,
      x: type === "scatter" ? "Cost" : "Month",
      y: "Revenue",
      title: type,
    }));
    await done("xlsx_edit", { path: "sales.xlsx", ops: others });
    await done("xlsx_edit", {
      path: "sales.xlsx",
      ops: [
        { op: "set", sheet: "Sales", row: 5, value: { Status: "Paid" } },
        { op: "delete", sheet: "Loaded", row: "2:2" },
        { op: "insert", sheet: "Sales", row: 5, rows: [more] },
        { op: "delete", sheet: "Sales", row: [5, 6] },
        { op: "add_column", sheet: "Plain", name: "Rank", values: [1] },
      ],
    });
  });
});
