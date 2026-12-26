// SPDX-License-Identifier: MIT
/** packages/office/test/sheets/meaning.test.ts — what a workbook says is what was meant: limits, dates, ratios, hours, groups, orders and units. */
import { describe, expect, it } from "vitest";

import type { Fields } from "../../src/input/fields";
import { OfficePackage } from "../../src/ooxml/package";
import { readWorkbook } from "../../src/sheets/read";
import { Workbook } from "../../src/sheets/workbook";
import { create, edit, formulaAt, NOW, refusal, valueAt } from "./tools";
import type { Made } from "../context";

const SHEET = "xl/worksheets/sheet1.xml";
const book = (sheet: Fields, ...others: Fields[]): Promise<Made> =>
  create({ lang: "fr", sheets: [{ name: "S", ...sheet }, ...others] });
const xmlOf = (bytes: Uint8Array, part = SHEET): string => OfficePackage.open(bytes).text(part);
const codeAt = (bytes: Uint8Array, row: number, column: number, sheet = "S"): string => {
  const opened = Workbook.open(bytes);
  return opened.cells(opened.sheet(sheet)).codeOf(row, column);
};
const columnOf = (bytes: Uint8Array, letter: string, rows: number, sheet = "S"): unknown[] =>
  Array.from({ length: rows }, (_, i) => valueAt(bytes, `${sheet}!${letter}${i + 2}`));
/** The same file with some of its parts written otherwise. */
async function altered(
  bytes: Uint8Array,
  changes: Record<string, (xml: string) => string>,
): Promise<Uint8Array> {
  const file = OfficePackage.open(bytes);
  for (const [part, change] of Object.entries(changes))
    file.set(part, Buffer.from(change(file.text(part))), file.contentType(part));
  return file.write();
}

describe("a limit among percentages", () => {
  const data = [
    { P: "a", T: "8 %" },
    { P: "b", T: "12 %" },
    { P: "c", T: "20 %" },
  ];
  it.each([
    ["<10", ["b", "c"]],
    ["<10 %", ["b", "c"]],
    ["<0.1", ["b", "c"]],
    [">15", ["a", "b"]],
    ["12", ["a", "c"]],
  ])("is read as they are shown: %s", async (T, left) => {
    const { bytes } = await book({ data });
    const { bytes: after } = await edit(bytes, { op: "delete", where: { T } });
    expect(columnOf(after, "A", left.length)).toEqual(left);
  });

  it.each([
    ["<2", "<200 %", "<2 %"],
    [">1.05", ">105 %", ">1.05 %"],
  ])("takes no row while it says two things: %s", async (T, whole, part) => {
    const { bytes } = await book({ data: [{ P: "a", T: "1,5 %" }, ...data] });
    const { message, fix } = await refusal(edit(bytes, { op: "delete", where: { P: "b", T } }));
    expect(message).toContain(`'T': ${T.slice(1)} is ${whole.slice(1)} or ${part.slice(1)}`);
    expect(fix).toBe(`write the %: {"P":"b","T":"${whole}"} or {"P":"b","T":"${part}"}`);
  });

  it.each([
    ["1.05", ["a", "c"]],
    ["1.5", ["b", "c"]],
    ["<>1.5", ["a"]],
  ])("is, as an exact value, the one that a cell holds: %s", async (T, left) => {
    const shares = [
      { P: "a", T: "1,5 %" },
      { P: "b", T: "105 %" },
      { P: "c", T: "20 %" },
    ];
    const { bytes } = await book({ data: shares });
    const { bytes: after } = await edit(bytes, { op: "delete", where: { T } });
    expect(columnOf(after, "A", 3).filter((one) => one !== null)).toEqual(left);
  });

  it.each([
    [{ ">1.05": "good", "<0.95": "bad" }, ["1.05", "0.95"]],
    [{ "<2": "bad", ">=20": "good" }, ["0.02", "0.2"]],
    [{ ">1": "warning", ">2": "bad" }, ["1", "2"]],
    [{ ">1.05": "good", "<95%": "bad" }, ["1.05", "0.95"]],
    [{ ">1.05": "good" }, ["1.05"]],
    [{ "<2": "bad" }, ["0.02"]],
  ])("is written as those given with it, else as the cells are: %j", async (asked, limits) => {
    const shares = [{ T: 0 }, { T: 0.9 }, { T: 1.15 }];
    const { bytes } = await book({ data: shares, formats: { T: "%" }, highlight: { T: asked } });
    const rules = xmlOf(bytes).matchAll(/<cfRule type="cellIs"[^>]*><formula>([^<]*)</gu);
    expect(Array.from(rules, ([, limit]) => limit)).toEqual(limits);
  });

  it("is 2 % for 2 where nothing tells", async () => {
    const { bytes } = await book({
      data: [{ Sales: "100 €", Margin: "1 €" }],
      formulas: { "Margin rate": "=[Margin]/[Sales]" },
      highlight: { "Margin rate": { "<2": "bad" } },
    });
    expect(xmlOf(bytes)).toContain("<formula>0.02</formula>");
  });

  it("is told apart from 160 %", async () => {
    const formats = { T: "percent" };
    const { warnings } = await book({ data: [{ T: 1.1 }, { T: 1.6 }], formats });
    expect(warnings).toEqual([expect.stringContaining("1.6 shows 160 %; for 1.6 %, give '1.6 %'")]);
  });
});

