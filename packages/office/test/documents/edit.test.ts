// SPDX-License-Identifier: MIT
/** packages/office/test/documents/edit.test.ts — changes to an existing document: numbers are those before the call, looks are kept, nothing that was not named is lost, refusals are named. */
import { beforeAll, describe, expect, it } from "vitest";

import { OfficePackage } from "../../src/ooxml/package";
import { BAR, FLOWS } from "../context";
import { refusal } from "../sheets/tools";
import {
  around,
  blockOf,
  complex,
  create,
  edit,
  elsewhere,
  GUIDE,
  line,
  linesOf,
  mark,
  opened,
  OUTLINE,
  paragraph,
  read,
  run,
  said,
  styled,
  tableOf,
  xmlOf,
} from "./tools";

let guide: Uint8Array;
beforeAll(async () => {
  guide = (await create(GUIDE)).bytes;
});
const at = (text: string): number => blockOf(guide, text);

describe("the words of a document", () => {
  it("are replaced wherever they are: texts, tables, notes, footers, charts", async () => {
    const { bytes, answer } = await edit(guide, {
      op: "replace",
      find: "install",
      replace: "Set up",
      match_case: false,
    });
    expect(answer["done"]).toEqual(["'install' replaced 3 time(s)"]);
    expect(read(bytes)["notes"]).toEqual({ 1: "Those who Set up." });
    const chart = await edit(guide, { op: "replace", find: "2025", replace: "2024" });
    expect(linesOf(chart.bytes)).toContain("[chart bar | Q1, Q2, Q3 | 2024: 10, 12, 9 | 2026: 11, 15, 14]");
  });

  it("are found across runs, and take the look of the first", async () => {
    const split =
      '<w:p><w:r><w:t>The “del</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>ivery” is</w:t></w:r><w:r><w:t xml:space="preserve"> late</w:t></w:r></w:p>';
    const { bytes } = await edit(await elsewhere(split), {
      op: "replace",
      find: 'the "DELIVERY"',
      replace: "This order",
    });
    expect(linesOf(bytes)).toEqual(["This order **is** late"]);
  });

  it("are not found twice where a file keeps a copy for old readers", async () => {
    const box = (text: string): string =>
      `<w:txbxContent><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:txbxContent>`;
    const bytes = await elsewhere(
      `<w:p><w:r><mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice Requires="wps">${box("Old name")}</mc:Choice><mc:Fallback>${box("Old name")}</mc:Fallback></mc:AlternateContent></w:r></w:p>`,
    );
    const made = await edit(bytes, { op: "replace", find: "Old name", replace: "New name" });
    expect(made.answer["done"]).toEqual(["'Old name' replaced 1 time(s)"]);
    expect(xmlOf(made.bytes)).not.toContain("Old name");
  });

  it("fill the fields, one alone on its line with several blocks", async () => {
    const { bytes } = await create("Dear {{client}},\n\n{{offer}}\n\nBest, <<author>>");
    const made = await edit(bytes, {
      op: "fill",
      values: { client: "ACME", offer: "We propose:\n\n- a plan\n- a price", town: "Lyon" },
    });
    expect(linesOf(made.bytes)).toEqual([
      "Dear ACME,",
      "We propose:",
      "- a plan",
      "- a price",
      "Best, <<author>>",
    ]);
    expect(made.answer["still_to_fill"]).toEqual(["author"]);
    expect(made.warnings.join()).toContain("town");
  });

  it("are refused when they are nowhere", async () => {
    expect(
      await refusal(edit(guide, { op: "replace", find: "nowhere to be seen", replace: "x" })),
    ).toMatchObject({
      code: "not_found",
    });
    expect(await refusal(edit(guide, { op: "fill", values: { ghost: 1 } }))).toMatchObject({
      code: "not_found",
    });
  });
});

