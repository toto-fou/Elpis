// SPDX-License-Identifier: MIT
/** packages/office/test/sheets/kept.test.ts — what a change must leave right in the workbooks of other programs: rows found by their values, filters, rules, merges, pages, chart sheets. */
import { describe, expect, it } from "vitest";

import type { Fields } from "../../src/input/fields";
import { OfficePackage } from "../../src/ooxml/package";
import { create, edit, refusal, valueAt } from "./tools";

const SHEET = "xl/worksheets/sheet1.xml";
/** A workbook as another program would have written it. */
async function altered(
  bytes: Uint8Array,
  change: (xml: string) => string,
  part = SHEET,
): Promise<Uint8Array> {
  const file = OfficePackage.open(bytes);
  file.set(part, Buffer.from(change(file.text(part))), file.contentType(part));
  return file.write();
}
const xmlOf = (bytes: Uint8Array, part = SHEET): string => OfficePackage.open(bytes).text(part);
const valuesOf = (bytes: Uint8Array, ...cells: string[]): unknown[] =>
  cells.map((cell) => valueAt(bytes, `S!${cell}`));

const DATA = [
  { M: "Jan", A: 50, B: 1 },
  { M: "Feb", A: 10, B: 2 },
  { M: "Mar", A: 40, B: 3 },
  { M: "Apr", A: 20, B: 4 },
];
const made = async (more: Fields = {}, data: unknown = DATA): Promise<Uint8Array> =>
  (await create({ lang: "en", sheets: [{ name: "S", data, ...more }] })).bytes;
/** The same data without a table around it. */
const plain = async (data: unknown = DATA): Promise<Uint8Array> =>
  altered(await made({}, data), (xml) => xml.replace(/<tableParts.*<\/tableParts>/su, ""));

describe("rows found by what they hold", () => {
  it("are read from formulas another program left to be computed", async () => {
    const bytes = await altered(await made({ formulas: { C: "=[A]-[B]" } }), (xml) =>
      xml.replace(/(<\/f>)<v>[^<]*<\/v>/gu, "$1<v></v>"),
    );
    const { bytes: after, answer } = await edit(bytes, { op: "delete", sheet: "S", where: { C: "<20" } });
    expect(JSON.stringify(answer)).toContain("2 row(s) deleted");
    expect(valuesOf(after, "A2", "A3")).toEqual(["Jan", "Mar"]);
  });

  it("are not those of a text nor of an empty cell when a number is asked", async () => {
    const bytes = await made(
      {},
      {
        header: ["N", "V"],
        rows: [
          ["a", 1500],
          ["b", "n/a"],
          ["c", 20],
          ["d", null],
        ],
      },
    );
    const left = async (V: string): Promise<unknown[]> =>
      valuesOf((await edit(bytes, { op: "delete", sheet: "S", where: { V } })).bytes, "A2", "A3", "A4");
    expect(await left(">1000")).toEqual(["b", "c", "d"]);
    expect(await left("<100")).toEqual(["a", "b", "d"]);
  });
});

it("sorts the rows a filter hides with the others", async () => {
  const bytes = await altered(await made(), (xml) => xml.replace(/<row r="3"/u, '<row r="3" hidden="1"'));
  const { bytes: after } = await edit(bytes, { op: "sort", sheet: "S", by: "A" });
  expect(valuesOf(after, "A2")).toEqual(["Feb"]);
  expect(xmlOf(after).match(/<row [^>]*hidden="1"[^>]*>/gu)).toEqual([expect.stringContaining('r="2"')]);
});