describe("dates of another program", () => {
  const isDay = (text: string): string => text.replaceAll("dd/mm/yyyy", "dd/mm/yyyy;@");
  /** A workbook in no language, whose dates start with the day. */
  const elsewhere = async (): Promise<Uint8Array> => {
    const data = [
      { Client: "Acme", Due: "2026-03-05" },
      { Client: "Orion", Due: "2026-08-03" },
    ];
    const { bytes } = await book({ data });
    return altered(bytes, {
      "xl/styles.xml": isDay,
      "docProps/core.xml": (xml) => xml.replace(/<dc:language>.*<\/dc:language>/u, ""),
    });
  };
  it("are written and found in the order they show", async () => {
    const bytes = await elsewhere();
    const added = await edit(bytes, { op: "append", rows: [{ Client: "Lyra", Due: "08/03/2026" }] });
    expect(valueAt(added.bytes, "B4")).toBe(46_089);
    const { bytes: after } = await edit(bytes, { op: "delete", where: { Due: "03/08/2026" } });
    expect(columnOf(after, "A", 2)).toEqual(["Acme", null]);
  });
});

it("reads the days of an American workbook with the month first, whatever some are written as", async () => {
  const { bytes } = await create({
    lang: "en",
    sheets: [
      {
        name: "S",
        data: [{ Client: "Acme", Ordered: "01/15/2026", Due: "02/15/2026" }],
        formats: { Ordered: "d-mmm-yyyy" },
      },
    ],
  });
  const { bytes: after } = await edit(
    bytes,
    { op: "append", rows: [{ Client: "Lyra", Ordered: "03/04/2026", Due: "03/04/2026" }] },
    { op: "add_column", name: "Paid", values: ["03/04/2026", "04/05/2026"] },
  );
  expect(["B3", "C3", "D2", "D3"].map((at) => valueAt(after, at))).toEqual([46_085, 46_085, 46_085, 46_117]);
});

describe("formulas nothing computed yet", () => {
  const data = [
    { P: "Rent", A: 1200, B: 1200 },
    { P: "Power", A: 300, B: 410 },
  ];
  it("have their values when the file is read", async () => {
    const { bytes } = await book({ data, formulas: { Gap: "=[B]-[A]" }, totals: true });
    const left = await altered(bytes, {
      [SHEET]: (xml) => xml.replace(/(<\/f>)<v>[^<]*<\/v>/gu, "$1<v></v>"),
    });
    const read = (request: Fields): string => JSON.stringify(readWorkbook(left, request, NOW));
    expect(read({})).toContain('["Power",300,410,110]');
    expect(read({ sheet: "S" })).toContain('"Gap":110');
    expect(read({ find: "110" })).toContain('"S!D3":110');
  });

  it("are computed again when their program says that they are old", async () => {
    const { bytes } = await book({ data, formulas: { Gap: "=[B]-[A]" } });
    const old = await altered(bytes, {
      [SHEET]: (xml) => xml.replace("<v>110</v>", "<v>0</v>"),
      "xl/workbook.xml": (xml) => xml.replace("<calcPr ", '<calcPr calcId="191029" '),
    });
    expect(JSON.stringify(readWorkbook(old, { sheet: "S" }, NOW))).toContain('["Power",300,410,110]');
    expect(
      xmlOf((await edit(old, { op: "set", cell: "F1", value: 1 })).bytes, "xl/workbook.xml"),
    ).not.toContain("calcId");
  });
});

describe("rows that go", () => {
  const data = [
    { P: "a", V: 1 },
    { P: "b", V: 2 },
    { P: "a", V: 3 },
  ];
  it("do not take what stands beside them without a word", async () => {
    const { bytes } = await edit((await book({ data })).bytes, { op: "set", cell: "E2", value: "Note" });
    const refused = await refusal(edit(bytes, { op: "delete", where: { P: "a" } }));
    expect(refused).toMatchObject({
      message: expect.stringContaining("E2") as string,
      fix: expect.stringContaining("row = [2, 4]") as string,
    });
    const { warnings } = await edit(bytes, { op: "delete", row: [2, 4] });
    expect(warnings).toEqual([expect.stringContaining("E2, beside the data, went with these rows")]);
  });

  it("leave what merged cells show to those that stay, and are found by it", async () => {
    const { bytes } = await book({
      data: [
        ["Team", "Task"],
        ["North", "x"],
        [null, "y"],
        ["South", "z"],
      ],
      table: false,
    });
    const merged = await altered(bytes, {
      [SHEET]: (xml) =>
        xml.replace(
          "</sheetData>",
          '</sheetData><mergeCells count="1"><mergeCell ref="A2:A3"/></mergeCells>',
        ),
    });
    const { bytes: after } = await edit(merged, { op: "delete", row: 2 });
    expect([valueAt(after, "A2"), valueAt(after, "B2")]).toEqual(["North", "y"]);
    const { bytes: found } = await edit(merged, { op: "delete", where: { Team: "North" } });
    expect(valueAt(found, "B2")).toBe("z");
  });
});

