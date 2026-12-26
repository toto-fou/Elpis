// SPDX-License-Identifier: MIT
/** packages/office/test/documents/layout.test.ts — how blocks stand on the page, charts from their values, pictures in a line, and templates filled with lists and forms. */
import { beforeAll, describe, expect, it } from "vitest";

import { OfficePackage } from "../../src/ooxml/package";
import { FLOWS } from "../context";
import { create as createBook, refusal } from "../sheets/tools";
import {
  around,
  blockOf,
  create,
  edit,
  elsewhere,
  line,
  linesOf,
  paragraph,
  read,
  said,
  tableOf,
  xmlOf,
} from "./tools";

const SIGN = "| Name | Signature |\n|---|---|\n| Ana | ![Ana](site.png){width=2cm} |\n| Bo | |";

describe("charts from their values", () => {
  const CHART = "```chart bar Sales\nQ1: 10\nQ2: 12\n```";

  it("are native, with their title", async () => {
    const { bytes, warnings } = await create(CHART);
    expect(warnings).toEqual([]);
    expect(linesOf(bytes)).toEqual(["[caption] Figure 1 – Sales", "[chart bar | Q1, Q2 | Sales: 10, 12]"]);
    const file = OfficePackage.open(bytes);
    expect(file.names().filter((part) => /charts\/chart\d*\.xml$/u.test(part))).toHaveLength(1);
  });

  it("take new values in the look they have", async () => {
    const { bytes } = await create(CHART);
    const number = blockOf(bytes, "[chart");
    const { bytes: changed } = await edit(bytes, { op: "set", block: number, chart: "Q1: 20\nQ2: 30" });
    expect(linesOf(changed)[1]).toContain("20, 30");
  });

  it("say what is wrong with those that cannot be read", async () => {
    expect(await refusal(create("```chart bar\nnothing here\n```"))).toMatchObject({ code: "bad_chart" });
  });
});

describe("pictures in a line", () => {
  it("stand in a cell and in a header, no larger than asked", async () => {
    const { bytes, warnings } = await create({ content: SIGN, header: "![Logo](site.png) ACME", lang: "en" });
    expect(warnings).toEqual([]);
    expect(around(bytes, "wp:inline")).toContain('cx="720000"');
    const header =
      OfficePackage.open(bytes)
        .names()
        .find((part) => /header\d*\.xml$/u.test(part)) ?? "";
    expect(xmlOf(bytes, header)).toContain("<w:drawing>");
  });

  it("leave their words when they are not found", async () => {
    const { bytes, warnings } = await create(SIGN.replace("site", "sign"));
    expect(warnings.join()).toContain("sign.png");
    expect(xmlOf(bytes)).not.toContain("<w:drawing>");
  });
});