describe("a block written again", () => {
  it("keeps its style, its note, and what it refers to", async () => {
    const { bytes, warnings } = await edit(guide, {
      op: "set",
      block: at("This guide"),
      text: "All the **steps** are in Table 1.",
    });
    expect(linesOf(bytes)).toContain("All the **steps** are in Table 1.[^1]");
    expect(around(bytes, "All the")).toMatch(/<w:fldSimple w:instr=" REF /u);
    expect(warnings.join()).toContain("[^1] is kept");
    const placed = await edit(guide, { op: "set", block: at("This guide"), text: "For all.[^1] Read it." });
    expect(linesOf(placed.bytes)).toContain("For all.[^1] Read it.");
    expect(placed.warnings).toEqual([]);
  });

  it("takes back what it was read as", async () => {
    const lines = Object.entries(read(guide)["content"] as Record<string, string | string[][]>).filter(
      ([, said]) => typeof said === "string" && said !== "" && !said.startsWith("[chart"),
    );
    const { bytes } = await edit(guide, ...lines.map(([block, text]) => ({ op: "set", block, text })));
    expect(read(bytes)["content"]).toEqual(read(guide)["content"]);
  });

  it("changes of kind when the text is of another one", async () => {
    const { bytes } = await edit(
      guide,
      { op: "set", block: at("Done."), text: "## The end\n\n1. Rest\n2. Sleep" },
      { op: "set", block: at("Take the default"), text: "Read the notes first." },
    );
    expect(linesOf(bytes).slice(-3)).toEqual(["## The end", "1. Rest", "2. Sleep"]);
    expect(linesOf(bytes)).toContain("[!TIP] Go faster\nRead the notes first.");
  });

  it("keeps the look of its words when they were written in one", async () => {
    const look = '<w:rFonts w:ascii="Georgia"/><w:color w:val="7A1F3D"/><w:sz w:val="26"/>';
    const bytes = await elsewhere(
      line("\u2003Old", '<w:jc w:val="center"/>', look) + line("Loud", "", "<w:b/>"),
    );
    const made = await edit(
      bytes,
      { op: "set", block: 1, text: "New *words*" },
      { op: "set", block: 2, text: "Still" },
    );
    expect(around(made.bytes, "New ")).toContain(`<w:rPr>${look}</w:rPr>`);
    expect(around(made.bytes, "New ")).toContain('<w:jc w:val="center"/>');
    expect(around(made.bytes, "Still")).toContain("<w:b/>");
  });

  it("keeps its comment and the drawing it holds", async () => {
    const bytes = await elsewhere(
      '<w:p><w:commentRangeStart w:id="3"/><w:r><w:t>Said</w:t></w:r><w:commentRangeEnd w:id="3"/><w:r><w:commentReference w:id="3"/></w:r></w:p>' +
        "<w:p><w:r><w:drawing/></w:r><w:r><w:t>Under a picture</w:t></w:r></w:p>",
      "",
      { comments: '<w:comment w:id="3" w:author="Bob"><w:p><w:r><w:t>Why?</w:t></w:r></w:p></w:comment>' },
    );
    const made = await edit(
      bytes,
      { op: "set", block: 1, text: "Written" },
      { op: "set", block: 2, text: "Seen" },
    );
    expect(read(made.bytes)["comments"]).toEqual({ 3: "Bob: Why?" });
    expect(xmlOf(made.bytes)).toMatch(/<w:drawing\/><\/w:r><w:r><w:t>Seen/u);
  });

  it("ticks its box", async () => {
    const { bytes } = await create("- [ ] Write\n- [x] Read");
    const made = await edit(
      bytes,
      { op: "set", block: 1, text: "- [x] Write it" },
      { op: "set", block: 2, text: "[ ] Read" },
    );
    expect(linesOf(made.bytes)).toEqual(["- [x] Write it", "- [ ] Read"]);
  });

  it("keeps the number of a caption", async () => {
    const { bytes } = await edit(guide, {
      op: "set",
      block: at("[caption] Table"),
      text: "Table 1 – All the steps",
    });
    expect(linesOf(bytes)).toContain("[caption] Table 1 – All the steps");
    expect(around(bytes, "All the steps")).toContain(" SEQ Table ");
  });

  it("shows another chart in the same width, under a caption that says so", async () => {
    const { bytes } = await edit(guide, { op: "set", block: at("[chart bar"), chart: `!${FLOWS}` });
    expect(linesOf(bytes)).toEqual(
      expect.arrayContaining(["[caption] Figure 1 – Flows", "[drawing: Flows]"]),
    );
    const wide = /<wp:extent cx="(\d+)"/u;
    expect(wide.exec(xmlOf(bytes))?.[1]).toBe(wide.exec(xmlOf(guide))?.[1]);
    expect(
      await refusal(edit(guide, { op: "set", block: at("[chart bar"), chart: "revenue" })),
    ).toMatchObject({
      code: "chart_not_found",
    });
  });
});

describe("blocks added and taken away", () => {
  it("are placed by the numbers of before the call, in the order they are asked", async () => {
    const { bytes, answer } = await edit(
      guide,
      { op: "delete", block: at("Done.") },
      { op: "insert", after: at("This guide"), content: "First." },
      { op: "insert", after: at("This guide"), content: "Second." },
      { op: "insert", after: at("Done."), content: "Instead." },
      { op: "insert", before: "start", content: "On top." },
      { op: "append", content: "Last." },
      { op: "insert", at_end_of: "Before you start", content: "Before installing." },
    );
    const lines = linesOf(bytes);
    expect(lines[0]).toBe("On top.");
    expect(lines.slice(2, 5)).toEqual([expect.stringContaining("This guide"), "First.", "Second."]);
    expect(lines[lines.indexOf("# Installing") - 1]).toBe("Before installing.");
    expect(lines.slice(-2)).toEqual(["Instead.", "Last."]);
    expect(answer["done"]).toHaveLength(7);
  });

  it("go on with the list they are put in", async () => {
    const { bytes } = await edit(
      guide,
      { op: "insert", after: at("2. Save"), content: "1. Tell the team." },
      { op: "insert", after: at("  - with its"), content: "  - for a year" },
      { op: "insert", after: at("  - and its"), content: "- a printer" },
    );
    const lines = linesOf(bytes);
    expect(lines).toEqual(
      expect.arrayContaining(["2. Save the data.", "3. Tell the team.", "4. Start again.", "- a printer"]),
    );
    expect(lines.indexOf("  - for a year")).toBe(lines.indexOf("  - and its key") - 1);
    expect(xmlOf(bytes).match(/w:after="140"/gu)).toHaveLength(2);
  });

  it("follow the ways of a file made elsewhere", async () => {
    const words = '<w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/><w:sz w:val="21"/>';
    const text = (said: string): string =>
      line(`${said} ${"and so on ".repeat(8)}`, '<w:jc w:val="both"/>', words);
    const title = (said: string): string => line(said, '<w:jc w:val="center"/>', `<w:b/>${words}`);
    const bytes = await elsewhere(title("Facts") + text("One") + title("Law") + text("Two") + text("Three"));
    const made = await edit(bytes, { op: "insert", at_end_of: "Facts", content: "# Dates\n\nNew text." });
    expect(linesOf(made.bytes)[2]).toBe("**Dates**");
    expect(around(made.bytes, "Dates")).toContain('<w:keepNext/><w:jc w:val="center"/>');
    expect(around(made.bytes, "New text.")).toMatch(/<w:jc w:val="both"\/>.*w:ascii="Georgia"/u);
  });

  it("have their caption on the side the file puts its own", async () => {
    const caption = '<w:style w:type="paragraph" w:styleId="C"><w:name w:val="caption"/></w:style>';
    const figure = "<w:p><w:r><w:drawing/></w:r></w:p>";
    const bytes = await elsewhere(
      figure + line("Figure 1: One", '<w:pStyle w:val="C"/>') + line("Text"),
      caption,
    );
    const made = await edit(bytes, {
      op: "append",
      content: `![Two](!${BAR})\n\n| A |\n|---|\n| 1 |\n\nTable: Three`,
    });
    const lines = linesOf(made.bytes).map((said) => (typeof said === "string" ? said.slice(0, 12) : "table"));
    expect(lines.slice(-4)).toEqual(["[chart bar |", "[caption] Fi", "[caption] Ta", "table"]);
  });

  it("take their caption with them, and say what no longer leads anywhere", async () => {
    const { bytes, answer } = await edit(guide, { op: "delete", block: 10 });
    expect(answer["done"]).toEqual(["block(s) 9, 10 deleted, 1 caption(s) with them"]);
    expect(linesOf(bytes).join()).not.toContain("[caption] Table");
    expect(xmlOf(bytes)).not.toContain('_tbl_steps"');
  });

  it("leave no page without content, nor two tables that touch", async () => {
    const { bytes } = await create("Before\n\n::: landscape\nWide\n\n| A |\n|---|\n| 1 |\n:::\n\nAfter");
    const wide = [blockOf(bytes, "Wide"), blockOf(bytes, '"A"')];
    const made = await edit(bytes, { op: "delete", block: wide });
    expect(xmlOf(made.bytes)).not.toContain("landscape");
    expect(linesOf(made.bytes)).toEqual(["Before", "After"]);
    const tables = (await create("| A |\n|---|\n| 1 |\n\nBetween\n\n| B |\n|---|\n| 2 |")).bytes;
    const joined = await edit(tables, { op: "delete", block: 2 });
    expect(xmlOf(joined.bytes)).not.toMatch(/<\/w:tbl><w:tbl>/u);
  });

  it("drop the comments made on them, and the marks they leave open", async () => {
    const bytes = await elsewhere(
      '<w:p><w:bookmarkStart w:id="1" w:name="here"/><w:commentRangeStart w:id="3"/><w:r><w:t>One</w:t></w:r></w:p>' +
        '<w:p><w:r><w:t>Two</w:t></w:r><w:commentRangeEnd w:id="3"/><w:r><w:commentReference w:id="3"/></w:r><w:bookmarkEnd w:id="1"/></w:p>' +
        line("Three"),
      "",
      { comments: '<w:comment w:id="3" w:author="Bob"><w:p><w:r><w:t>Why?</w:t></w:r></w:p></w:comment>' },
    );
    const made = await edit(bytes, { op: "delete", block: 2 });
    expect(xmlOf(made.bytes)).not.toMatch(/commentRange|bookmark/u);
    expect(xmlOf(made.bytes, "word/comments.xml")).not.toContain("Why?");
  });

  it("are refused when their place is unknown", async () => {
    expect(await refusal(edit(guide, { op: "delete", block: 99 }))).toMatchObject({ code: "bad_index" });
    expect(await refusal(edit(guide, { op: "insert", after: "Nowhere", content: "Text" }))).toMatchObject({
      code: "bad_anchor",
    });
    const twice = edit(guide, { op: "delete", block: 3 }, { op: "set", block: 3, text: "Back" });
    expect(await refusal(twice)).toMatchObject({ code: "bad_index" });
  });
});

describe("the tables of a document", () => {
  it("take a cell, rows by the names of their columns, before the total", async () => {
    const { bytes } = await create(
      "| City | Sales |\n|---|---:|\n| Lyon | 10 |\n| Lille | 20 |\n| Total | 30 |",
    );
    const made = await edit(
      bytes,
      { op: "set_cell", table: 1, row: 2, col: "Sales", text: "**12**" },
      { op: "add_row", table: 1, values: { Sales: 5, City: "Metz" } },
      { op: "add_row", table: 1, values: [["Nancy", "7"]], after: 1 },
    );
    expect(linesOf(made.bytes)[0]).toEqual([
      ["City", "Sales"],
      ["Nancy", "7"],
      ["Lyon", "12"],
      ["Lille", "20"],
      ["Metz", "5"],
      ["Total", "30"],
    ]);
    expect(around(made.bytes, "Metz", "w:tr")).toContain('<w:jc w:val="right"/>');
    expect(made.warnings.join()).toContain("total");
  });

  it("lose rows, keep one, and are written again with another number of columns", async () => {
    const less = await edit(guide, { op: "delete_row", table: 10, row: 2 });
    expect(linesOf(less.bytes)).toContainEqual([
      ["Step", "Time"],
      ["Check", "5 min"],
    ]);
    expect(await refusal(edit(guide, { op: "delete_row", table: 10, row: [1, 2, 3] }))).toMatchObject({
      code: "invalid_op",
    });
    const rows = [
      ["Step", "Time", "Who"],
      ["Plan", "1 h", "Ann"],
      ["Check", "5 min", "Bob"],
      ["Close", "1 min", "Bob"],
    ];
    const more = await edit(guide, { op: "set", block: 10, rows });
    expect(linesOf(more.bytes)).toContainEqual(rows);
    const xml = around(more.bytes, "Plan", "w:tbl");
    expect(xml.match(/<w:gridCol /gu)).toHaveLength(3);
    expect(xml.match(/<w:tblHeader\/>/gu)).toHaveLength(1);
  });

  it("need no number when there is one, and say theirs when there are several", async () => {
    const made = await edit(guide, { op: "set_cell", table: 1, row: 2, col: 1, text: "Prepare" });
    expect(made.fixes.join()).toContain("table 1 read as 10");
    expect(linesOf(made.bytes)).toContainEqual(expect.arrayContaining([["Prepare", "15 min"]]));
    const two = (await create("| A |\n|---|\n| 1 |\n\nText\n\n| B |\n|---|\n| 2 |")).bytes;
    expect(await refusal(edit(two, { op: "set_cell", table: 2, row: 1, col: 1, text: "x" }))).toMatchObject({
      fix: "the tables are blocks 1, 3",
    });
  });
});

describe("the pages of a document that exists", () => {
  it("take a header, numbers and a word across them, and keep the rest", async () => {
    const plain = await elsewhere(line("Text"));
    const made = await edit(plain, { op: "page", header: "ACME", page_numbers: true, watermark: "DRAFT" });
    expect(read(made.bytes)).toMatchObject({
      header: "ACME[watermark: DRAFT]",
      footer: "Page {PAGE} of {NUMPAGES}",
    });
    const less = await edit(made.bytes, { op: "page", watermark: "", page_numbers: false });
    expect(read(less.bytes)["header"]).toBe("ACME");
    expect(read(less.bytes)["footer"]).toBeUndefined();
    const other = await edit(made.bytes, { op: "page", footer: "Internal" });
    expect(read(other.bytes)["footer"]).toBe("Internal\tPage {PAGE} of {NUMPAGES}");
  });

  it("change of size and of margins, and the footer follows", async () => {
    const { bytes } = await edit(guide, {
      op: "page",
      orientation: "landscape",
      margins_cm: { left: 2, right: 2 },
    });
    expect(xmlOf(bytes)).toContain('<w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/>');
    expect(xmlOf(bytes)).toMatch(/w:top="1417" w:right="1134" w:bottom="1247" w:left="1134"/u);
    expect(xmlOf(bytes, "word/footer1.xml")).toMatch(/w:val="right" w:pos="1457\d"/u);
  });
});

describe("what follows a change", () => {
  it("is the numbers of the captions, what refers to them, and the table of contents", async () => {
    const { bytes } = await create({ content: `[TOC]\n\n${GUIDE}`, lang: "en" });
    const made = await edit(
      bytes,
      { op: "insert", before: "Before you start", content: "| A |\n|---|\n| 1 |\n\nTable: Earlier" },
      { op: "set", block: blockOf(bytes, "# Installing"), text: "# Setting up" },
    );
    expect(linesOf(made.bytes)).toEqual(
      expect.arrayContaining([
        "[caption] Table 1 – Earlier",
        "[caption] Table 2 – Steps",
        expect.stringContaining("The steps are in Table 2."),
      ]),
    );
    expect(xmlOf(made.bytes)).toMatch(/<w:hyperlink [^>]*>(?:(?!<\/w:hyperlink>).)*Setting up/su);
  });

  it("is a file whose parts are all used, and whose date is that of the change", async () => {
    const { bytes } = await edit(guide, { op: "delete", block: at("[chart bar") });
    const names = OfficePackage.open(bytes).names();
    expect(names.filter((name) => /chart|embeddings/u.test(name))).toEqual([]);
    expect(xmlOf(bytes, "docProps/core.xml")).toContain("2026-12-24T10:00:00Z");
  });

  it("is nothing when an operation is refused", async () => {
    const bad = edit(guide, { op: "set", block: 1, text: "New" }, { op: "paint", block: 2 });
    expect(await refusal(bad)).toMatchObject({ code: "unknown_op" });
    expect(await refusal(edit(guide))).toMatchObject({ code: "no_ops" });
  });
});

describe("the fields nobody asked to change", () => {
  const change = { op: "replace", find: "old", replace: "new" };
  const tab = run("<w:tab/>");
  const heading = (text: string): string => line(text, styled("H1"));
  const PLAN = 'TOC \\o "1-3" \\h';

  it("stay: a reference to a number, a list of figures, a table of contents with its pages", async () => {
    const named = `<w:bookmarkStart w:id="5" w:name="_Ref1"/>${said("Liability")}<w:bookmarkEnd w:id="5"/>`;
    const contents =
      paragraph(opened(PLAN) + said("1.") + tab + said("Liability") + tab + said("7"), styled("T1")) +
      paragraph(said("2.") + tab + said("Term") + tab + said("9") + mark("end"), styled("T1"));
    const figures = paragraph(
      opened('TOC \\c "Figure"') + said("Figure 1 - Sales\t3") + mark("end"),
      styled("TF"),
    );
    const body =
      figures +
      contents +
      paragraph(named, styled("H1")) +
      heading("Term") +
      paragraph(said("See clause ") + complex("REF _Ref1 \\r \\h", "7.2") + said(" of old"));
    const bytes = await elsewhere(body, OUTLINE);
    const xml = xmlOf(bytes);
    expect(xmlOf((await edit(bytes, change)).bytes)).toBe(xml.replace("of old", "of new"));

    // Once a heading changes, the entries follow it; the others keep their page.
    const made = await edit(bytes, { op: "set", block: blockOf(bytes, "# Term"), text: "Duration" });
    expect(xmlOf(made.bytes)).toContain("Figure 1 - Sales");
    expect(around(made.bytes, "PAGEREF")).toMatch(/Liability.*<w:t>7</u);
    expect(xmlOf(made.bytes)).toContain("<w:t>Duration</w:t></w:r></w:hyperlink>");
  });

  it("are one block to their end, and count once where a copy is kept", async () => {
    const contents =
      paragraph(opened(PLAN) + said("Intro") + tab + said("1"), styled("T1")) + paragraph(mark("end"));
    const bytes = await elsewhere(contents + heading("Intro"), OUTLINE);
    const added = await edit(bytes, { op: "insert", after: 1, content: "Between" });
    expect(linesOf(added.bytes)).toEqual(["[contents]", "Between", "# Intro"]);
    expect(xmlOf(added.bytes)).toMatch(/w:fldCharType="end".*Between/su);
    expect(xmlOf((await edit(bytes, { op: "delete", block: 1 })).bytes)).not.toContain("fldChar");

    const caption = (number: number, text: string): string =>
      paragraph(said("Figure ") + complex("SEQ Figure", String(number)) + said(` - ${text}`), styled("Cap"));
    const box = `<w:txbxContent>${caption(1, "Boxed")}</w:txbxContent>`;
    const copies = run(
      `<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice Requires="wps">${box}</mc:Choice><mc:Fallback>${box}</mc:Fallback></mc:AlternateContent>`,
    );
    const twice = await elsewhere(paragraph(copies) + caption(2, "Second") + line("old"), OUTLINE);
    expect(linesOf((await edit(twice, change)).bytes)).toContain("[caption] Figure 2 - Second");
  });
});

describe("what a paragraph holds beside its words", () => {
  const drawing = "<w:drawing/>";

  it("stays with the words it stands for, or is said to be gone", async () => {
    const formula =
      '<m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:r><m:t>E=mc2</m:t></m:r></m:oMath>';
    const control = `<w:sdt><w:sdtPr/><w:sdtContent>${said("ACME")}</w:sdtContent></w:sdt>`;
    const inserted = `<w:ins w:id="3" w:author="Z">${said(" now")}</w:ins>`;
    const target = `<w:bookmarkStart w:id="5" w:name="_Ref1"/>${said("Figure 1")}<w:bookmarkEnd w:id="5"/>`;
    const link = `<w:hyperlink w:anchor="_Ref1">${said("the plan")}</w:hyperlink>`;
    const bytes = await elsewhere(
      paragraph(complex("REF _Ref1 \\h", "Figure 1") + said(" by ") + control + formula + link) +
        paragraph(target) +
        paragraph(control + said(" pays ") + formula + inserted),
    );
    const made = await edit(
      bytes,
      { op: "set", block: 1, text: "In Figure 1, ACME says *E=mc2* in the plan." },
      { op: "set", block: 3, text: "Someone pays" },
    );
    const [first = ""] = xmlOf(made.bytes).split("</w:p>");
    for (const kept of ["REF _Ref1", "<w:sdt>", "<m:oMath", 'w:anchor="_Ref1"'])
      expect(first).toContain(kept);
    expect(made.warnings).toEqual([
      "block 3: a control, a formula, the tracked changes did not stay in the new text",
    ]);
  });

  it("stays when the text makes several blocks, or stands in the same run", async () => {
    const note = run('<w:footnoteReference w:id="2"/>');
    const bytes = await elsewhere(
      paragraph(run(drawing) + said("Hello") + note) +
        paragraph(run('<w:br w:type="page"/><w:t>Chapter one</w:t>')),
    );
    const made = await edit(
      bytes,
      { op: "set", block: 1, text: "Hello[^2]\n\nThere" },
      { op: "set", block: 2, text: "Chapter two" },
    );
    expect(made.warnings).toEqual([]);
    expect(linesOf(made.bytes)).toEqual(["Hello[^2]", "There", "Chapter two"]);
    expect(xmlOf(made.bytes)).toMatch(/<w:drawing\/>.*Hello.*footnoteReference.*w:type="page"/su);
  });

  it("is not taken for its words: a number or a word typed at the start stays", async () => {
    const list = '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>';
    const bytes = await elsewhere(
      line("1. Introduction", styled("H1")) +
        line("1. The Seller delivers.") +
        line("The act", list) +
        line("Hello"),
      OUTLINE,
    );
    const made = await edit(
      bytes,
      { op: "set", block: 1, text: "1. Context" },
      { op: "set", block: 2, text: "1. The Seller delivers by May." },
      { op: "set", block: 3, text: "[Client] signs" },
      { op: "set", block: 4, text: "<Client name>" },
    );
    expect(linesOf(made.bytes)).toEqual([
      "# 1. Context",
      "1. The Seller delivers by May.",
      "[Client] signs",
      "<Client name>",
    ]);
    const { message } = await refusal(edit(bytes, { op: "set", block: 4, text: "---" }));
    expect(message).toContain("nothing to write");
  });

  it("leads where the new words say, or it is said that it leads nowhere", async () => {
    const { bytes, warnings } = await edit(
      guide,
      { op: "set", block: at("Done."), text: "See @tbl:steps, @tbl:none and it[^9]." },
      {
        op: "insert",
        after: at("Done."),
        content: "Table: Others {#tbl:steps}\n\n| a | b |\n|---|---|\n| 1 | 2 |",
      },
    );
    expect(around(bytes, "@tbl:none")).toContain("REF _tbl_steps");
    expect(warnings).toEqual([
      expect.stringContaining("'tbl:none' names nothing"),
      expect.stringContaining("[^9] calls no note"),
      expect.stringContaining("{#tbl:steps} is already the name"),
    ]);
    expect(xmlOf(bytes).split('w:name="_tbl_steps"')).toHaveLength(2);
  });

  it("is a caption when a picture is given one, and code without its fence", async () => {
    const { bytes } = await create("Text\n\n```\na = 'x'\n```\n\nEnd");
    const made = await edit(
      bytes,
      { op: "set", block: 1, text: "![My caption](site.png)" },
      { op: "set", block: 2, text: "```py\nb = 'y'\n```" },
    );
    expect(linesOf(made.bytes)).toEqual([
      "[caption] Figure 1 – My caption",
      "[picture: My caption]",
      "[code] b = 'y'",
      "End",
    ]);
  });
});

describe("the rows of a table made elsewhere", () => {
  const letters = tableOf(["H", "h"], ["a", "1"], ["b", "2"], ["c", "3"]) + line("");
  const rowsIn = async (body: string, ...ops: Parameters<typeof edit>[1][]): Promise<unknown> =>
    linesOf((await edit(await elsewhere(body), ...ops)).bytes)[0];

  it("keep the numbers they had before the call", async () => {
    const add = (name: string) => ({ op: "add_row", after: 2, values: [name, "0"] });
    expect(await rowsIn(letters, { op: "delete_row", row: 2 }, { op: "delete_row", row: 3 })).toEqual([
      ["H", "h"],
      ["c", "3"],
    ]);
    const cell = { op: "set_cell", row: 3, col: 1, text: "B" };
    expect(await rowsIn(letters, add("x"), add("y"), cell)).toEqual([
      ["H", "h"],
      ["a", "1"],
      ["x", "0"],
      ["y", "0"],
      ["B", "2"],
      ["c", "3"],
    ]);
    const gone = await refusal(rowsIn(letters, { op: "delete_row", row: 3 }, cell));
    expect(gone.message).toContain("row 3 was deleted by an earlier operation");
  });

  it("are not emptied by an oversight, and may have a title above them", async () => {
    const unread = await refusal(rowsIn(letters, { op: "set_cell", row: 2, col: 1 }));
    expect(unread.message).toContain("'text' is required");
    expect(await rowsIn(letters, { op: "set_cell", row: 2, col: 1, text: "" })).toContainEqual(["", "1"]);
    const titled = tableOf([['<w:gridSpan w:val="2"/>', line("Title")]], ["City", "Sales"], ["Lyon", "1"]);
    const values = { Sales: "2", City: "Nice" };
    expect(await rowsIn(titled + line(""), { op: "add_row", values })).toEqual([
      ["Title"],
      ["City", "Sales"],
      ["Lyon", "1"],
      ["Nice", "2"],
    ]);
  });

  it("keep what merged cells say, and give a new one only their look", async () => {
    const [first, next] = ['<w:vMerge w:val="restart"/>', "<w:vMerge/>"];
    const held = paragraph(run("<w:drawing/>") + said("North") + run('<w:footnoteReference w:id="2"/>'));
    const merged = tableOf(["Region", "Sales"], [[first, held], "1"], [[next, line("")], "2"]) + line("");
    expect(await rowsIn(merged, { op: "delete_row", row: 2 })).toEqual([
      ["Region", "Sales"],
      ["North[^2]", "2"],
    ]);
    const made = await edit(await elsewhere(merged), { op: "add_row", values: ["South", "3"] });
    expect(linesOf(made.bytes)[0]).toContainEqual(["South", "3"]);
    expect(around(made.bytes, "South", "w:tr")).not.toMatch(/vMerge|drawing|footnoteReference/u);
    const inside = await edit(await elsewhere(merged), { op: "add_row", after: 2, values: ["South", "3"] });
    expect(inside.warnings).toEqual(["'South' is left out: column 1 is one merged cell there"]);
  });

  it("give a new cell its properties before its text, where those above have none", async () => {
    const bare = tableOf(["A", "B"], ["x", "y"]).replaceAll(/<w:tcPr>.*?<\/w:tcPr>/gu, "");
    const { bytes } = await edit(await elsewhere(bare + line("")), { op: "add_row", values: ["new", "1"] });
    expect(around(bytes, "new", "w:tc")).toMatch(/^<w:tc>\s*<w:tcPr/u);
  });

  it("end each cell with a paragraph, even after a table", async () => {
    const nested = line("x") + tableOf(["in"]) + line("");
    const { bytes } = await edit(await elsewhere(tableOf(["A", "B"], [["", nested], "y"]) + line("")), {
      op: "set_cell",
      row: 2,
      col: 1,
      text: "new",
    });
    expect(xmlOf(bytes)).not.toMatch(/<\/w:tbl><\/w:tc>/u);
  });
});

describe("what stands around what changes", () => {
  it("is the next section after the end of one, and the end of the document after a control", async () => {
    const { bytes } = await create("Text\n\n::: landscape\nWide\n:::\n\nAfter");
    const made = await edit(bytes, { op: "insert", after: blockOf(bytes, "Wide"), content: `!${BAR}` });
    const width = Number(/<wp:extent cx="(\d+)"/u.exec(xmlOf(made.bytes))?.[1]);
    expect(width / 12_700).toBeLessThan(480);

    const control = `<w:sdt><w:sdtPr/><w:sdtContent>${line("Ref 1")}${line("Ref 2")}</w:sdtContent></w:sdt>`;
    const added = await edit(
      await elsewhere(control),
      { op: "append", content: "One" },
      { op: "append", content: "Two" },
    );
    expect(linesOf(added.bytes)).toEqual(["Ref 1", "Ref 2", "One", "Two"]);
    expect(xmlOf(added.bytes)).toMatch(/<\/w:sdt>.*One/su);
  });

  it("stays when the margins change: lengths are read as they are written, or said to be unread", async () => {
    const wide = await elsewhere(line("Text"));
    const { bytes, warnings } = await edit(wide, { op: "page", margins_cm: { left: "2,5 cm", top: "wide" } });
    expect(warnings).toEqual([expect.stringContaining("'wide' is not a margin")]);
    expect(xmlOf(bytes)).toContain(
      '<w:pgMar w:top="1417" w:right="1417" w:bottom="1417" w:left="1417" w:header="708" w:footer="708" w:gutter="0"/>',
    );
    const more = await edit(wide, { op: "page", margins_cm: "30 mm", orientation: "sideways" });
    expect(more.warnings).toEqual([expect.stringContaining("'sideways' is not known")]);
    expect(xmlOf(more.bytes)).toMatch(/w:left="1701" w:header="708"/u);
  });

  it("is the comments of its notes, and the one style of its tables", async () => {
    const comment = `<w:comment w:id="0" w:author="Z">${line("Seen")}</w:comment>`;
    const note = `<w:footnote w:id="2">${paragraph(run('<w:commentReference w:id="0"/>'))}</w:footnote>`;
    const style = '<w:style w:type="table" w:styleId="TableNormal"><w:name w:val="Table Normal1"/></w:style>';
    const bytes = await elsewhere(line("a") + line("b"), style, { comments: comment, footnotes: note });
    const made = await edit(
      bytes,
      { op: "delete", block: 1 },
      { op: "append", content: "| a | b |\n|---|---|\n| 1 | 2 |" },
    );
    expect(xmlOf(made.bytes, "word/comments.xml")).toContain("Seen");
    expect(xmlOf(made.bytes, "word/styles.xml").split('w:styleId="TableNormal"')).toHaveLength(2);
  });
});