describe("a column divided by another", () => {
  const goods = [
    { P: "a", Value: "12 000 €", Years: 3, Rate: 1.1, Fee: "500 €" },
    { P: "b", Value: "50 000 €", Years: 10, Rate: 1.2, Fee: "200 €" },
  ];
  const totalOf = async (formula: string, totals: unknown = true): Promise<unknown> =>
    valueAt((await book({ data: goods, formulas: { X: formula }, totals })).bytes, "F4");
  it("adds up when it is an amount: by a length in years, by a rate", async () => {
    expect(await totalOf("=[Value]/[Years]")).toBe(9000);
    expect(await totalOf("=[Value]/[Years]+[Fee]")).toBe(9700);
    expect(await totalOf("=[Value]/[Rate]")).toBeCloseTo(12_000 / 1.1 + 50_000 / 1.2);
  });

  it("is divided again on the totals when it is one sum over another, and has no total else", async () => {
    expect(await totalOf("=([Value]-[Fee])/[Value]")).toBeCloseTo(61_300 / 62_000);
    expect(await totalOf("=1-[Fee]/[Value]")).toBeCloseTo(1 - 700 / 62_000);
    const { bytes, fixes } = await book({
      data: goods,
      formulas: { X: "=[Years]*[Fee]/[Value]*100" },
      totals: true,
    });
    expect(valueAt(bytes, "F4")).toBeNull();
    expect(fixes).toEqual([expect.stringContaining("'X': a quotient, it has no total")]);
  });

  it("compares two years, two prices or a cell with a mean: it does not add up", async () => {
    const data = [
      {
        P: "a",
        "This year": 12_000,
        "Last year": 10_000,
        "Unit price": "15 €",
        "Unit cost": "10 €",
        Mean: 9000,
      },
      {
        P: "b",
        "This year": 9000,
        "Last year": 10_000,
        "Unit price": "50 €",
        "Unit cost": "20 €",
        Mean: 9000,
      },
    ];
    const formulas = {
      Index: "=[This year]/[Last year]*100",
      Markup: "=[Unit price]/[Unit cost]",
      Place: "=[This year]/[Mean]",
      Pieces: "=[This year]/[Unit price]",
    };
    const { bytes } = await book({ data, formulas, totals: true });
    expect(["G4", "H4", "I4", "J4"].map((at) => valueAt(bytes, at))).toEqual([105, null, null, 980]);
  });

  it("is a speed or a progress by a duration in hours or another duration, an amount by one in months", async () => {
    const data = [
      {
        P: "a",
        Km: 160,
        Cost: 1200,
        "Durée (h)": 2,
        "Durée du contrat (mois)": 12,
        "Durée écoulée": 3,
        "Durée totale": 6,
      },
      {
        P: "b",
        Km: 240,
        Cost: 4800,
        "Durée (h)": 3,
        "Durée du contrat (mois)": 24,
        "Durée écoulée": 6,
        "Durée totale": 6,
      },
    ];
    const formulas = {
      Speed: "=[Km]/[Durée (h)]",
      Progress: "=[Durée écoulée]/[Durée totale]",
      Monthly: "=[Cost]/[Durée du contrat (mois)]",
      Markup: "=IF([Km]>0,[Durée écoulée]/[Durée du contrat (mois)],0)",
    };
    const { bytes } = await book({ data, formulas, totals: true });
    expect(["H4", "I4", "J4", "K4"].map((at) => valueAt(bytes, at))).toEqual([80, 0.75, 300, 0.25]);
  });

  it("adds up when it comes later", async () => {
    const { bytes } = await book({ data: goods, totals: true });
    const { bytes: after } = await edit(bytes, { op: "add_column", name: "X", formula: "=[Value]/[Years]" });
    expect(valueAt(after, "F4")).toBe(9000);
  });

  it.each([
    ["count", [3, 3, null]],
    ["max", ["300", "150", 0.5]],
    ["min", ["50", "10", 0.1]],
    [{ Sales: "sum" }, ["450", null, null]],
    [{ Sales: "none" }, [null, null, null]],
  ])("follows what the others have: %j", async (totals, due) => {
    const data = [
      { P: "a", Sales: "100 €", Margin: "10 €" },
      { P: "b", Sales: "300 €", Margin: "150 €" },
      { P: "c", Sales: "50 €", Margin: "20 €" },
    ];
    const { bytes } = await book({ data, formulas: { "Margin rate": "=[Margin]/[Sales]" }, totals });
    expect(["B5", "C5", "D5"].map((at) => valueAt(bytes, at))).toEqual(due.map((one) => one && Number(one)));
    if (totals === "count") expect(codeAt(bytes, 5, 2)).toBe("0");
  });
});

describe("the totals", () => {
  const data = [
    { P: "a", Amount: 10 },
    { P: "b", Amount: 20 },
  ];
  it.each(["yes", "oui", "all", "auto", "Amount", ["Amount"], { Amount: "yes" }])(
    "are %j",
    async (totals) => {
      expect(valueAt((await book({ data, totals })).bytes, "B4")).toBe(30);
    },
  );
  it.each(["none", "false", "non", 0])("are not %j", async (totals) => {
    const { bytes } = await book({ data, totals });
    expect([valueAt(bytes, "A4"), valueAt(bytes, "B4")]).toEqual([null, null]);
  });
});