describe("the layout of blocks", () => {
  let made: Uint8Array;
  beforeAll(async () => {
    made = (await create(`# One\n\nText.\n\n${SIGN.replace(/!\[.*?\}/u, "x")}\n\n# Two\n\nEnd.`)).bytes;
  });
  const at = (text: string): number => blockOf(made, text);

  it("is asked for a paragraph, and a table", async () => {
    const { bytes } = await edit(
      made,
      { op: "format", block: "Two", new_page: true },
      { op: "format", block: at("End."), align: "right", keep_next: true, space_before: 12 },
      { op: "format", block: at("Signature"), widths: [30, 70], row_height: 1.5, keep_together: true },
    );
    expect(around(bytes, ">Two<")).toContain("<w:pageBreakBefore/>");
    expect(around(bytes, "End.")).toMatch(/<w:keepNext\/>.*w:before="240".*<w:jc w:val="right"\/>/u);
    const table = around(bytes, "Signature", "w:tbl");
    const [one, two] = [...table.matchAll(/<w:gridCol w:w="(\d+)"/gu)].map(([, width]) => Number(width));
    expect((two ?? 0) / (one ?? 1)).toBeCloseTo(7 / 3, 1);
    expect(table.match(/w:trHeight w:val="850"/gu)).toHaveLength(2);
    expect(table.match(/<w:cantSplit\/>/gu)).toHaveLength(3);
  });

  it("is that of a figure drawn by shapes, with its words", async () => {
    const { bytes } = await create(`Text\n\n!${FLOWS}`);
    const { bytes: half } = await edit(bytes, { op: "format", block: 3, width: "50%" });
    const sizes = /<wpg:grpSpPr>.*?<a:ext cx="(\d+)".*?<a:chExt cx="(\d+)".*?<w:sz w:val="(\d+)"/su;
    const [whole = 0, inside, size = 0] = sizes.exec(xmlOf(bytes))?.slice(1).map(Number) ?? [];
    const [width, still, small] = sizes.exec(xmlOf(half))?.slice(1).map(Number) ?? [];
    expect([width, still, small]).toEqual([whole / 2, inside, Math.round(size / 2)]);
  });

  it("refuses what does not fit the block", async () => {
    expect(await refusal(edit(made, { op: "format", block: at("End."), widths: [1, 2] }))).toBeTruthy();
    expect(await refusal(edit(made, { op: "format", block: at("Signature"), widths: [1] }))).toBeTruthy();
    const unknown = await refusal(edit(made, { op: "format", block: at("End."), style: "Nowhere at all" }));
    expect(unknown.fix).toContain("heading 1");
  });

  it("keeps the text that introduces a table with it", () => {
    expect(around(made, "Text.")).toContain("<w:keepNext/>");
  });

  it("follows the line above a table", async () => {
    const { bytes } = await create("Table: {widths=20,80 row_height=1cm}\n\n| A | B |\n|---|---|\n| 1 | 2 |");
    const table = around(bytes, "<w:gridCol", "w:tbl");
    const [one, two] = [...table.matchAll(/<w:gridCol w:w="(\d+)"/gu)].map(([, width]) => Number(width));
    expect((two ?? 0) / (one ?? 1)).toBeCloseTo(4, 1);
  });
});

describe("a template", () => {
  it("repeats its row and its blocks for each item", async () => {
    const template = await elsewhere(
      line("For {{client.name}}") +
        tableOf(["Item", "Price"], ["{{items.name}}", "{{items.price}}"], ["Total", "{{total}}"]) +
        line("{{#visits}}") +
        line("Visit of {{date}}") +
        line("{{/visits}}") +
        line("End"),
    );
    const values = {
      client: { name: "ACME" },
      items: [
        { name: "Desk", price: 120 },
        { name: "Lamp", price: 30 },
      ],
      visits: [{ date: "May 2" }, { date: "May 9" }],
      total: 150,
    };
    const { bytes, warnings } = await edit(template, { op: "fill", values });
    expect(warnings).toEqual([]);
    expect(linesOf(bytes)).toEqual([
      "For ACME",
      [
        ["Item", "Price"],
        ["Desk", "120"],
        ["Lamp", "30"],
        ["Total", "150"],
      ],
      "Visit of May 2",
      "Visit of May 9",
      "End",
    ]);
  });

  it("has its controls filled: texts, choices, boxes", async () => {
    const control = (about: string, content: string): string =>
      `<w:sdt><w:sdtPr>${about}</w:sdtPr><w:sdtContent>${content}</w:sdtContent></w:sdt>`;
    const w14 = 'xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"';
    const form = await elsewhere(
      paragraph(
        said("Name: ") + control('<w:alias w:val="Client name"/><w:showingPlcHdr/>', said("Click here")),
      ) +
        paragraph(
          control(
            '<w:tag w:val="level"/><w:dropDownList><w:listItem w:displayText="High" w:value="h"/></w:dropDownList>',
            said("Choose"),
          ),
        ) +
        paragraph(
          control(
            `<w:tag w:val="agreed"/><w14:checkbox ${w14}><w14:checked w14:val="0"/></w14:checkbox>`,
            said("☐"),
          ),
        ),
    );
    expect(read(form)["form"]).toEqual({ "Client name": "", level: "Choose", agreed: "☐" });
    const { bytes } = await edit(form, {
      op: "fill",
      values: { client_name: "ACME", level: "h", agreed: true },
    });
    expect(read(bytes)["form"]).toEqual({ "Client name": "ACME", level: "High", agreed: "☒" });
  });
});

