// SPDX-License-Identifier: MIT
/** packages/office/test/documents/kept.test.ts — what a change must leave as it was in the documents of other programs: sections, fields, tables of contents, controlled rows. */
import { describe, expect, it } from "vitest";

import { editDocument } from "../../src/documents/edit";
import { Notes } from "../../src/input/fields";
import type { Fields } from "../../src/input/fields";
import { OfficePackage } from "../../src/ooxml/package";
import { numberContents } from "../../src/pdf/contents";
import { contextOf, NOW } from "../context";
import { refusal } from "../sheets/tools";
import {
  complex,
  create,
  edit,
  elsewhere,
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

const H1 = styled("H1");
const LANDSCAPE = '<w:sectPr><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/></w:sectPr>';
const count = (text: string, part: string): number => text.split(part).length - 1;
const link = (target: string, content: string): string =>
  `<w:hyperlink w:anchor="${target}">${content}</w:hyperlink>`;
const heading = (text: string, id: number): string =>
  paragraph(
    `<w:bookmarkStart w:id="${id}" w:name="_Toc${id}"/>${said(text)}<w:bookmarkEnd w:id="${id}"/>`,
    H1,
  );
const tracked = async (bytes: Uint8Array, ...ops: Fields[]): Promise<Uint8Array> =>
  (await editDocument(bytes, { ops, track: true }, contextOf({}), new Notes())).bytes;

describe("a table of contents written again", () => {
  const contents = (instruction: string, end: string): string =>
    paragraph(opened(instruction) + link("_Toc1", said("One")), styled("T1")) + end;
  const TOC = 'TOC \\o "1-3" \\h';

  it.each([
    ["section", paragraph(mark("end"), LANDSCAPE), "w:orient"],
    ["page", paragraph(mark("end") + run('<w:br w:type="page"/>')), 'w:type="page"'],
  ])("keeps the end of the %s its last paragraph holds", async (_, end, kept) => {
    const bytes = await elsewhere(contents(TOC, end) + heading("One", 1) + heading("Two", 2), OUTLINE);
    const xml = xmlOf((await edit(bytes, { op: "replace", find: "Two", replace: "Deux" })).bytes);
    expect(count(xml, kept)).toBe(1);
    expect(count(xml, 'w:fldCharType="end"')).toBe(1);
    expect(xml.indexOf(">Deux<")).toBeLessThan(xml.indexOf(kept));
  });

  it("keeps the entries of the other styles it lists", async () => {
    const styles = `${OUTLINE}<w:style w:type="paragraph" w:styleId="Ap"><w:name w:val="Appendix"/></w:style>`;
    const end = paragraph(link("_Toc2", said("Annex")) + mark("end"), styled("T1"));
    const body = contents(`${TOC} \\t "Appendix,1"`, end) + heading("One", 1) + line("Annex", styled("Ap"));
    const { bytes } = await edit(await elsewhere(body, styles), {
      op: "replace",
      find: "One",
      replace: "First",
    });
    expect(
      xmlOf(bytes)
        .split(LANDSCAPE)[0]
        ?.match(/<w:hyperlink.*?<\/w:hyperlink>/gsu),
    ).toHaveLength(2);
  });

  it.each([
    ["shows none", `${TOC} \\n`, ""],
    ["has them as texts", TOC, `${run("<w:tab/>")}${said("1")}`],
  ])("gets no page when it %s", async (_, instruction, page) => {
    const entry = paragraph(opened(instruction) + link("_Toc1", said("One") + page) + mark("end"));
    const bytes = await elsewhere(entry + heading("One", 1), OUTLINE);
    expect(await numberContents(bytes, NOW, new Notes())).toBe(bytes);
  });
});

it("gives their pages to the entries another program left without them", async () => {
  const page = run("<w:tab/>") + opened("PAGEREF _Toc1 \\h") + mark("end");
  const entry = paragraph(opened('TOC \\o "1-3" \\h') + link("_Toc1", said("One") + page) + mark("end"));
  const bytes = await elsewhere(entry + heading("One", 1), OUTLINE);
  const xml = xmlOf(await numberContents(bytes, NOW, new Notes()));
  expect(xml).toMatch(/<w:tab\/><\/w:r><w:fldSimple w:instr="[^"]*PAGEREF _Toc1 [^"]*">.*?>1<\/w:t>/su);
  expect(count(xml, 'w:fldCharType="begin"')).toBe(1);
});

describe("fields", () => {
  const CITED = "ADDIN ZOTERO_ITEM {}";

  it("stay when the new words still say what they show, and are told when they do not", async () => {
    const bytes = await elsewhere(paragraph(said("As ") + complex(CITED, "(Doe 2020)") + said(" says.")));
    const kept = await edit(bytes, { op: "set", block: 1, text: "It is so (Doe 2020), they say." });
    expect(xmlOf(kept.bytes)).toContain(CITED);
    expect(kept.warnings).toEqual([]);
    const lost = await edit(bytes, { op: "set", block: 1, text: "Nobody says." });
    expect(xmlOf(lost.bytes)).not.toContain("fldChar");
    expect(lost.warnings).toEqual([expect.stringContaining("a field")]);
  });

  it("over several paragraphs are not cut, but go whole", async () => {
    const body = paragraph(opened("BIBLIOGRAPHY") + said("Doe")) + paragraph(said("Roe") + mark("end"));
    const bytes = await elsewhere(line("Text") + body);
    expect((await refusal(edit(bytes, { op: "delete", block: 3 }))).code).toBe("invalid_op");
    expect(linesOf((await edit(bytes, { op: "delete", block: 2, to: 3 })).bytes)).toEqual(["Text"]);
  });

  it("that led to a deleted table are told", async () => {
    const table = (name: string): string =>
      `Table: ${name} {#tbl:${name}}\n\n| A | B |\n|---|---|\n| 1 | 2 |`;
    const { bytes } = await create(`See @tbl:a and @tbl:b.\n\n${table("a")}\n\n${table("b")}`);
    const { warnings } = await edit(bytes, { op: "delete", block: 3 });
    expect(warnings).toEqual([expect.stringMatching(/still says 'Table\s1'/u)]);
  });
});

describe("a tracked change", () => {
  it("leaves the rows of a control in their place", async () => {
    const table = tableOf(["Item", "Qty"], ["Desk", "1"], ["Total", "1"]).replace(
      /(<w:tr>(?:(?!<\/w:tr>).)*Desk.*?<\/w:tr>)/su,
      "<w:sdt><w:sdtPr/><w:sdtContent>$1</w:sdtContent></w:sdt>",
    );
    const bytes = await elsewhere(table + line("End"));
    const xml = xmlOf(await tracked(bytes, { op: "set_cell", table: 1, row: 3, col: 2, text: "two" }));
    const places = ["Item", "Desk", "Total"].map((text) => xml.indexOf(`>${text}<`));
    expect(places).toEqual(places.toSorted((a, b) => a - b));
    expect(count(xml, "<w:del ")).toBe(1);
  });

  it("of one cell marks that cell only, in a table of single words", async () => {
    const { bytes } = await create("| Region | Sales |\n|---|---|\n| North | 1200 |\n| South | 980 |");
    const xml = xmlOf(await tracked(bytes, { op: "set_cell", table: 1, row: 3, col: 2, text: "990" }));
    expect([count(xml, "<w:tbl>"), count(xml, "<w:del ")]).toEqual([1, 1]);
  });

  it("that deletes a section gives it back when it is rejected", async () => {
    const bytes = await elsewhere(line("A") + line("B", LANDSCAPE) + line("C"));
    const gone = await tracked(bytes, { op: "delete", block: 1, to: 2 });
    const { bytes: back } = await edit(gone, { op: "reject" });
    expect(linesOf(back)).toEqual(["A", "B", "C"]);
    expect(count(xmlOf(back), "<w:sectPr>")).toBe(2);
  });

  it("of columns is settled with the others", async () => {
    const bytes = await elsewhere(
      tableOf(["A", ['<w:cellDel w:id="1" w:author="Ana"/>', paragraph(said("B"))]]) + line("End"),
    );
    const [accepted, rejected] = await Promise.all(
      ["accept", "reject"].map(async (op) => xmlOf((await edit(bytes, { op })).bytes)),
    );
    expect([count(accepted ?? "", "<w:tc>"), count(rejected ?? "", "<w:tc>")]).toEqual([1, 2]);
    expect(rejected).not.toContain("cellDel");
  });
});

describe("a document that gets something else", () => {
  it("keeps the numbers of a list that was there under a new one of the same kind", async () => {
    const point = (text: string): string =>
      line(text, '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="4"/></w:numPr>');
    const level =
      '<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:pStyle w:val="H1"/><w:lvlText w:val="%1."/></w:lvl>';
    const numbering = `<w:abstractNum w:abstractNumId="7"><w:nsid w:val="1A2B3C4D"/>${level}</w:abstractNum><w:num w:numId="4"><w:abstractNumId w:val="7"/></w:num>`;
    const bytes = await elsewhere(line("Text") + point("One") + point("Two"), OUTLINE, { numbering });
    const made = await edit(bytes, { op: "insert", before: 1, content: "1. New\n2. Newer\n\nThen:" });
    expect(linesOf(made.bytes)).toEqual(["1. New", "2. Newer", "Then:", "Text", "1. One", "2. Two"]);
    const parts = xmlOf(made.bytes, "word/numbering.xml");
    expect([count(parts, "<w:nsid"), count(parts, "<w:pStyle")]).toEqual([1, 1]);
  });

  it("starts its table of contents on a page of its own", async () => {
    const { bytes } = await create({ lang: "en", title: "Report", toc: true, content: "# One\n\n# Two" });
    const toc = Object.entries(read(bytes)["content"] as Fields).find(([, text]) =>
      /contents/iu.test(String(text)),
    );
    const { bytes: made } = await edit(bytes, { op: "format", block: Number(toc?.[0]), new_page: true });
    expect(xmlOf(made)).toMatch(
      /<w:sdt><w:sdtPr>.*?<w:sdtContent><w:p><w:pPr>(?:(?!<\/w:pPr>).)*<w:pageBreakBefore\/>/su,
    );
    expect(count(xmlOf(made), "pageBreakBefore")).toBe(1);
  });

  it("has a text replaced in its table of contents too, and tells no place left", async () => {
    const { bytes } = await create({ lang: "en", content: "[TOC]\n\n# Sales of 2025\n\nIn 2025 we sold." });
    const { bytes: made, warnings } = await edit(bytes, { op: "replace", find: "2025", replace: "2026" });
    expect(warnings).toEqual([]);
    expect(xmlOf(made)).not.toContain("2025");
  });

  it("has a cover before the grid of its lines, under the header a template gives it", async () => {
    const template = await elsewhere(
      `${line("Text")}<w:sectPr><w:headerReference w:type="first" r:id="rId9"/><w:docGrid w:linePitch="360"/></w:sectPr>`,
    );
    const given = { template: "t.dotx", title: "Offer", cover: true, content: "# One\n\nText" };
    const xml = xmlOf((await create(given, { "t.dotx": template })).bytes);
    expect(xml).toMatch(/<w:titlePg\/>.*<w:docGrid/su);
    expect(count(xml, 'w:type="first"')).toBe(1);
  });
});

describe("a control bound to a value kept elsewhere", () => {
  const bound = (content: string): string =>
    `<w:sdt><w:sdtPr><w:alias w:val="Title"/><w:dataBinding w:xpath="/title[1]"/></w:sdtPr><w:sdtContent>${content}</w:sdtContent></w:sdt>`;

  it.each([
    { op: "replace", find: "Old", replace: "New" },
    { op: "set", block: 1, text: "New" },
    { op: "fill", values: { title: "New" } },
  ])("keeps what $op writes in it", async (op) => {
    for (const body of [bound(line("Old")), paragraph(bound(said("Old")))]) {
      const { bytes } = await edit(await elsewhere(body + line("Text")), op);
      expect(linesOf(bytes)[0]).toBe("New");
      expect(xmlOf(bytes)).not.toContain("dataBinding");
    }
  });

  it("stays bound when its words do not change", async () => {
    const bytes = await elsewhere(bound(line("Old")) + line("Text"));
    expect(xmlOf((await edit(bytes, { op: "set", block: 2, text: "New" })).bytes)).toContain("dataBinding");
  });
});

describe("the header and the footer of another program", () => {
  const FOOT = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  /** A document with this footer, or this header, on all its pages. */
  const having = async (kind: "header" | "footer", content: string): Promise<Uint8Array> => {
    const { bytes } = await create({ lang: "en", content: "Text", [kind]: "Old words" });
    const file = OfficePackage.open(bytes);
    const part = file.names().find((name) => name.startsWith(`word/${kind}`)) ?? "";
    const root = kind === "header" ? "w:hdr" : "w:ftr";
    file.set(part, Buffer.from(`<${root} ${FOOT}>${content}</${root}>`), file.contentType(part));
    return file.write();
  };

  it.each([
    [
      "ACME — Page 1 of 3",
      said("ACME — Page ") + complex("PAGE", "1") + said(" of ") + complex("NUMPAGES", "3"),
      "ACME",
    ],
    ["Page 1 | ACME", said("Page ") + complex("PAGE", "1") + said(" | ACME"), "ACME"],
    [
      "ACME (1/3) Internal",
      said("ACME (") + complex("PAGE", "1") + said("/") + complex("NUMPAGES", "3") + said(") Internal"),
      "ACME Internal",
    ],
    ["Group 1", said("Working Group ") + complex("PAGE", "1"), "Working Group"],
    ["- 1 -", said("- ") + complex("PAGE", "1") + said(" -"), undefined],
    ["Page | 1", said("Page | ") + complex("PAGE", "1"), undefined],
    ["1 | Page", complex("PAGE", "1") + said(" | Page"), undefined],
    [
      "Pagina 1 van 3",
      said("Pagina ") + complex("PAGE", "1") + said(" van ") + complex("NUMPAGES", "3"),
      undefined,
    ],
    ["Page n° 1 | ACME", said("Page n° ") + complex("PAGE", "1") + said(" | ACME"), "ACME"],
    [
      "ACME 1, computed",
      said("ACME ") +
        mark("begin") +
        run("<w:instrText> = </w:instrText>") +
        complex("PAGE", "2") +
        run("<w:instrText> - 1 </w:instrText>") +
        mark("separate") +
        said("1") +
        mark("end"),
      "ACME",
    ],
  ])("loses its number of pages alone: %s", async (_, content, left) => {
    const made = await edit(await having("footer", paragraph(content)), { op: "page", page_numbers: false });
    expect(read(made.bytes)["footer"]).toBe(left);
  });

  it("keeps its logo and its watermark under other words", async () => {
    const logo = run("<w:drawing/>");
    const bytes = await having(
      "header",
      paragraph(logo) + paragraph(said("Old words")) + paragraph(said("Paris")),
    );
    const { bytes: made } = await edit(bytes, { op: "page", header: "New words {PAGE}" });
    expect(read(made)["header"]).toBe("New words {PAGE}");
    const [part = ""] = OfficePackage.open(made)
      .names()
      .filter((name) => name.startsWith("word/header"));
    expect(xmlOf(made, part)).toContain("<w:drawing/>");
    const { bytes: drafted } = await create({
      lang: "en",
      content: "Text",
      header: "Old",
      watermark: "DRAFT",
    });
    for (const header of ["New", ""])
      expect(read((await edit(drafted, { op: "page", header })).bytes)["header"]).toBe(
        `${header}[watermark: DRAFT]`,
      );
  });

  const partsOf = (bytes: Uint8Array, kind: "header" | "footer"): string[] =>
    OfficePackage.open(bytes)
      .names()
      .filter((name) => name.startsWith(`word/${kind}`))
      .map((name) => xmlOf(bytes, name));

  it("counts its pages after a tab, on a second line and in a link", async () => {
    const { bytes } = await create({
      lang: "en",
      content: "Text",
      footer: "ACME\t{PAGE}/{NUMPAGES}\n[Page {PAGE}](https://example.org)",
    });
    const [footer = ""] = partsOf(bytes, "footer");
    expect(footer).not.toContain("{");
    expect(footer.match(/w:instr=" (?:NUM)?PAGES? "/gu)).toHaveLength(3);
  });

  it("changes in the box that frames it, and on even pages beside a logo", async () => {
    const box = run(`<w:pict><w:txbxContent>${paragraph(said("Old words"))}</w:txbxContent></w:pict>`);
    const boxed = await edit(await having("header", paragraph(box)), { op: "page", header: "New words" });
    expect(partsOf(boxed.bytes, "header").join()).not.toContain("Old words");
    const file = OfficePackage.open(
      await having("header", paragraph(run("<w:drawing/>") + said("Old words"))),
    );
    const main = "word/document.xml";
    const [first = ""] = file.names().filter((name) => name.startsWith("word/header"));
    const even = Buffer.from(`<w:hdr ${FOOT}>${paragraph(said("Old words"))}</w:hdr>`);
    const id = file.relate(main, "header", file.set("word/header9.xml", even, file.contentType(first)));
    const reference = `<w:sectPr><w:headerReference w:type="even" r:id="${id}"/>`;
    file.set(main, Buffer.from(file.text(main).replace("<w:sectPr>", reference)), file.contentType(main));
    const paired = await edit(await file.write(), { op: "page", header: "New words" });
    expect(partsOf(paired.bytes, "header").map((xml) => /(?:New|Old) words/u.exec(xml)?.[0])).toEqual([
      "New words",
      "New words",
    ]);
  });

  it("says the number it is asked while the others go", async () => {
    const bytes = await having("footer", paragraph(said("Page ") + complex("PAGE", "1")));
    const made = await edit(bytes, { op: "page", header: "ACME {PAGE}", page_numbers: false });
    expect(read(made.bytes)).toMatchObject({ header: "ACME {PAGE}" });
    expect(partsOf(made.bytes, "footer").join()).not.toContain("PAGE");
  });

  it("is said to have lost the number of its page with its words", async () => {
    const bytes = await having("header", paragraph(said("ACME ") + complex("PAGE", "1")));
    const { warnings } = await edit(bytes, { op: "page", header: "New" });
    expect(warnings).toEqual([expect.stringContaining("{PAGE} in 'header'")]);
    expect((await edit(bytes, { op: "page", header: "New {PAGE}" })).warnings).toEqual([]);
  });
});

it("writes new words without what marked the old ones", async () => {
  const { bytes } = await create("~~100 €~~ 80 €");
  const made = await edit(bytes, { op: "set", block: 1, text: "Final price: 80 €" });
  expect(xmlOf(made.bytes)).not.toContain("<w:strike");
  const plain = '<w:strike w:val="0"/><w:u w:val="none"/>';
  const file = await elsewhere(line("Draft", "", plain));
  expect(xmlOf((await edit(file, { op: "set", block: 1, text: "Final" })).bytes)).toContain(plain);
  const linked = await edit(file, { op: "set", block: 1, text: "[Site](https://example.org)" });
  expect(xmlOf(linked.bytes)).not.toMatch(/<w:rStyle [^>]*\/>(?:(?!<w:t>).)*<w:u /su);
});

it("repeats a part with its table once for each item, whatever way it names their fields", async () => {
  const bytes = await elsewhere(
    ["{{#staff}}", "{{staff.name}}"].map((text) => line(text)).join("") +
      tableOf(["Role", "{{staff.role}}"], ["Pay", "{{pay}}"]) +
      ["{{#staff.away}}", "Away", "{{/staff.away}}", "{{/staff}}"].map((text) => line(text)).join(""),
  );
  const staff = [
    { name: "Ann", role: "Dev", pay: 10, away: false },
    { name: "Bob", role: "Ops", pay: 20, away: true },
  ];
  const { bytes: made, warnings } = await edit(bytes, { op: "fill", values: { staff } });
  const tables = [
    ["Dev", "10"],
    ["Ops", "20"],
  ].map(([role, pay]) => [
    ["Role", role],
    ["Pay", pay],
  ]);
  expect(linesOf(made)).toEqual(["Ann", tables[0], "Bob", tables[1], "Away"]);
  expect(warnings).toEqual([]);
});

it("counts among what it fills the rows of a list inside the part of another", async () => {
  const bytes = await elsewhere(
    line("{{#clients}}") +
      line("{{clients.name}}") +
      tableOf(["Item", "Price"], ["{{prices.item}}", "{{prices.price}}"]) +
      line("{{/clients}}"),
  );
  const clients = [{ name: "Ann" }, { name: "Bob" }];
  const made = await edit(bytes, { op: "fill", values: { clients, prices: [{ item: "Pen", price: 2 }] } });
  const table = [
    ["Item", "Price"],
    ["Pen", "2"],
  ];
  expect(linesOf(made.bytes)).toEqual(["Ann", table, "Bob", table]);
  expect(made.warnings).toEqual([]);
});

it("keeps or takes away the part of a template a value decides of", async () => {
  const part = (name: string): string => line(`{{#${name}}}`) + line(`About ${name}`) + line(`{{/${name}}}`);
  const bytes = await elsewhere(part("urgent") + part("paid") + part("note") + line("End"));
  const values = { urgent: false, paid: true, note: "To read" };
  const { bytes: made, warnings } = await edit(bytes, { op: "fill", values });
  expect(linesOf(made)).toEqual(["About paid", "About note", "End"]);
  expect(warnings).toEqual([]);
});

it("decides of the parts inside those it repeats, in a cell and in a line", async () => {
  const part = (name: string, ...texts: string[]): string =>
    [`{{#${name}}}`, ...texts, `{{/${name}}}`].map((text) => line(text)).join("");
  const items = part("items", "Item {{name}}").replace(
    line("{{/items}}"),
    part("note", "Note: {{note}}") + part("vat", "With VAT") + line("{{/items}}"),
  );
  const bytes = await elsewhere(
    items +
      part("discount", "Less {{amount}}") +
      line("Price{{#net}} without tax{{/net}}{{#vat}}, all in{{/vat}}") +
      tableOf([["", part("vat", "Yes") + part("net", "No")]]),
  );
  const values = {
    vat: true,
    net: false,
    discount: false,
    amount: "10 %",
    items: [
      { name: "Desk", note: "fragile" },
      { name: "Chair", note: "" },
    ],
  };
  const { bytes: made, warnings } = await edit(bytes, { op: "fill", values });
  expect(linesOf(made)).toEqual([
    "Item Desk",
    "Note: fragile",
    "With VAT",
    "Item Chair",
    "With VAT",
    "Price, all in",
    "[box] Yes",
  ]);
  expect(warnings).toEqual([]);
});

it("starts a page after a break that ended what was put before, at the end", async () => {
  const { bytes } = await create("One");
  const put = (content: string): Fields => ({ op: "insert", after: 1, content });
  const xml = xmlOf((await edit(bytes, put("Two\n\n<!-- pagebreak -->"), put("Three"))).bytes);
  expect(xml).toMatch(/<w:pageBreakBefore\/>(?:(?!<w:p>).)*Three/su);
});

it("finds a heading that is a number", async () => {
  const { bytes } = await create("# 2025\n\nText");
  const made = await edit(bytes, { op: "insert", after: "2025", content: "New" });
  expect(Object.values(read(made.bytes)["content"] as Fields)[1]).toBe("New");
});

it("writes ==words== highlighted, and reads them back", async () => {
  const { bytes } = await create("Some ==words== here, a == b == c.");
  expect(xmlOf(bytes)).toContain('<w:highlight w:val="yellow"/>');
  expect(linesOf(bytes)).toContain("Some ==words== here, a == b == c.");
});

it("names the chart it refuses", async () => {
  await expect(create("```chart pie Sales\n\n```")).rejects.toThrow("chart 'Sales'");
});