describe("ratios", () => {
  const data = [
    { Shop: "a", Sales: "120 000 €", Clients: 40, Hours: 28 },
    { Shop: "b", Sales: "300 000 €", Clients: 50, Hours: 35 },
    { Shop: "c", Sales: "60 000 €", Clients: 60, Hours: 21 },
  ];
  it("are computed on the totals, or have none", async () => {
    const formulas = {
      "Sales by client": "=[Sales]/[Clients]",
      Load: "=[Hours]/35",
      Growth: "=([Sales]-100000)/100000",
      Double: "=[Clients]*2",
    };
    const formats = { Load: "percent", Growth: "percent" };
    const { bytes } = await book({ data, formulas, formats, totals: true });
    expect(["E5", "F5", "G5", "H5"].map((at) => valueAt(bytes, at))).toEqual([3200, null, null, 300]);
  });

  it("have none either when their column comes later", async () => {
    const { bytes } = await book({ data, totals: true });
    const { bytes: after, fixes } = await edit(bytes, {
      op: "add_column",
      name: "By client",
      formula: "=[Sales]/[Clients]",
    });
    expect([valueAt(after, "E2"), valueAt(after, "E5")]).toEqual([3000, null]);
    expect(fixes).toEqual([expect.stringContaining("'By client' has no total: quotients do not add up")]);
  });
});

describe("a summary", () => {
  const notes = [
    { Who: "Ann", Score: 10 },
    { Who: "Ann", Score: 10 },
    { Who: "Ann", Score: 40 },
    { Who: "Bob", Score: 50 },
    { Who: "Cat", Score: 45 },
  ];
  const months = [500, 100, 200, 900, 800, 700].map((V, i) => ({ D: `2026-0${i + 1}-15`, V }));
  const pivoted = async (data: Fields[], pivot: Fields): Promise<Made> =>
    book({ data }, { name: "P", pivot: { from: "S", ...pivot } });

  it("ranks its groups by what it shows", async () => {
    const { bytes } = await pivoted(notes, { rows: "Who", values: { Score: "average" }, top: 2 });
    expect(columnOf(bytes, "A", 2, "P")).toEqual(["Bob", "Cat"]);
    const least = await pivoted(notes, { rows: "Who", values: { Score: "average" }, sort: "asc" });
    expect(columnOf(least.bytes, "A", 3, "P")).toEqual(["Ann", "Cat", "Bob"]);
  });

  it("keeps the months that weigh most, in their order", async () => {
    const { bytes } = await pivoted(months, { rows: "D", period: "month", values: "V", top: 3 });
    expect(columnOf(bytes, "B", 3, "P")).toEqual([900, 800, 700]);
  });

  it("groups by half-year, and by month what goes past one", async () => {
    const halves = await pivoted(months, { rows: "D", period: "semestre", values: "V" });
    expect(columnOf(halves.bytes, "B", 1, "P")).toEqual([3200]);
    const few = await pivoted([months[0] ?? {}, months[5] ?? {}], { rows: "D", values: "V" });
    expect(valueAt(few.bytes, "P!A1")).toBe("Mois");
  });

  it("counts with nothing where a month has none, and averages the groups that have a name", async () => {
    const data = [
      { D: "2026-01-05", N: 1, V: 10 },
      { D: "2026-01-20", N: 0, V: 14 },
      { D: "2026-03-02", N: 1, V: 7 },
    ];
    const { bytes } = await book(
      { data },
      {
        name: "P",
        pivot: { from: "S", rows: "D", period: "month", values: { V: ["min", "max"] } },
        formulas: { Gap: "=[V (max)]-[V (min)]" },
      },
    );
    expect(columnOf(bytes, "D", 3, "P")).toEqual([4, "", 0]);
    const { bytes: means } = await book(
      { data, formulas: { Kind: '=IF([N]>0,"a","")' } },
      { name: "P", pivot: { from: "S", rows: "Kind", values: { V: "average" } } },
    );
    expect(columnOf(means, "B", 2, "P")).toEqual([8.5, 8.5]);
  });

  it("groups by names that hold a sign of search", async () => {
    const data = [
      { Walk: "~10 km", V: 1 },
      { Walk: "~10 km", V: 2 },
      { Walk: "2*3", V: 4 },
    ];
    const { bytes } = await pivoted(data, { rows: "Walk", values: "V", sort: "label" });
    expect(columnOf(bytes, "B", 2, "P").toSorted()).toEqual([3, 4]);
  });

  it("shows nothing for the least of nothing, and counts what is filled", async () => {
    const data = [
      { R: "a", D: "2026-01-05", V: 25, Paid: "yes" },
      { R: "b", D: "2026-03-05", V: 40, Paid: null },
      { R: null, D: "2026-03-06", V: 1000, Paid: "yes" },
    ];
    const least = await pivoted(data, { rows: "D", period: "month", values: { V: "min" } });
    expect(columnOf(least.bytes, "B", 3, "P")).toEqual([25, "", 40]);
    const paid = await pivoted(data, { rows: "R", values: { Paid: "count" }, sort: "label" });
    expect(columnOf(paid.bytes, "B", 2, "P")).toEqual([1, 0]);
    const mean = await pivoted(data, { rows: "R", values: { V: "average" } });
    expect(valueAt(mean.bytes, "P!B4")).toBe(32.5);
  });

  it("leaves empty what reads a mean of nothing, not the errors beside it", async () => {
    const data = [months[0] ?? {}, months[2] ?? {}];
    const pivot = { from: "S", rows: "D", period: "month", values: { V: "average" } };
    const formulas = { Half: "=[@[v (moyenne)]]/2", Quarter: "=[Half]/2", Bad: "=[V (moyenne)]/0" };
    const { bytes } = await book({ data }, { name: "P", pivot, formulas });
    expect(columnOf(bytes, "C", 3, "P")).toEqual([250, "", 100]);
    expect(columnOf(bytes, "D", 3, "P")).toEqual([125, "", 50]);
    expect(columnOf(bytes, "E", 3, "P")).toEqual(["#DIV/0!", "", "#DIV/0!"]);
  });

  it("reads another one that is written after it", async () => {
    const data = [
      { D: "2026-01-05", Region: "North", V: 30 },
      { D: "2026-03-02", Region: "South", V: 10 },
    ];
    const byMonth = { from: "S", rows: "D", period: "month", values: { V: "sum" } };
    const { bytes } = await book(
      { data },
      {
        name: "Regions",
        pivot: { from: "S", rows: "Region", values: { V: ["sum", "average"] } },
        formulas: { Part: "=[V (moyenne)]/SUM(Période[V])" },
      },
      { name: "Période", pivot: byMonth, formulas: { Part: "=[V]/SUM(Regions[V])" } },
    );
    expect(columnOf(bytes, "D", 2, "Regions")).toEqual([0.75, 0.25]);
    expect(columnOf(bytes, "C", 3, "Période")).toEqual([0.75, 0, 0.25]);
  });

  it("leaves as they are the formulas that read no such cell, with their total, or say what it is", async () => {
    const data = [
      { D: "2026-01-15", Sales: 100, Cost: 60, Score: 3 },
      { D: "2026-03-15", Sales: 300, Cost: 200, Score: 5 },
    ];
    const values = { Sales: "sum", Cost: "sum", Score: "average" };
    const formulas = {
      Margin: "=([Sales]-[Cost])/[Sales]",
      Twice: "=IFERROR([Score (moyenne)]*2,0)",
      Said: '=IF([Score (moyenne)]="","-",[Score (moyenne)])',
      Mean: "=AVERAGE([Score (moyenne)])",
    };
    const pivot = { from: "S", rows: "D", period: "month", values };
    const { bytes } = await book({ data }, { name: "P", pivot, formulas });
    expect(columnOf(bytes, "E", 4, "P")).toEqual([0.4, "#DIV/0!", 1 / 3, 0.35]);
    expect(columnOf(bytes, "F", 3, "P")).toEqual([6, 0, 10]);
    expect(columnOf(bytes, "G", 3, "P")).toEqual([3, "-", 5]);
    expect(columnOf(bytes, "H", 3, "P")).toEqual([4, 4, 4]);
  });

  it("refuses what it does not compute, and is not left out in silence", async () => {
    expect(await refusal(pivoted(notes, { rows: "Who", values: { Score: "median" } }))).toMatchObject({
      code: "bad_pivot",
    });
    expect(await refusal(book({ data: notes, totals: { Score: "median" } }))).toMatchObject({
      code: "bad_total",
    });
    const { warnings } = await book({ data: notes, pivot: { rows: "Who" } });
    expect(warnings).toEqual([expect.stringContaining("the pivot is left out beside data")]);
  });
});

