// SPDX-License-Identifier: MIT
/** packages/office/test/documents/create.test.ts — a document from Markdown: its styles, its numbers, its figures, its pages, and the design of a template kept. */
import { describe, expect, it } from "vitest";

import { OfficePackage } from "../../src/ooxml/package";
import { Workbook } from "../../src/sheets/workbook";
import { BAR, BROKEN, FIGURES, FLOWS, TABLE } from "../context";
import { create as createBook, refusal, SALES } from "../sheets/tools";
import { around, blockOf, create, elsewhere, GUIDE, line, linesOf, read, xmlOf } from "./tools";

const partsIn = (bytes: Uint8Array, folder: string): string[] =>
  OfficePackage.open(bytes)
    .names()
    .filter((name) => name.startsWith(folder) && !name.endsWith(".rels"));

describe("the text of a document", () => {
  it("takes its look from styles alone", async () => {
    const { bytes, answer, warnings } = await create(GUIDE);
    expect(warnings).toEqual([]);
    expect(answer).toMatchObject({
      outline: { 1: "[title] Setup guide", 4: "# Before you start", 13: "# Installing" },
    });
    expect(around(bytes, "Before you start")).toContain('<w:pStyle w:val="Heading1"/>');
    expect(around(bytes, "a server")).not.toContain("w:rPr");
    expect(read(bytes)).toMatchObject({
      title: "Setup guide",
      notes: { 1: "Those who install." },
      footer: "Page {PAGE} of {NUMPAGES}",
    });
  });

  it("numbers its tables and its figures, and what refers to them", async () => {
    const { bytes } = await create(GUIDE);
    expect(linesOf(bytes)).toEqual(
      expect.arrayContaining([
        "This guide is for the team.[^1] The steps are in Table 1.",
        "[caption] Table 1 – Steps",
        "[caption] Figure 1 – Revenue (k€)",
      ]),
    );
    expect(around(bytes, "The steps are in")).toMatch(/<w:fldSimple w:instr=" REF _tbl_steps \\h ">/u);
  });

  it("starts the numbers of each list again, and keeps the levels of the points", async () => {
    const { bytes } = await create("1. One\n2. Two\n\nThen:\n\n1. First\n   - inside\n2. Second");
    expect(linesOf(bytes)).toEqual(["1. One", "2. Two", "Then:", "1. First", "  - inside", "2. Second"]);
  });

  it("writes boxes to tick, code, quotes and callouts", async () => {
    const { bytes } = await create(
      "- [x] done\n- [ ] to do\n\n```sh\nnpm  test\n```\n\n> A quote.\n> — Ann\n\n> [!WARNING]\n> Close the port.",
    );
    expect(linesOf(bytes)).toEqual([
      "- [x] done",
      "- [ ] to do",
      "[code] npm  test",
      "> A quote.",
      "> — Ann",
      "[!WARNING] Warning\nClose the port.",
    ]);
    expect(around(bytes, "Close the port.", "w:tbl")).toContain('<w:tblStyle w:val="CalloutWarning"/>');
  });

  it("follows the language of its labels and of its spaces", async () => {
    const { bytes } = await create({
      content: `# Rapport\n\nLe prix est de 12 € : c'est peu.\n\n[TOC]\n\n## Suite\n\n!${BAR}`,
    });
    expect(linesOf(bytes)).toContain("[caption] Figure 1 – Revenue (k€)");
    expect(xmlOf(bytes)).toContain("12\u00a0€\u00a0: c’est peu.");
    expect(read(bytes)["footer"]).toBe("Page {PAGE} sur {NUMPAGES}");
    expect(xmlOf(bytes)).toContain("<w:t>Sommaire</w:t>");
  });

  it("says what it could not do as asked", async () => {
    const { bytes, warnings } = await create(
      "See [the end](#nowhere) and this.[^lost]\n\n![Plan](plan.png)\n\n[^spare]: never called",
    );
    expect(warnings.join("\n")).toMatch(/nowhere[\s\S]*\[\^lost\][\s\S]*plan\.png|plan\.png[\s\S]*nowhere/u);
    expect(warnings.join("\n")).toContain("[^spare]");
    expect(linesOf(bytes)).toContain("Missing picture");
  });

  it("is refused when it is empty", async () => {
    expect(await refusal(create({ content: "  " }))).toMatchObject({ code: "empty_content" });
  });
});