describe("a rule with a relative formula", () => {
  const RULE =
    '<conditionalFormatting sqref="B2:B5"><cfRule type="expression" priority="1"><formula>$B2&gt;$C$9</formula></cfRule></conditionalFormatting>';
  const ruled = async (): Promise<Uint8Array> =>
    altered(await made(), (xml) => xml.replace("<printOptions", `${RULE}<printOptions`));
  const ruleOf = (bytes: Uint8Array): (string | undefined)[] =>
    [...(/<conditionalFormatting sqref="([^"]*)".*?<formula>([^<]*)</su.exec(xmlOf(bytes)) ?? [])].slice(1);

  it("goes on when its first row is deleted, or one is added before it", async () => {
    const bytes = await ruled();
    const deleted = await edit(bytes, { op: "delete", sheet: "S", row: 2 });
    expect(ruleOf(deleted.bytes)).toEqual(["B2:B4", "$B2&gt;$C$8"]);
    expect(deleted.warnings).toEqual([]);
    const inserted = await edit(bytes, { op: "insert", sheet: "S", row: 2 });
    expect(ruleOf(inserted.bytes)).toEqual(["B2:B6", "$B2&gt;$C$10"]);
  });
});

it("inserts rows with their values where there is no table", async () => {
  for (const row of [2, 4]) {
    const { bytes } = await edit(await plain(), { op: "insert", sheet: "S", row, rows: [["Dec", 7, 8]] });
    expect(valuesOf(bytes, `A${row}`, `B${row}`, `A${row + 1}`)).toEqual(["Dec", 7, DATA[row - 2]?.M]);
  }
});

it("refuses a table whose header is switched off, and does not take its first row for one", async () => {
  const bytes = await altered(
    await made(),
    (xml) => xml.replace("<table ", '<table headerRowCount="0" '),
    "xl/tables/table1.xml",
  );
  expect((await refusal(edit(bytes, { op: "sort", sheet: "S", by: "A" }))).code).toBe("bad_table");
  const { bytes: after } = await edit(bytes, { op: "set", sheet: "S", cell: "A1", value: "New" });
  expect(xmlOf(after, "xl/tables/table1.xml")).toContain('name="M"');
});

it("writes nothing past the limits of a sheet", async () => {
  const bytes = await made();
  const { bytes: full } = await edit(bytes, { op: "set", sheet: "S", cell: "A1048570", value: 1 });
  const refused = await Promise.all([
    refusal(edit(bytes, { op: "set", sheet: "S", row: 2_000_000, column: "A", value: 1 })),
    refusal(edit(full, { op: "insert", sheet: "S", row: 3, count: 100 })),
  ]);
  expect(refused.map(({ code }) => code)).toEqual(["too_large", "too_large"]);
});

it("leaves no merge of one cell, nor a sparkline without its cell", async () => {
  const sparkline =
    '<extLst><ext uri="{05C60535-1F16-4fd2-B633-F4F36F0B64E0}" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"><x14:sparklineGroups xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main"><x14:sparklineGroup><x14:sparklines><x14:sparkline><xm:f>S!A2:B2</xm:f><xm:sqref>F3</xm:sqref></x14:sparkline></x14:sparklines></x14:sparklineGroup></x14:sparklineGroups></ext></extLst>';
  const bytes = await altered(await plain(), (xml) =>
    xml
      .replace("</sheetData>", '</sheetData><mergeCells count="1"><mergeCell ref="E2:E3"/></mergeCells>')
      .replace("</worksheet>", `${sparkline}</worksheet>`),
  );
  const xml = xmlOf((await edit(bytes, { op: "delete", sheet: "S", row: 3 })).bytes);
  expect(xml).not.toMatch(/mergeCell|sparkline|extLst/u);
});

it("moves the ends of printed pages with the charts", async () => {
  const charts = Array.from({ length: 5 }, () => ({ type: "bar", x: "M", y: "A" }));
  const { bytes } = await edit(await made({ charts }), { op: "insert", sheet: "S", row: 3, count: 10 });
  expect([...xmlOf(bytes).matchAll(/<brk id="(\d+)"/gu)].map(([, id]) => id)).toEqual(["38", "66"]);
});

it("moves a drawing written for two programs", async () => {
  const bytes = await altered(
    await made({ charts: [{ type: "bar", x: "M", y: "A" }] }),
    (xml) =>
      xml.replace(
        /(<xdr:oneCellAnchor.*<\/xdr:oneCellAnchor>)/su,
        '<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice Requires="x">$1</mc:Choice></mc:AlternateContent>',
      ),
    "xl/drawings/drawing1.xml",
  );
  const { bytes: after } = await edit(bytes, { op: "insert", sheet: "S", row: 1, count: 5 });
  expect(xmlOf(after, "xl/drawings/drawing1.xml")).toContain("<xdr:row>5</xdr:row>");
});