it("applies one function to every column of the totals", async () => {
  const { bytes } = await book({
    data: [
      { P: "a", V: 1 },
      { P: "b", V: 3 },
    ],
    totals: "average",
  });
  expect(valueAt(bytes, "B4")).toBe(2);
});

describe("hours", () => {
  it("add up past a day, by their name", async () => {
    const data = [
      { J: "Lun", Heures: "7h30", Départ: "8h15" },
      { J: "Mar", Heures: "19:30", Départ: "9:00" },
    ];
    const pivot = { from: "S", rows: "J", values: { Heures: "sum" } };
    const { bytes } = await book({ data, totals: true }, { name: "P", pivot });
    expect(["A2", "B2", "B4", "C4"].map((at) => valueAt(bytes, at))).toEqual([
      "Lun",
      7.5 / 24,
      27 / 24,
      null,
    ]);
    expect([codeAt(bytes, 2, 2), codeAt(bytes, 4, 2), codeAt(bytes, 2, 2, "P")]).toEqual([
      "hh:mm",
      "[h]:mm",
      "[h]:mm",
    ]);
  });

  it("show whole what lasts more than a day", async () => {
    const { bytes } = await book({ data: [{ T: "26:15" }] });
    expect(codeAt(bytes, 2, 1)).toBe("[h]:mm");
  });

  it("are those of a day where they come with it", async () => {
    const data = [{ Who: "Ann", In: "2026-01-05 08:30" }];
    const { bytes } = await book({ data, formats: { In: "hh:mm" } });
    expect(codeAt(bytes, 2, 2)).toBe("hh:mm");
    expect(JSON.stringify(readWorkbook(bytes, { sheet: "S" }, NOW))).toContain("2026-01-05T08:30");
    const { bytes: after } = await edit(bytes, {
      op: "set",
      cell: "D2",
      value: "2026-01-06 09:15",
      format: '"at "hh:mm',
    });
    expect(codeAt(after, 2, 4)).toBe('"at "hh:mm');
  });

  it("add up when their column comes later, and in the formula asked for their total", async () => {
    const values = ["7:30", "8:15", "9:00"];
    const { bytes } = await book({ data: [{ N: 1 }, { N: 2 }, { N: 3 }], totals: true });
    const { bytes: after } = await edit(bytes, { op: "add_column", name: "Hours", values });
    expect([valueAt(after, "B5"), codeAt(after, 5, 2), codeAt(after, 4, 2)]).toEqual([
      24.75 / 24,
      "[h]:mm",
      "hh:mm",
    ]);
    const data = values.map((Hours) => ({ Hours }));
    const { bytes: asked } = await book({ data, totals: { Hours: "=SUM(S[Hours])" } });
    expect(codeAt(asked, 5, 1)).toBe("[h]:mm");
  });
});