describe("what a template and a chart leave nothing of", () => {
  it("pictures, notes and lists inside a repeated part", async () => {
    const { bytes } = await create(
      "{{#items}}\n\nI {{name}}[^1]\n\n![s](site.png)\n\n{{#subs}}\n\nSub {{t}}\n\n{{/subs}}\n\n{{/items}}\n\nEnd\n\n[^1]: Note.",
    );
    const items = [
      { name: "a", subs: [{ t: 1 }, { t: 2 }] },
      { name: "b", subs: [] },
    ];
    const filled = await edit(bytes, { op: "fill", values: { items } });
    const xml = xmlOf(filled.bytes);
    expect(xml.match(/<w:footnoteReference /gu)).toHaveLength(2);
    const ids = [...xml.matchAll(/<wp:docPr id="(\d+)"/gu)].map(([, id]) => id);
    expect([ids.length, new Set(ids).size]).toEqual([2, 2]);
    expect(linesOf(filled.bytes).filter((said) => /^Sub/u.test(String(said)))).toEqual(["Sub 1", "Sub 2"]);
  });

  it("an empty list, a total beside it, a picture in a cell", async () => {
    const table = await elsewhere(
      tableOf(["Item", "Sign"], ["{{items.name}}", "x"], ["Total {{items_total}}", "{{sig}}"]),
    );
    const some = { items: [{ name: "a" }, { name: "b" }], items_total: 3, sig: "![s](site.png)" };
    const { bytes } = await edit(table, { op: "fill", values: some });
    expect((linesOf(bytes)[0] as string[][]).map(([one]) => one)).toEqual(["Item", "a", "b", "Total 3"]);
    expect(xmlOf(bytes)).toContain("<w:drawing>");
    const none = await edit(table, { op: "fill", values: { ...some, items: [] } });
    expect((linesOf(none.bytes)[0] as string[][]).map(([one]) => one)).toEqual(["Item", "Total 3"]);
  });

  it("a link in the control of a header belongs to the header", async () => {
    const control = `<w:sdt><w:sdtPr><w:alias w:val="site"/></w:sdtPr><w:sdtContent>${line("x")}</w:sdtContent></w:sdt>`;
    const section = '<w:sectPr><w:headerReference w:type="default" r:id="rId2"/></w:sectPr>';
    const file = await elsewhere(paragraph("", section), "", { header: control });
    const { bytes } = await edit(file, { op: "fill", values: { site: "[Acme](https://acme.example)" } });
    expect(xmlOf(bytes, "word/header.xml")).toContain("<w:hyperlink");
    expect(xmlOf(bytes, "word/_rels/header.xml.rels")).toContain("acme.example");
  });

  it("widths follow the columns of a table with joined cells", async () => {
    const joined = tableOf(
      [["", paragraph(said("a"))], "b", "c"],
      [['<w:gridSpan w:val="2"/>', paragraph(said("d"))], "e"],
    );
    const file = await elsewhere(joined + line("End"));
    expect(await refusal(edit(file, { op: "format", block: 1, widths: [30, 70] }))).toBeTruthy();
    const { bytes } = await edit(file, { op: "format", block: 1, widths: [30, 50, 20] });
    expect(xmlOf(bytes)).not.toContain('w:w="0"');
  });

  it("a chart read from lines set in, its target and its percentages", async () => {
    const list =
      "x: [Q1, Q2]\nseries:\n  - name: Planned\n    values: [1, 2]\n  - name: Spent\n    values: [3, 4]";
    expect(linesOf((await create(`\`\`\`chart column\n${list}\n\`\`\``)).bytes).join()).toContain(
      "Planned: 1, 2 | Spent: 3, 4",
    );
    const rates = "x:\n- Q1\n- Q2\nRate: [90%, 95%]\ntarget: 92";
    const xml = xmlOf((await create(`\`\`\`chart column\n${rates}\n\`\`\``)).bytes, "word/charts/chart1.xml");
    expect(xml).toContain("<c:v>0.92</c:v>");
    const named = "x: [Q1, Q2]\nActual: [1, 2]\nTarget: [3, 4]";
    expect(linesOf((await create(`\`\`\`chart column\n${named}\n\`\`\``)).bytes).join()).toContain(
      "Target: 3, 4",
    );
    expect((await create("```graph TD\nA-->B\n```")).bytes.length).toBeGreaterThan(0);
  });

  it("the table behind a chart follows its cells", async () => {
    const file = OfficePackage.open(
      (await create("```chart bar T\nCat | A\n---|---\nx | 1\ny | 2\n```")).bytes,
    );
    const book = file.names().find((name) => name.endsWith(".xlsx")) ?? "";
    const data = {
      name: "Data",
      data: [
        ["Cat", "A"],
        ["x", 1],
        ["y", 2],
      ],
    };
    file.set(book, (await createBook({ sheets: [data] })).bytes);
    const bytes = await file.write();
    const chart = { x: ["a", "b", "c"], series: { Renamed: [5, 6, 7] } };
    const changed = await edit(bytes, { op: "set", block: blockOf(bytes, "[chart"), chart });
    const inside = OfficePackage.open(OfficePackage.open(changed.bytes).data(book));
    const table = inside.names().find((name) => /tables\/table\d+\.xml$/u.test(name)) ?? "";
    expect(inside.text(table)).toMatch(/ref="A1:B4".*name="Renamed"/su);
  });

  it.each([
    { type: "bar", data: { labels: ["a", "b"], datasets: [{ label: "S", data: [1, 2] }] } },
    { type: "bar", data: { a: 1, b: 2 } },
    { type: "bar", series: { a: 1, b: 2 } },
  ])("a chart given as %j", async (chart) => {
    const { bytes } = await edit((await create("Text")).bytes, { op: "set", block: 1, chart });
    expect(linesOf(bytes).join()).toMatch(/\[chart bar \| a, b \|.*1, 2\]/u);
  });

  it("another unit, in the caption of a chart and in its numbers", async () => {
    const { bytes } = await create("```chart bar Sales (k€)\nQ1: 10\nQ2: 12\n```");
    const chart = { x: ["Q1", "Q2"], series: { Sales: ["20 M€", "22 M€"] } };
    const { bytes: after } = await edit(bytes, { op: "set", block: blockOf(bytes, "[chart"), chart });
    expect(JSON.stringify(linesOf(after))).not.toContain("k€");
  });

  it("new values that the numbers of a chart could not show", async () => {
    const { bytes } = await create("```chart line Trend\nQ1: 10\nQ2: 12\n```");
    const set = async (values: unknown[]): Promise<string> => {
      const chart = { x: ["Q1", "Q2"], series: { Trend: values } };
      const made = await edit(bytes, { op: "set", block: blockOf(bytes, "[chart"), chart });
      const file = OfficePackage.open(made.bytes);
      const charts = file.names().filter((name) => /charts\/chart\d+\.xml$/u.test(name));
      return charts.map((name) => file.text(name)).join("");
    };
    expect(await set([0.5, 0.6])).toContain('formatCode="#,##0.0"');
    expect(await set(["50%", "60%"])).toContain('formatCode="0%"');
  });

  it("a chart with one more series keeps its type", async () => {
    const { bytes } = await create("```chart line Trend\nQ1: 10\nQ2: 12\n```");
    const chart = { x: ["Q1", "Q2"], series: { A: [1, 2], B: [3, 4] } };
    const changed = await edit(bytes, { op: "set", block: blockOf(bytes, "[chart"), chart });
    expect(linesOf(changed.bytes).join()).toContain("[chart line");
  });
});