it("follows the cells in the chart of a chart sheet, and keeps its name taken", async () => {
  const file = OfficePackage.open(await made({ charts: [{ type: "bar", x: "M", y: "A" }] }));
  const main = "xl/workbook.xml";
  const part = file.set(
    "xl/chartsheets/sheet1.xml",
    Buffer.from('<chartsheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"/>'),
    "application/vnd.openxmlformats-officedocument.spreadsheetml.chartsheet+xml",
  );
  file.relate(part, "drawing", "xl/drawings/drawing1.xml");
  file.unrelate(SHEET, file.relations(SHEET).find(({ kind }) => kind === "drawing")?.id ?? "");
  const id = file.relate(main, "chartsheet", part);
  file.set(
    main,
    Buffer.from(
      file.text(main).replace("</sheets>", `<sheet name="Graph" sheetId="9" r:id="${id}"/></sheets>`),
    ),
    file.contentType(main),
  );
  const { bytes } = await edit(
    await file.write(),
    { op: "rename_sheet", sheet: "S", name: "Sales" },
    { op: "add_sheet", name: "Graph", data: DATA },
  );
  expect(xmlOf(bytes, "xl/charts/chart1.xml")).toMatch(/<c:f>'?Sales'?!/u);
  expect(xmlOf(bytes, main).match(/name="Graph"/gu)).toHaveLength(1);
});

it("tells when rows added to a table go through the one beside it", async () => {
  const file = OfficePackage.open(await made());
  const [first, second] = ["xl/tables/table1.xml", "xl/tables/table2.xml"];
  const beside = file
    .text(first)
    .replaceAll("A1:C5", "H1:J5")
    .replace(/ id="\d+"/u, ' id="77"')
    .replace(/ name="[^"]*" displayName="[^"]*"/u, ' name="Beside" displayName="Beside"');
  file.set(second, Buffer.from(beside), file.contentType(first));
  const id = file.relate(SHEET, "table", second);
  const parts = file.text(SHEET).replace("</tableParts>", `<tablePart r:id="${id}"/></tableParts>`);
  file.set(SHEET, Buffer.from(parts), file.contentType(SHEET));
  const { warnings } = await edit(await file.write(), { op: "insert", sheet: "S", row: 3 });
  expect(warnings).toEqual([expect.stringContaining("H1:J")]);
});

it("keeps the formats inside a cell when some of its words are replaced", async () => {
  const bytes = await altered(
    await made(),
    (xml) =>
      xml.replace(
        /<si><t>Mar<\/t><\/si>/u,
        "<si><r><t>Hello </t></r><r><rPr><b/></rPr><t>ACME</t></r><r><t> world</t></r></si>",
      ),
    "xl/sharedStrings.xml",
  );
  const { bytes: after } = await edit(bytes, { op: "replace", find: "world", replace: "you" });
  expect(valuesOf(after, "A4")).toEqual(["Hello ACME you"]);
  expect(xmlOf(after, "xl/sharedStrings.xml")).toMatch(
    /<rPr><b\/><\/rPr><t[^>]*>ACME<\/t><\/r><r><t[^>]*> you</u,
  );
});

it("keeps the names of a chart as texts when their column is deleted", async () => {
  const charts = [
    { type: "pie", x: "M", y: "A" },
    { type: "bar", x: "M", y: ["A", "B"] },
  ];
  const { bytes, warnings } = await edit(await made({ charts }), { op: "delete", sheet: "S", column: "M" });
  expect(warnings).toEqual([expect.stringContaining("as fixed texts")]);
  for (const chart of ["chart1", "chart2"]) {
    const xml = xmlOf(bytes, `xl/charts/${chart}.xml`);
    expect(xml).not.toContain("#REF!");
    expect(xml).toMatch(/<c:cat><c:strLit><c:ptCount val="4"\/>.*?Jan.*?<\/c:strLit><\/c:cat>/su);
  }
});