describe("the format of what a formula gives", () => {
  const data = [
    {
      Start: "14:30",
      Born: "1990-05-01",
      Amount: "1 000 €",
      "Unit price": "5 €",
      Rate: "4 %",
      Years: 10,
      Gain: "250 €",
    },
  ];
  it.each([
    ["Hour", "=HOUR([Start])", "#,##0"],
    ["Age", "=INT(YEARFRAC([Born],TODAY()))", "#,##0"],
    ["Payment", "=PMT([Rate]/12,[Years]*12,-[Amount])", '#,##0" €"'],
    ["Quantity", "=[Amount]/[Unit price]", "#,##0.00"],
    ["Payback (years)", "=[Amount]/[Gain]", "#,##0.00"],
    ["Share", "=[Gain]/[Amount]", '0.0" "%'],
    ["Fee", "=ROUND([Amount]*0.055,2)", '#,##0.00" €"'],
  ])("%s: %s", async (name, formula, code) => {
    const { bytes } = await book({ data, formulas: { [name]: formula } });
    expect(codeAt(bytes, 2, 8).replace("[$-40C]", "").replaceAll("\u00a0", " ")).toBe(code);
  });
});

describe("charts", () => {
  const data = [
    { Year: 2025, Sales: "100 €", Margin: "40 €", "Margin %": "40 %" },
    { Year: 2026, Sales: "120 €", Margin: "54 €", "Margin %": "45 %" },
  ];
  const series = async (chart: Fields): Promise<{ names: string[]; made: Made; xml: string }> => {
    const made = await book({ data, charts: [chart] });
    const xml = xmlOf(made.bytes, "xl/charts/chart1.xml");
    return {
      made,
      xml,
      names: [...xml.matchAll(/<c:tx><c:strRef><c:f>[^<]*\$([A-Z])\$1</gu)].map(([, at = ""]) => at),
    };
  };
  it("draw the column that is named, and by default those of one unit against the years", async () => {
    expect((await series({ type: "line", x: "Year", y: "Margin %" })).names).toEqual(["D"]);
    const { names, xml } = await series({ type: "line" });
    expect(names).toEqual(["B", "C"]);
    expect(xml).toContain("S!$A$2:$A$3");
  });

  it("tell a mix of shares and amounts, and a type that is not drawn", async () => {
    const mixed = await series({ type: "bar", x: "Year", y: ["Sales", "Margin %"] });
    expect(mixed.made.warnings).toEqual([expect.stringContaining("two charts read better")]);
    const unknown = await series({ type: "waterfall", x: "Year", y: "Sales" });
    expect(unknown.made.warnings).toEqual([expect.stringContaining("'waterfall' is not known")]);
  });

  it("draw a column of plain numbers, and say those left to another chart", async () => {
    const plain = await book({
      data: [
        { Month: "Jan", Visits: 10 },
        { Month: "Feb", Visits: 20 },
      ],
      formats: { Visits: "0" },
      charts: [{ type: "bar" }],
    });
    expect(xmlOf(plain.bytes, "xl/charts/chart1.xml")).toContain("S!$B$2:$B$3");
    expect((await series({ type: "line" })).made.fixes).toEqual([
      expect.stringContaining("Margin % left out, in another unit"),
    ]);
  });

  it.each([
    ["barres empilées", "col", "stacked"],
    ["stackedBar", "col", "stacked"],
    ["horizontalBar", "bar", "clustered"],
    ["horizontalStackedBar", "bar", "stacked"],
    ["barre horizontale", "bar", "clustered"],
    ["histogrammes horizontaux", "bar", "clustered"],
    ["barres horizontales", "bar", "clustered"],
    ["stacked horizontal bar", "bar", "stacked"],
  ])("are laid as their type says: %s", async (type, side, grouping) => {
    const { xml } = await series({ type, x: "Year", y: ["Sales", "Margin"] });
    expect(xml).toContain(`<c:barDir val="${side}"/><c:grouping val="${grouping}"/>`);
  });

  it("draw what is written as an amount, even under the name of a reference", async () => {
    const data = [{ Year: 2025, "Reference plan": "12 k€", "Best plan": "14 k€", Reference: 1001 }];
    const { bytes } = await book({ data, charts: [{ type: "bar" }] });
    const xml = xmlOf(bytes, "xl/charts/chart1.xml");
    expect(["B", "C", "D"].map((at) => xml.includes(`S!$${at}$2`))).toEqual([true, true, false]);
  });

  it("draw no number that names in the file of another program, which gives it no format", async () => {
    const data = [{ Year: 2025, "Client no": 1001, Zip: 1200, Sales: 10 }];
    const formats = { Year: "General", "Client no": "General", Zip: "00000", Sales: "General" };
    const { bytes } = await create({ lang: "en", sheets: [{ name: "S", data, formats }] });
    const { bytes: drawn } = await edit(bytes, { op: "add_chart", type: "bar" });
    const xml = xmlOf(drawn, "xl/charts/chart1.xml");
    expect(["B", "C", "D"].map((at) => xml.includes(`S!$${at}$2`))).toEqual([false, false, true]);
  });

  it("draw what each year had, named by its year", async () => {
    const data = [{ Product: "A", "Année 2025": 1200, "Année N": 1500, Exercice: 2025 }];
    const formats = { "Année 2025": "General", "Année N": "General", Exercice: "General" };
    const { bytes } = await book({ data, formats });
    const { bytes: drawn } = await edit(bytes, { op: "add_chart", type: "bar" });
    const xml = xmlOf(drawn, "xl/charts/chart1.xml");
    expect(["B", "C", "D"].map((at) => xml.includes(`S!$${at}$2`))).toEqual([true, true, false]);
  });

  it("are stacked or horizontal when their type says so", async () => {
    expect((await series({ type: "stacked_bar", x: "Year", y: ["Sales", "Margin"] })).xml).toContain(
      '<c:grouping val="stacked"/>',
    );
    expect((await series({ type: "horizontal_bar", x: "Year", y: "Sales" })).xml).toContain(
      '<c:barDir val="bar"/>',
    );
  });
});