describe("the tables and the figures of a document", () => {
  it("repeat their first row, align numbers and mark a total", async () => {
    const { bytes } = await create(
      "| Year | Sales |\n|---|---|\n| 2025 | 1 200 |\n| 2026 | 980 |\n| Total | 2 180 |",
    );
    const table = around(bytes, "Sales", "w:tbl");
    expect(table.match(/<w:tblHeader\/>/gu)).toHaveLength(1);
    expect(table).toMatch(/<w:tblLook [^>]*w:lastRow="1"/u);
    expect(around(bytes, "1\u00a0200")).toContain('<w:jc w:val="right"/>');
    expect(around(bytes, "2025")).not.toContain("w:jc");
  });

  it("are charts Word can edit, with the workbook of their numbers", async () => {
    const { bytes } = await create(`!${BAR}`);
    const file = OfficePackage.open(bytes);
    const [chart = ""] = partsIn(bytes, "word/charts/");
    expect(file.text(chart)).toContain("<c:barChart>");
    const book = Workbook.open(file.data(partsIn(bytes, "word/embeddings/")[0] ?? ""));
    expect(book.cells(book.sheet(1)).value(1, 2)).toBe("2025");
  });

  it("are tiles, rows or shapes when the chart is none of Word's", async () => {
    const { bytes } = await create(`!${FIGURES}\n\n!${TABLE}\n\n!${FLOWS}`);
    const said = JSON.stringify(linesOf(bytes));
    expect(said).toContain("5 457 k€");
    expect(said).toContain('["Ann","12"]');
    expect(said).toContain("[drawing: Flows]");
    expect(partsIn(bytes, "word/media/")).toEqual([]);
  });

  it("leave a grey frame when the chart cannot be drawn, and say why", async () => {
    const { bytes, warnings } = await create(`!${BROKEN}`);
    expect(warnings.at(-1)).toContain(`chart !${BROKEN} cannot be drawn (no root)`);
    expect(linesOf(bytes)).toContain(`!${BROKEN}`);
  });

  it("take the caption that names them, typed above or below", async () => {
    const table = (cell: string): string => `| ${cell} |\n|---|\n| 1 |`;
    const captions = async (...blocks: string[]): Promise<unknown[]> =>
      linesOf((await create(blocks.join("\n\n"))).bytes).map((said) =>
        Array.isArray(said) ? (said[0] as string[])[0] : String(said).slice(0, 27),
      );
    expect(await captions(table("A"), "Table: a", table("B"), "Table: b")).toEqual([
      "[caption] Table 1 – a",
      "A",
      "[caption] Table 2 – b",
      "B",
    ]);
    expect(await captions(table("A"), "Table: b", table("B"))).toEqual(["A", "[caption] Table 1 – b", "B"]);
    expect(await captions(table("A"), "Table: a", `!${BAR}`)).toEqual([
      "[caption] Table 1 – a",
      "A",
      "[caption] Figure 1 – Revenu",
      "[chart bar | Q1, Q2, Q3 | 2",
    ]);
    expect(await captions(`![Sales](!${BAR})`)).toEqual([
      "[caption] Figure 1 – Sales",
      "[chart bar | Q1, Q2, Q3 | 2",
    ]);
  });

  it("are named above, whatever they are", async () => {
    const { bytes } = await create(`| A |\n|---|\n| 1 |\n\nTable: Steps\n\n!${BAR}\n\n![The site](site.png)`);
    const lines = linesOf(bytes);
    expect([lines[0], lines[2], lines[4]]).toEqual([
      "[caption] Table 1 – Steps",
      "[caption] Figure 1 – Revenue (k€)",
      "[caption] Figure 2 – The site",
    ]);
  });

  it("have the width that is asked", async () => {
    const { bytes } = await create("![Site](site.png){width=50%}\n\n![Site](site.png){width=4cm}");
    const widths = [...xmlOf(bytes).matchAll(/<wp:extent cx="(\d+)"/gu)].map(
      ([, cx]) => Number(cx) / 360_000,
    );
    expect(widths[0]).toBeCloseTo(8, 0);
    expect(widths[1]).toBeCloseTo(4, 1);
  });

  it("never touch another table, and a document does not end with one", async () => {
    const { bytes } = await create("| A |\n|---|\n| 1 |\n\n> [!NOTE]\n> Text\n\n| B |\n|---|\n| 2 |");
    expect(xmlOf(bytes)).not.toMatch(/<\/w:tbl><w:tbl>/u);
    expect(xmlOf(bytes)).toMatch(/<\/w:tbl><w:p>.*<\/w:p><w:sectPr>/u);
  });
});