it("sums amounts and quantities, not the price of one piece", async () => {
  const data = [{ Item: "a", "Prix unitaire": 12.5, Unités: 3, "Unit price": 2, Montant: 37.5 }];
  const bytes = await made({ totals: true }, data);
  expect(valuesOf(bytes, "B3", "C3", "D3", "E3")).toEqual([null, 3, null, 37.5]);
  const { bytes: asked } = await create({
    lang: "fr",
    sheets: [{ name: "S", data, totals: { "Prix unitaire": "average" } }],
  });
  expect(valuesOf(asked, "B3")).toEqual([12.5]);
});

describe("doubtful data", () => {
  const book = (sheet: Fields, files?: Record<string, string>) =>
    create(
      { lang: "fr", sheets: [{ name: "S", ...sheet }] },
      Object.fromEntries(Object.entries(files ?? {}).map(([name, text]) => [name, Buffer.from(text)])),
    );

  it("keeps the dates of a column where one is no real day, and names it", async () => {
    const { bytes, warnings } = await book(
      { source: "a.csv" },
      { "a.csv": "J;V\n03/04/2026;1\n31/02/2026;2\n14/04/2026;3" },
    );
    expect(valuesOf(bytes, "A2", "A3", "A4")).toEqual([46115, "31/02/2026", 46126]);
    expect(xmlOf(bytes, "xl/styles.xml")).not.toContain("hh:mm");
    expect(warnings.join()).toContain("'31/02/2026'");
  });

  it("tells which value keeps numbers as texts, and units that differ", async () => {
    const { warnings } = await book({ source: "a.csv" }, { "a.csv": "N;U\n(150,00);1 €\n-3,5;2 €\n1e5;3 $" });
    expect(warnings).toEqual([
      "sheet 'S', column 'N': its numbers stay text, for '1e5' is not one",
      "sheet 'S', column 'U': its amounts stay text, for their units differ: '€', '$'",
    ]);
  });

  it("reads a file of headers alone as an empty table", async () => {
    const { bytes } = await book({ source: "a.csv" }, { "a.csv": "Nom;Ville;Montant\n" });
    expect(valuesOf(bytes, "A1", "C1", "A2")).toEqual(["Nom", "Montant", null]);
  });

  it("tells the control characters it leaves out", async () => {
    const { warnings } = await book({ data: [{ T: "a\u0001b" }] });
    expect(warnings.join()).toContain("control characters");
  });

  it("does not add up rates and means", async () => {
    const { bytes } = await book({
      data: [
        { P: "a", Taux: 0.1, "Panier moyen": 5, V: 1 },
        { P: "b", Taux: 0.2, "Panier moyen": 7, V: 2 },
      ],
      totals: true,
    });
    expect(valuesOf(bytes, "B4", "C4", "D4")).toEqual([null, null, 3]);
  });

  it("gives no mean of the whole under the first groups only", async () => {
    const data = [
      { R: "a", V: 9 },
      { R: "b", V: 5 },
      { R: "c", V: 1 },
    ];
    const pivot = (top?: number): Fields => ({
      from: "S",
      rows: "R",
      values: { V: ["sum", "average"] },
      ...(top ? { top } : {}),
    });
    const totalsOf = async (top?: number): Promise<unknown[]> => {
      const { bytes } = await create({
        lang: "en",
        sheets: [
          { name: "S", data },
          { name: "P", pivot: pivot(top), totals: true },
        ],
      });
      return ["B", "C"].map((column) => valueAt(bytes, `P!${column}${(top ?? 3) + 2}`));
    };
    expect(await totalsOf(2)).toEqual([14, null]);
    expect(await totalsOf()).toEqual([15, 5]);
  });

  it("draws negative values as bars, not as a pie", async () => {
    const { bytes, warnings } = await book({
      data: [
        { M: "a", V: -1 },
        { M: "b", V: 2 },
      ],
      charts: [{ type: "pie", x: "M", y: "V" }],
    });
    expect(xmlOf(bytes, "xl/charts/chart1.xml")).toContain("c:barChart");
    expect(warnings.join()).toContain("negative");
  });

  it("tells that a sheet it changes is protected", async () => {
    const bytes = await altered(await made(), (xml) =>
      xml.replace("</sheetData>", '</sheetData><sheetProtection sheet="1"/>'),
    );
    expect((await edit(bytes, { op: "set", cell: "A2", value: "x" })).warnings.join()).toContain("protected");
    expect((await edit(await made(), { op: "set", cell: "A2", value: "x" })).warnings).toEqual([]);
  });
});