describe("what Excel would not open", () => {
  it("is no name of a sheet", async () => {
    const long = "Analyse détaillée des ventes par région";
    const names = Array.from({ length: 11 }, () => ({ name: long, data: [{ a: 1 }] }));
    const others = [
      { name: "Bilan des ventes et suivi de l'activité", data: [{ a: 1 }] },
      { name: "History", data: [{ a: 1 }] },
    ];
    const { bytes } = await create({ lang: "fr", sheets: [...names, ...others] });
    const given = Workbook.open(bytes).sheets.map(({ name }) => name);
    expect(Math.max(...given.map((name) => name.length))).toBe(31);
    expect(new Set(given).size).toBe(13);
    expect(given.slice(-2)).toEqual(["Bilan des ventes et suivi de l", "History (2)"]);
  });

  it("is no header of more than 255 characters, nor a wider column", async () => {
    const { bytes } = await book({
      data: [
        ["x".repeat(400), "b"],
        [1, 2],
      ],
    });
    expect(String(valueAt(bytes, "A1"))).toHaveLength(255);
    const wide = await edit(bytes, { op: "format", column: "B", width: 500 });
    expect(xmlOf(wide.bytes)).toContain('width="255"');
    expect(wide.fixes).toEqual([expect.stringContaining("255 characters wide at most")]);
  });

  it.each(['=COUNTIFS(A2:A3,"a",B2:B3)', "=SUM()", "=SUMIFS(B2:B3,A2:A3)"])("is not %s", async (value) => {
    const { bytes } = await book({ data: [{ a: "a", b: 1 }] });
    expect(await refusal(edit(bytes, { op: "set", cell: "D1", value }))).toMatchObject({
      code: "bad_formula",
    });
  });

  it("is not two sheets selected at once", async () => {
    const sheets = ["A", "B", "C"].map((name) => ({ name, data: [{ a: 1 }] }));
    const { bytes } = await create({ sheets });
    const shown = await altered(bytes, {
      "xl/workbook.xml": (xml) =>
        xml.replace(/<workbookView[^>]*>/u, '<workbookView firstSheet="2" activeTab="2"/>'),
    });
    const viewOf = async (sheet: string): Promise<string | undefined> =>
      /<workbookView([^>]*)\/>/u
        .exec(xmlOf((await edit(shown, { op: "delete_sheet", sheet })).bytes, "xl/workbook.xml"))?.[1]
        ?.trim();
    expect(await Promise.all(["A", "C"].map(viewOf))).toEqual(['activeTab="1"', 'activeTab="0"']);
  });
});