describe("the pages of a document", () => {
  it("have a table of contents that leads to the headings", async () => {
    const { bytes } = await create({
      title: "Report",
      toc: true,
      content: "# One\n\nText\n\n## Two\n\nText",
      lang: "en",
    });
    const xml = xmlOf(bytes);
    const targets = [...xml.matchAll(/<w:hyperlink w:anchor="(_Toc\d+)"/gu)].map(([, name = ""]) => name);
    expect(targets).toHaveLength(2);
    for (const name of targets) expect(xml).toContain(`w:name="${name}"`);
    expect(linesOf(bytes).slice(0, 2)).toEqual(["[title] Report", "[contents]"]);
    // The numbers of its pages are for Word to find: no dots lead to nothing.
    expect(around(bytes, "One")).not.toContain("<w:tab/>");
    expect(xmlOf(bytes, "word/settings.xml")).toContain('<w:updateFields w:val="true"/>');
  });

  it("follow each other without an empty one between two zones", async () => {
    const { bytes } = await create("::: landscape\nOne\n:::\n\n::: landscape\nTwo\n:::");
    expect(xmlOf(bytes).match(/<w:sectPr>/gu)).toHaveLength(2);
    expect(linesOf(bytes)).toEqual(["One", "Two"]);
  });

  it("are turned or in columns for a part of the text only", async () => {
    const { bytes } = await create(
      "Before\n\n::: landscape\nWide\n:::\n\n::: columns 2\nNarrow\n:::\n\nAfter",
    );
    const sections = [...xmlOf(bytes).matchAll(/<w:sectPr>.*?<\/w:sectPr>/gsu)].map(([xml]) => xml);
    expect(sections.map((xml) => xml.includes("landscape"))).toEqual([false, true, false, false]);
    expect(sections.map((xml) => /w:num="2"/u.test(xml))).toEqual([false, false, true, false]);
    expect(around(bytes, "Wide")).toContain("w:sectPr");
  });

  it("have the size of text the theme asks, with the rest of it", async () => {
    const { bytes, warnings } = await create({
      content: "Text",
      theme: { accent: "#00693C", font_size: 12 },
    });
    expect(xmlOf(bytes, "word/styles.xml")).toMatch(/<w:docDefaults>.*?<w:sz w:val="24"\/>/su);
    expect(xmlOf(bytes, "word/theme/theme1.xml")).toContain('<a:accent1><a:srgbClr val="00693C"/>');
    expect(warnings).toEqual([]);
  });

  it("have a cover, a header, a footer and a word across them", async () => {
    const { bytes } = await create({
      title: "Report",
      subtitle: "Third quarter",
      author: "Ann",
      cover: true,
      content: "Text",
      header: "ACME",
      footer: "Internal",
      watermark: "DRAFT",
      page: { size: "A5", margins_cm: 2 },
      lang: "en",
    });
    expect(read(bytes)).toMatchObject({
      header: "ACME[watermark: DRAFT]",
      footer: "Internal\tPage {PAGE} of {NUMPAGES}",
    });
    const xml = xmlOf(bytes);
    expect(xml).toContain("<w:titlePg/>");
    expect(xml).toContain('<w:pgSz w:w="8391" w:h="11906"/>');
    expect(xml).toMatch(/w:left="1134"/u);
  });
});