describe("times, and what is true or false", () => {
  const TIMES = Buffer.from("H;D;V\n14:30;0:45;VRAI\n09:05;1:15;FAUX\n14:30;26:10;VRAI");
  const book = (): ReturnType<typeof create> =>
    create(
      {
        lang: "fr",
        sheets: [
          {
            name: "S",
            source: "t.csv",
            formulas: { E: "=[D]*24", F: "=[H]-[D]", G: "=IF([V],1,2)" },
            charts: [{ type: "bar", x: "H", y: "E" }],
          },
          { name: "P", pivot: { from: "S", rows: "H", columns: "V" } },
          { name: "C", data: [{ a: '=COUNTIF(S[V],"VRAI")', b: '=COUNTIF(S[H],"14:30")', c: "=SUM(S[D])" }] },
        ],
      },
      { "t.csv": TIMES },
    );

  it("are values a workbook computes, counts and groups", async () => {
    const { bytes } = await book();
    expect(valuesOf(bytes, "A2", "C2", "C3", "D2", "F2", "F3")).toEqual([14.5 / 24, true, false, 0.75, 1, 2]);
    expect(["a", "b"].map((_, i) => valueAt(bytes, `C!${"AB"[i] ?? ""}2`))).toEqual([2, 2]);
    expect(["A2", "A3", "B1", "B2", "C2", "C3"].map((cell) => valueAt(bytes, `P!${cell}`))).toEqual([
      (9 * 60 + 5) / 1440,
      14.5 / 24,
      "FALSE",
      1,
      0,
      2,
    ]);
    expect(xmlOf(bytes, "xl/styles.xml")).toMatch(/formatCode="hh:mm".*formatCode="\[h\]:mm"/su);
    expect(xmlOf(bytes, "xl/charts/chart1.xml")).toContain("<c:formatCode>hh:mm</c:formatCode>");
  });

  it("find their rows", async () => {
    const { bytes } = await book();
    const { bytes: after } = await edit(
      bytes,
      { op: "set", sheet: "S", where: { V: "FAUX" }, column: "H", value: "10:00" },
      { op: "set", sheet: "S", where: { H: "14:30" }, column: "D", value: "2:00" },
    );
    expect(valuesOf(after, "A3", "B2", "B3", "B4")).toEqual([10 / 24, 2 / 24, 75 / 1440, 2 / 24]);
  });

  it("stay a text among texts", async () => {
    const { bytes } = await edit(await made({}, [{ A: "oui" }, { A: "non" }]), {
      op: "set",
      cell: "A3",
      value: "VRAI",
    });
    expect(valuesOf(bytes, "A3")).toEqual(["VRAI"]);
  });
});

it("tells that a cell it writes is hidden by a merge", async () => {
  const bytes = await altered(await made(), (xml) =>
    xml.replace("</sheetData>", '</sheetData><mergeCells count="1"><mergeCell ref="A2:B2"/></mergeCells>'),
  );
  expect((await edit(bytes, { op: "set", cell: "B2", value: "x" })).warnings.join()).toContain("merged");
});

it("keeps two columns a record names alike", async () => {
  const bytes = await made({}, [{ "a.b": 1, a: { b: 2 } }]);
  expect(valuesOf(bytes, "A1", "B1", "A2", "B2")).toEqual(["a.b", "a.b (2)", 1, 2]);
});