describe("texts as people type them", () => {
  it("are numbers, days and times where they can only be that", async () => {
    const data = [
      { Chapter: "1.1", Day: "15/03/26", Price: "1.2345 €", Rate: "3.45 %", F: "= SUM(1,2)" },
      { Chapter: "1.10", Day: "16/03/26", Price: "2 €", Rate: "4 %", F: "x" },
    ];
    const { bytes, warnings } = await book({ data });
    expect(["A2", "A3", "B2", "C2", "D2", "E2"].map((at) => valueAt(bytes, at))).toEqual([
      "1.1",
      "1.10",
      46_096,
      1.2345,
      0.0345,
      3,
    ]);
    expect([codeAt(bytes, 2, 3), codeAt(bytes, 2, 4)].map((code) => /0\.0+/u.exec(code)?.[0])).toEqual([
      "0.0000",
      "0.00",
    ]);
    expect(warnings).toEqual([expect.stringContaining("'1.1', '1.10' would be one number")]);
  });

  it("are amounts, 12.5 and 12.50 being one, but under the header of a section", async () => {
    const data = [
      { Item: "Taxi", Amount: "12.5" },
      { Item: "Lunch", Amount: "12.50" },
    ];
    const { bytes, warnings } = await create({ lang: "en", sheets: [{ name: "S", data, totals: true }] });
    expect([valueAt(bytes, "B4"), warnings]).toEqual([25, []]);
    const values = ["1.5", "1.50"];
    const later = await edit(bytes, { op: "add_column", name: "Version", values });
    expect(valueAt(later.bytes, "C3")).toBe("1.50");
    expect(later.warnings).toEqual([expect.stringContaining("'1.5', '1.50' would be one number")]);
    const tasks = await book({ data: ["1.1", "1.9", "1.10"].map((Task) => ({ Task })) });
    expect(columnOf(tasks.bytes, "A", 3)).toEqual(["1.1", "1.9", "1.10"]);
    expect(tasks.warnings).toEqual([expect.stringContaining("'1.1', '1.10' would be one number")]);
  });

  it.each(["= Margin / Revenue * 100", "= CA / nombre de clients [2025]", "= 13 €", "= 3 x 4"])(
    "are no formula when they explain one: %s",
    async (Note) => {
      expect(valueAt((await book({ data: [{ Note }] })).bytes, "A2")).toBe(Note);
    },
  );
  it.each([
    ["= 2*3", 6],
    ["= [A]*2", 10],
    ["= SUM(A2:A2)", 5],
    ["= A2+1", 6],
    ["= -A2", -5],
  ])("are a formula with a space too: %s", async (F, due) => {
    expect(valueAt((await book({ data: [{ A: 5, F }] })).bytes, "B2")).toBe(due);
  });

  it("are told when they keep numbers from adding up, not when none is there", async () => {
    const names = await book({ data: [{ Ref: 101 }, { Ref: 102 }, { Ref: "A12" }] });
    expect(names.warnings).toEqual([]);
    const { warnings } = await book({ data: [{ V: 1200 }, { V: "1 300 €" }, { V: "pending" }] });
    expect(warnings).toEqual([expect.stringContaining("'pending' is not one")]);
    const plain = await book({ data: [{ V: 1200 }, { V: 900 }, { V: "pending" }] });
    expect(plain.warnings).toEqual([expect.stringContaining("'pending' is not one")]);
  });
});

it("tells the numbers and the formulas a replacement leaves", async () => {
  const { bytes } = await book({ data: [{ T: "Rent 2025", Y: 2025, F: '="In 2025"' }] });
  const { bytes: after, warnings } = await edit(bytes, { op: "replace", find: "2025", replace: "2026" });
  expect(valueAt(after, "A2")).toBe("Rent 2026");
  expect(warnings).toEqual([
    expect.stringContaining("2 cell(s) of numbers or formulas hold '2025' too, from S!B2"),
  ]);
});

it("says nothing of the formulas that show what is replaced, and finds a pattern in the numbers", async () => {
  const data = [{ Client: "Acme 2025", Y: 2025 }];
  const { bytes } = await book({ data, formulas: { Label: '=[Client]&" SA"' } });
  const plain = await edit(bytes, { op: "replace", find: "Acme", replace: "Lyra" });
  expect([valueAt(plain.bytes, "C2"), plain.warnings]).toEqual(["Lyra 2025 SA", []]);
  const { warnings } = await edit(bytes, {
    op: "replace",
    find: String.raw`20\d\d`,
    replace: "2026",
    regex: true,
  });
  expect(warnings).toEqual([expect.stringContaining("1 cell(s) of numbers or formulas")]);
});

it("keeps a card above 100 % and a number with an exponent as they are", async () => {
  const kpis = [{ label: "Rate", value: "150 %", format: "percent" }];
  const { bytes } = await book({
    kpis,
    data: [{ A: "12" }],
    formats: { X: "0.00E+00" },
    formulas: { X: "=ROUND([A]*1000,1)" },
  });
  expect(valueAt(bytes, "A2")).toBe(1.5);
  expect(codeAt(bytes, 5, 2)).toBe("0.00E+00");
});

it("colours no empty cell for being under a limit", async () => {
  const data = [{ N: 5 }, { N: null }];
  const rulesOf = async (rule: string): Promise<(string | undefined)[]> =>
    [...xmlOf((await book({ data, highlight: { N: rule } })).bytes).matchAll(/<cfRule type="(\w+)"/gu)].map(
      ([, type]) => type,
    );
  expect(await rulesOf("<10")).toEqual(["containsBlanks", "cellIs"]);
  expect(await rulesOf(">10")).toEqual(["cellIs"]);
});

it("reads a column named without its brackets, as some programs write it", async () => {
  const { bytes } = await book({ data: [{ A: 5, B: 2 }], formulas: { Gap: "=[A]-[B]" } });
  const bare = await altered(bytes, {
    [SHEET]: (xml) => xml.replaceAll("[[#This Row],[B]]", "[[#This Row],B]"),
  });
  const { bytes: after } = await edit(bare, { op: "set", cell: "B2", value: 1 });
  expect([formulaAt(after, "C2"), valueAt(after, "C2")]).toEqual([
    "=S[[#This Row],[A]]-S[[#This Row],[B]]",
    4,
  ]);
});