describe("a document in the design of a template", () => {
  const STYLES =
    '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults>' +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Titre1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:color w:val="7A1F3D"/><w:sz w:val="32"/></w:rPr></w:style>';
  const template = (): Promise<Uint8Array> =>
    elsewhere(line("Old heading", '<w:pStyle w:val="Titre1"/>') + line("Old text of the template"), STYLES);

  it("keeps a caption on the page of its picture, whatever its style says", async () => {
    const { bytes } = await create(
      { content: "![Site](site.png)", template: "letter.docx" },
      { "letter.docx": await template() },
    );
    expect(around(bytes, "Site")).toContain("<w:keepNext/>");
  });

  it("uses its styles, whatever their identifiers, and drops its text", async () => {
    const files = { "letter.docx": await template() };
    const { bytes, warnings } = await create(
      {
        template: "letter.docx",
        content: "# News\n\nA text.\n\n- a point\n\n# Next",
        theme: "teal",
        lang: "en",
      },
      files,
    );
    expect(linesOf(bytes)).toEqual(["# News", "A text.", "- a point", "# Next"]);
    expect(around(bytes, "News")).toContain('<w:pStyle w:val="Titre1"/>');
    expect(warnings.join()).toContain("'theme' is ignored");
    expect(xmlOf(bytes, "word/styles.xml")).toContain('w:ascii="Georgia"');
  });

  it("gives a file with macros, or a template, as an ordinary document", async () => {
    const file = OfficePackage.open(await template());
    file.retype(
      "word/document.xml",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.template.main+xml",
    );
    const { bytes } = await create({ template: "t.dotx", content: "Text" }, { "t.dotx": await file.write() });
    expect(OfficePackage.open(bytes).contentType("word/document.xml")).toMatch(/document\.main\+xml$/u);
  });

  it("is refused when the file is not one of Word", async () => {
    const files = { "book.xlsx": (await createBook(SALES)).bytes };
    expect(await refusal(create({ template: "book.xlsx", content: "Text" }, files))).toMatchObject({
      code: "wrong_format",
    });
  });

  it("lists what the template leaves to fill", async () => {
    const files = { "t.docx": await template() };
    const { answer } = await create(
      { template: "t.docx", content: "Dear {{name}},\n\nTODO: the offer" },
      files,
    );
    expect(answer).toMatchObject({ still_to_fill: ["name"], still_to_write: { 2: "TODO" } });
  });
});

it("a number of the title is found by its text", async () => {
  expect(blockOf((await create(GUIDE)).bytes, "Installing")).toBe(13);
});

describe("a text as a model types it", () => {
  it("keeps its code, its paths and its words between angle brackets", async () => {
    const { bytes } = await create(
      "Look:\n\n```\nprint(f'hello')\n```\n\n<Client name>\n\nPress <kbd>Ctrl</kbd>",
    );
    expect(linesOf(bytes)).toEqual(["Look:", "[code] print(f'hello')", "<Client name>", "Press `Ctrl`"]);
    expect(linesOf((await create(String.raw`Files are in C:\new\notes`)).bytes)).toEqual([
      String.raw`Files are in C:\new\notes`,
    ]);
    expect(linesOf((await create(String.raw`# One\n\nText`)).bytes)).toEqual(["[title] One", "Text"]);
  });

  it("calls its notes whatever their names, once its title is taken from it", async () => {
    const { bytes, warnings } = await create(
      "Text[^*] and[^1(]:\n\n- a\n\n[^*]: Star\n[^1(]: Odd\n[^2]: Spare",
    );
    expect(read(bytes)["notes"]).toEqual({ 1: "Star", 2: "Odd" });
    expect(warnings).toEqual(["note [^2] is not called in the text: it is left out"]);
    expect(linesOf((await create("# Report {#sec:r}\n\nText")).bytes)[0]).toBe("[title] Report");
  });

  it("names its tables and its figures in any alphabet, at any length, tiles too", async () => {
    const long = "tbl:a-very-long-name-for-the-table-of-the-";
    const rows = "| a | b |\n|---|---|\n| 1 | 2 |";
    const { bytes, warnings } = await create(
      `See @tbl:coûts, @${long}north, @${long}south, @fig:key and @tbl:none.\n\nTable: A {#tbl:coûts}\n\n${rows}\n\nTable: B {#${long}north}\n\n${rows}\n\nTable: C {#${long}south}\n\n${rows}\n\n!${FIGURES}{#fig:key}\n\n\`{#tbl:none}\``,
    );
    expect(linesOf(bytes)[0]).toBe("See Table 1, Table 2, Table 3, Figure 1 and @tbl:none.");
    expect(warnings).toEqual([expect.stringContaining("'tbl:none' names nothing")]);
  });

  it("starts a list at 0, ticks one box a point, and has nine levels at most", async () => {
    expect(linesOf((await create("0. zero\n1. one")).bytes)).toEqual(["0. zero", "1. one"]);
    expect(linesOf((await create("- [ ] one\n\n- [x] two")).bytes)).toEqual(["- [ ] one", "- [x] two"]);
    const deep = Array.from({ length: 11 }, (_, i) => `${"  ".repeat(i)}- l${i}`).join("\n");
    expect(xmlOf((await create(deep)).bytes)).not.toMatch(/w:ilvl w:val="(?:9|\d\d)"/u);
  });

  it("has the contents that are asked by their depth, and a cover only with a title", async () => {
    const { bytes, warnings } = await create({ content: "Text\n\n# A\n\n# B", toc: "2", cover: true });
    expect(linesOf(bytes)).toContain("[contents]");
    expect(warnings).toEqual(["a cover needs a title: give 'title'"]);
  });
});
