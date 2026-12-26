// SPDX-License-Identifier: MIT
/** packages/office/test/sheets/create.test.ts — new workbooks: data of every shape, computed columns, totals, named refusals, and nothing a formula could do outside the file. */
import { describe, expect, it } from "vitest";

import { OfficePackage } from "../../src/ooxml/package";
import { textOf } from "../../src/ooxml/xml";
import { toPdf } from "../../src/pdf/convert";
import { Workbook } from "../../src/sheets/workbook";
import { NOW } from "../context";
import { create, formulaAt, refusal, SALES, valueAt } from "./tools";

const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text);
const FILES = {
  // "\x80" is the euro sign of Windows.
  "a.csv": Buffer.from(
    'Name;Amount;Note\nAlpha;1 200,50 \x80;=1+1\nBêta;980 \x80;@SUM(A1)\n"Gam;ma";n/a;"line 1\nline 2"\n',
    "latin1",
  ),
  "b.tsv": bytesOf("code\tcity\n01230\tLyon\n75001\tParis\n"),
  "c.json": bytesOf(
    JSON.stringify({
      data: [
        { a: 1, b: "x" },
        { a: 2, c: true },
      ],
    }),
  ),
  "d.jsonl": bytesOf('{"t":"2026-01-02T10:30:00Z","v":1.5}\n{"t":"2026-01-03T11:00:00Z","v":2}\n'),
  "f.csv": bytesOf("\ufeffid,rate\n1,12%\n2,8.5%\n"),
  "empty.csv": bytesOf(""),
  "g.xml": bytesOf("<a/>"),
};
const sheet = (fields: Record<string, unknown>) => ({ sheets: [{ name: "S", ...fields }] });

describe("a workbook built from data", () => {
  it("leaves an empty cell of a file empty, so that formulas count it for nothing", async () => {
    const files = { "budget.csv": Buffer.from("Month;Budget;Spent\nJan;100;90\nFeb;100;") };
    const formulas = { Gap: "=[Spent]-[Budget]" };
    const { bytes } = await create({ sheets: [{ name: "S", source: "budget.csv", formulas }] }, files);
    expect(valueAt(bytes, "S!C3")).toBeNull();
    expect(valueAt(bytes, "S!D3")).toBe(-100);
  });

  it("has values, computed columns, totals and figures that agree", async () => {
    const { bytes, answer, fixes, warnings } = await create(SALES);
    expect({ fixes, warnings }).toEqual({ fixes: [], warnings: [] });
    expect(answer["formula_errors"]).toBeUndefined();
    expect(valueAt(bytes, "Sales!A2")).toBe(46_023);
    expect(formulaAt(bytes, "Sales!E2")).toBe("=Sales[[#This Row],[Revenue]]-Sales[[#This Row],[Cost]]");
    expect([valueAt(bytes, "Sales!E2"), valueAt(bytes, "Sales!B6"), valueAt(bytes, "Sales!E6")]).toEqual([
      400, 5340, 1905,
    ]);
    const shown = answer["sheets"] as { kpis?: Record<string, unknown> }[];
    expect(shown[0]?.kpis).toMatchObject({ Revenue: 5340 });
  });

  it("is made of related parts, each with its content type", async () => {
    const { bytes } = await create(SALES);
    const file = OfficePackage.open(bytes);
    const parts = file.names().filter((n) => !n.endsWith(".rels") && n !== "[Content_Types].xml");
    expect(parts).toEqual(
      expect.arrayContaining([
        "xl/workbook.xml",
        "xl/tables/table1.xml",
        "xl/charts/chart1.xml",
        "xl/theme/theme1.xml",
      ]),
    );
    expect(parts.filter((name) => file.contentType(name) === "")).toEqual([]);
    const targets = new Set(["", ...parts].flatMap((part) => file.relations(part).map((r) => r.target)));
    expect(parts.filter((name) => !targets.has(name))).toEqual([]);
  });

  it("writes the same file twice for the same request", async () => {
    const [one, two] = [await create(SALES), await create(SALES)];
    expect(Buffer.from(one.bytes).equals(Buffer.from(two.bytes))).toBe(true);
  });

  it.each([
    [
      "records",
      [
        { Month: "Jan", Total: 10 },
        { Month: "Feb", Total: 20 },
      ],
    ],
    [
      "rows",
      [
        ["Month", "Total"],
        ["Jan", 10],
        ["Feb", 20],
      ],
    ],
    ["columns", { Month: ["Jan", "Feb"], Total: [10, 20] }],
    [
      "columns and rows apart",
      {
        columns: ["Month", { name: "Total" }],
        rows: [
          ["Jan", 10],
          ["Feb", 20],
        ],
      },
    ],
    [
      "headers and records apart",
      {
        headers: ["Month", "Total"],
        data: [
          { Total: 10, Month: "Jan" },
          { Month: "Feb", Total: 20 },
        ],
      },
    ],
    ["a Markdown table", "| Month | Total |\n|---|---:|\n| Jan | 10 |\n| Feb | 20 |"],
    ["CSV", "Month,Total\nJan,10\nFeb,20\n"],
    ["JSON text", '[{"Month":"Jan","Total":10},{"Month":"Feb","Total":20}]'],
  ])("takes its data as %s", async (_, data) => {
    const { bytes } = await create(sheet({ data }));
    const found = ["A1", "B1", "A2", "B2", "A3", "B3"].map((place) => valueAt(bytes, place));
    expect(found).toEqual(["Month", "Total", "Jan", 10, "Feb", 20]);
  });

  const JANUARY = ["Jan", 10, 4];
  it.each([
    ["names rows that have none", ["Month", "Total", "Cost"], [JANUARY], ["Month", "Total", "Cost"]],
    [
      "chooses among the named ones",
      ["Cost", "Month"],
      [["Month", "Total", "Cost"], JANUARY],
      ["Cost", "Month"],
    ],
    ["loses no value without a name", ["Month", "Total"], [JANUARY], ["Month", "Total", "Column 3"]],
  ])("has columns whose list %s", async (_, columns, data, headers) => {
    const { bytes } = await create(sheet({ columns, data }));
    const places = ["A1", "B1", "C1"].slice(0, headers.length);
    expect(places.map((place) => valueAt(bytes, place))).toEqual(headers);
  });

  it("takes columns described one by one, computed ones among them", async () => {
    const columns = [
      { name: "Month" },
      { name: "Total", format: "0.00", width: 12 },
      { name: "Double", formula: "=[Total]*2" },
    ];
    const { bytes, warnings } = await create(sheet({ columns, data: [["Jan", 10]] }));
    expect(["A1", "B1", "C1", "C2"].map((place) => valueAt(bytes, place))).toEqual([
      "Month",
      "Total",
      "Double",
      20,
    ]);
    const book = Workbook.open(bytes);
    expect(book.cells(book.sheet(1)).codeOf(2, 2)).toBe("0.00");
    expect(warnings).toEqual(["sheets[0].columns.'width' is not known: it is ignored"]);
  });
});

describe("values as people write them", () => {
  it("reads amounts, percentages, dates and codes", async () => {
    const data = [
      { Price: "1 234,56 €", Rate: "39.2 %", Day: "31/01/2026", Code: "00123", Rest: "(12)" },
      { Price: "980 €", Rate: "8 %", Day: "15/02/2026", Code: "75001", Rest: "-3" },
    ];
    const { bytes } = await create({ lang: "fr", ...sheet({ data }) });
    const found = ["A2", "B2", "C2", "D2", "E2"].map((place) => valueAt(bytes, place));
    expect(found).toEqual([1234.56, 0.392, 46_053, "00123", -12]);
    const book = Workbook.open(bytes);
    const cells = book.cells(book.sheet(1));
    expect(cells.codeOf(2, 1)).toContain("€");
    expect(cells.codeOf(2, 2)).toContain("%");
    expect(cells.codeOf(2, 3)).toBe("dd/mm/yyyy");
  });

  it("keeps a column of numbers with one missing value a column of numbers", async () => {
    const { bytes } = await create(sheet({ data: [["Amount"], ["12 €"], ["n/a"], ["8 €"]] }));
    expect(["A2", "A3", "A4"].map((place) => valueAt(bytes, place))).toEqual([12, "n/a", 8]);
  });

  it("reads whole numbers as percentages when the format says so, and tells it", async () => {
    const request = sheet({ data: [{ t: 39.2 }, { t: 12 }], formats: { t: "percent" } });
    const { bytes, fixes } = await create(request);
    expect(valueAt(bytes, "A2")).toBeCloseTo(0.392, 12);
    expect(fixes.join()).toContain("numbers read as percentages");
  });
});

describe("tables as models write them", () => {
  const YEARS = ["Product", "2025", "2026"];
  it.each([
    ["years above numbers", [YEARS, ["A", 10, 20]], YEARS],
    [
      "an empty corner",
      [
        ["", "T1", "T2"],
        ["Sales", 1, 2],
      ],
      [null, "T1", "T2"],
    ],
    ["records with years", [{ Product: "A", 2025: 10, 2026: 20 }], YEARS],
    [
      "titles beside records",
      { columns: ["Month", "Sales"], rows: [{ month: "Jan", sales: 1 }] },
      ["Month", "Sales", null],
    ],
    [
      "titles of their own",
      { columns: ["Month", "Sales"], rows: [{ m: "Jan", s: 1 }] },
      ["Month", "Sales", null],
    ],
    ["titles without rows", { headers: ["Name", "City"], rows: [] }, ["Name", "City", null]],
    ["short rules in Markdown", "|Name|City|\n|-|-|\n|Ann|Lyon|", ["Name", "City", null]],
    ["dashes in CSV", "month;sales\n--;5\nFeb;6", ["month", "sales", null]],
  ])("have their headers: %s", async (_, data, wanted) => {
    const { bytes } = await create(sheet({ data, table: false }));
    const [corner, ...others] = ["A1", "B1", "C1"].map((place) => valueAt(bytes, place));
    if (wanted[0] !== null) expect(corner).toBe(wanted[0]);
    expect(others).toEqual(wanted.slice(1));
  });

  it("keep the years of rows without a header", async () => {
    const { bytes } = await create(
      sheet({
        data: [
          ["Ann", "2001"],
          ["Bob", "1999"],
        ],
      }),
    );
    expect([valueAt(bytes, "A2"), valueAt(bytes, "A3")]).toEqual(["Ann", "Bob"]);
  });

  it("read the days of a column in one order, and tell the one that is not usual", async () => {
    const data = [{ day: "05/01/2026" }, { day: "13/01/2026" }];
    const { bytes, fixes } = await create({ ...sheet({ data }), lang: "en" });
    expect([valueAt(bytes, "A2"), valueAt(bytes, "A3")]).toEqual([46_027, 46_035]);
    expect(fixes).toEqual(["sheet 'S', column 'day': dates read as day/month/year"]);
  });

  it("keep as texts an arrow, a telephone and an address", async () => {
    const row = { a: "=> see below", b: "+33 6 12 34 56 78", c: "192.168.100.101" };
    const { bytes } = await create(sheet({ data: [row] }));
    expect([formulaAt(bytes, "A2"), ...["A2", "B2", "C2"].map((place) => valueAt(bytes, place))]).toEqual([
      null,
      ...Object.values(row),
    ]);
  });

  it("draw a long table, and a series that has no value yet", async () => {
    const lines = Array.from({ length: 70_000 }, (_, i) => `D${i};${i};${i + 1};`);
    const files = { "long.csv": bytesOf(["Day;A;B;C", ...lines].join("\n")) };
    const charts = [{ type: "line", x: "Day", y: ["A", "B", "C"] }];
    const { bytes } = await create(sheet({ source: "long.csv", charts }), files);
    const xml = OfficePackage.open(bytes).text("xl/charts/chart1.xml");
    expect(xml).toContain("<c:lineChart>");
    expect(xml).not.toContain('val="-1"');
  });
});

describe("data files", () => {
  it.each([
    ["a.csv", ["Name", "Amount", "Alpha", 1200.5, "=1+1"], ["A1", "B1", "A2", "B2", "C2"]],
    ["b.tsv", ["01230", "Lyon"], ["A2", "B2"]],
    ["c.json", ["a", "b", "c", 1, "x", null, true], ["A1", "B1", "C1", "A2", "B2", "C2", "C3"]],
    ["d.jsonl", [1.5, 2], ["B2", "B3"]],
    ["f.csv", ["id", 0.12], ["A1", "B2"]],
  ])("reads %s, a text that looks like a formula staying a text", async (source, wanted, places) => {
    const { bytes } = await create(sheet({ source }), FILES);
    expect(places.map((place) => valueAt(bytes, place))).toEqual(wanted);
    expect(places.map((place) => formulaAt(bytes, place))).toEqual(places.map(() => null));
  });

  it("reads a sheet of another workbook", async () => {
    const { bytes: sales } = await create(SALES);
    const { bytes } = await create(sheet({ source: "sales.xlsx#Sales" }), { "sales.xlsx": sales });
    expect([valueAt(bytes, "B2"), valueAt(bytes, "E3"), valueAt(bytes, "A6")]).toEqual([1200, 490, null]);
  });

  it.each([
    ["empty.csv", "bad_data"],
    ["g.xml", "wrong_format"],
  ])("refuses %s and says why", async (source, code) => {
    expect(await refusal(create(sheet({ source }), FILES))).toMatchObject({ code });
  });
});

describe("formulas as models write them", () => {
  it("accepts French names, semicolons and cells of the first row", async () => {
    const request = sheet({
      data: [
        { A: 10, B: 0 },
        { A: 20, B: 5 },
      ],
      formulas: { Ratio: "=SIERREUR([A]/[B];0)", Double: "=A2*2" },
    });
    const { bytes } = await create(request);
    expect(formulaAt(bytes, "C3")).toMatch(/^=IFERROR\(/u);
    expect(["C2", "C3", "D3"].map((place) => valueAt(bytes, place))).toEqual([0, 4, 40]);
  });

  it("corrects a column name written with a fault, and tells it", async () => {
    const { bytes, fixes } = await create(sheet({ data: [{ Amount: 4 }], formulas: { y: "=[Amont]*2" } }));
    expect(valueAt(bytes, "B2")).toBe(8);
    expect(fixes.join()).toContain("'Amont' read as 'Amount'");
  });

  it.each([
    [
      "a year that is not there",
      { data: [{ "Sales 2025": 1 }], formulas: { y: "=[Sales 2024]" } },
      "bad_column",
    ],
    [
      "a call outside the workbook",
      { data: [{ a: 1 }], formulas: { y: '=WEBSERVICE("http://x")' } },
      "bad_formula",
    ],
    ["another program", { data: [["a"], ["=cmd|' /C calc'!A0"]] }, "bad_formula"],
    ["nothing at all", {}, "bad_data"],
  ])("refuses %s", async (_, fields, code) => {
    const refused = await refusal(create(sheet(fields)));
    expect(refused).toMatchObject({ code });
    expect(refused.fix).toBeTruthy();
  });

  it("reports the errors and loops it computed", async () => {
    const loop = await create(
      sheet({
        data: [
          ["a", "b"],
          ["=B2", "=A2"],
        ],
      }),
    );
    expect(loop.answer["formula_errors"]).toEqual(["S!A2: circular reference"]);
    const division = await create(sheet({ data: [{ a: 1, b: 0 }], formulas: { c: "=[a]/[b]" } }));
    expect(division.answer["formula_errors"]).toEqual(["S!C2: #DIV/0!"]);
  });
});

describe("rules on columns", () => {
  const data = [
    { Type: "A", Rate: "12 %", Day: "2026-01-05", N: 1 },
    { Type: "B", Rate: "40 %", Day: "2026-02-05", N: 2 },
  ];
  it.each([
    ["the limit of a share", { Rate: "<20" }, "<formula>0.2</formula>"],
    ["a day", { Day: ">=2026-02-01" }, "<formula>46054</formula>"],
    ["a number as a key", { N: { 1: "bad" } }, "<formula>1</formula>"],
    ["a limit as a key", { N: { ">0": "bad" } }, 'operator="greaterThan" priority="1"><formula>0</formula>'],
    ["a tone as a key", { N: { bad: ">1" } }, 'operator="greaterThan" priority="1"><formula>1</formula>'],
    ["a tone after a limit", { N: ">1 red" }, 'operator="greaterThan" priority="1"><formula>1</formula>'],
    ["a column named as a field", { Type: { A: "good" } }, '<formula>"A"</formula>'],
  ])("compare with %s", async (_, highlight, formula) => {
    const { bytes, warnings } = await create({ ...sheet({ data, highlight }), lang: "en" });
    expect(OfficePackage.open(bytes).text("xl/worksheets/sheet1.xml")).toContain(formula);
    expect(warnings).toEqual([]);
  });
});

it("colours what formulas give", async () => {
  const columns = ["N", { name: "Gap", formula: "=[N]-1" }];
  const highlight = { Gap: { ">0": "bad" } };
  const { bytes, warnings } = await create(sheet({ columns, data: [{ N: 1 }, { N: 2 }], highlight }));
  expect(OfficePackage.open(bytes).text("xl/worksheets/sheet1.xml")).toContain(
    'operator="greaterThan" priority="1"><formula>0</formula>',
  );
  expect(warnings).toEqual([]);
});

it("says that a limit is not one, instead of comparing words", async () => {
  const highlight = { N: { ">many": "bad" }, Type: ">0" };
  const { bytes, warnings } = await create(sheet({ data: [{ Type: "A", N: 1 }], highlight }));
  expect(OfficePackage.open(bytes).text("xl/worksheets/sheet1.xml")).not.toContain("cfRule");
  expect(warnings).toEqual([
    expect.stringContaining("'>many' is not a limit"),
    expect.stringContaining("rule '>0' not applied"),
  ]);
});

describe("what a sheet is given", () => {
  it("keeps a computed column where it is named, beside another of nearly the same name", async () => {
    const columns = ["Month", { name: "Margin %", formula: "=[Margin]/10" }, "Margin"];
    const { bytes } = await create(sheet({ columns, data: [{ Month: "Jan", Margin: 5 }] }));
    expect(["A1", "B1", "C1", "B2", "C2"].map((place) => valueAt(bytes, place))).toEqual([
      "Month",
      "Margin %",
      "Margin",
      0.5,
      5,
    ]);
  });

  it("cuts a text longer than a cell holds, and tells it", async () => {
    const { bytes, warnings } = await create(sheet({ data: [{ a: "x".repeat(40_000) }] }));
    expect(valueAt(bytes, "A2")).toHaveLength(32_767);
    expect(warnings).toEqual([expect.stringContaining("1 text(s) cut")]);
  });
});

describe("names", () => {
  it("settles those Excel refuses or that come twice", async () => {
    const data = [{ a: 1 }];
    const { answer, fixes } = await create({
      sheets: [
        { name: "Sales/2026 [Q1]", data },
        { name: "Sales 2026 Q1", data },
        { name: "2026", data },
      ],
    });
    const sheets = answer["sheets"] as { sheet: string; table: string }[];
    expect(sheets.map((s) => s.sheet)).toEqual(["Sales 2026 Q1", "Sales 2026 Q1 (2)", "2026"]);
    expect(new Set(sheets.map((s) => s.table)).size).toBe(3);
    expect(fixes.filter((fix) => !fix.includes("language"))).toHaveLength(2);
  });

  it("gives every table distinct headers", async () => {
    const { bytes } = await create(
      sheet({
        data: [
          ["a", "a", ""],
          [1, 2, 3],
        ],
      }),
    );
    const file = OfficePackage.open(bytes);
    const names = textOf(file.xml("xl/worksheets/sheet1.xml"));
    expect(names).toBeDefined();
    const headers = ["A1", "B1", "C1"].map((place) => valueAt(bytes, place));
    expect(new Set(headers).size).toBe(3);
  });
});

describe("summaries", () => {
  const orders = Array.from({ length: 60 }, (_, i) => ({
    Day: `2026-0${1 + (i % 3)}-1${i % 9}`,
    Region: ["North", "South", "East"][i % 3],
    Channel: ["Web", "Shop"][i % 2],
    Amount: 100 + i,
  }));
  it("groups by a column, by month, and across two columns", async () => {
    const { bytes } = await create({
      lang: "en",
      sheets: [
        {
          name: "By region",
          pivot: { from: "Orders", rows: "Region", values: { Amount: ["sum", "average"] } },
        },
        {
          name: "By month",
          pivot: { from: "Orders", rows: "Day", period: "month", values: { Amount: "sum" } },
        },
        { name: "Crossed", pivot: { from: "Orders", rows: "Region", columns: "Channel", values: "Amount" } },
        { name: "Orders", data: orders },
      ],
    });
    const sum = (test: (order: (typeof orders)[number]) => boolean): number =>
      orders.filter(test).reduce((total, order) => total + order.Amount, 0);
    const book = Workbook.open(bytes);
    const rowsOf = (name: string): unknown[][] => {
      const cells = book.cells(book.sheet(name));
      return Array.from({ length: cells.rows }, (_, r) =>
        Array.from({ length: cells.columns }, (_v, c) => cells.value(r + 1, c + 1)),
      );
    };
    const byRegion = new Map(rowsOf("By region").map((row) => [row[0], row]));
    expect(byRegion.get("North")?.slice(1)).toEqual([
      sum((o) => o.Region === "North"),
      sum((o) => o.Region === "North") / 20,
    ]);
    const crossed = rowsOf("Crossed");
    const at = crossed[0]?.indexOf("Web") ?? -1;
    expect(crossed.find((row) => row[0] === "South")?.[at]).toBe(
      sum((o) => o.Region === "South" && o.Channel === "Web"),
    );
    expect(
      rowsOf("By month")
        .slice(1, 4)
        .map((row) => row[1]),
    ).toEqual(["01", "02", "03"].map((month) => sum((o) => o.Day.slice(5, 7) === month)));
  });
});

it("tells the language of a table by its headers", async () => {
  const read = async (data: string): Promise<string> =>
    OfficePackage.open((await create({ sheets: [{ name: "S", data }] })).bytes).text("docProps/core.xml");
  expect(await read("Téléphone,Libellé,Actif\n1,a,oui\n2,b,non")).toContain("fr-FR");
  expect(await read("Nom,Ville,Montant\nA,Lyon,3")).toContain("fr-FR");
  expect(await read("Name,City\nA,Lyon")).toContain("en-US");
  expect(await read("Año,Importe\n2026,3")).toContain("es-ES");
});

it("gives a column to each part of a nested record", async () => {
  const data = [{ id: 1, contact: { name: "Ann", mail: { home: "a@b.c" } }, tags: ["x", "y"] }];
  const { bytes } = await create({ sheets: [{ name: "S", data }] });
  expect(["B1", "C1", "C2", "D2"].map((at) => valueAt(bytes, at))).toEqual([
    "contact.name",
    "contact.mail.home",
    "a@b.c",
    "x, y",
  ]);
});

it("says which headers it had to change", async () => {
  const { fixes } = await create({
    sheets: [{ name: "S", data: { header: ["A", "A", ""], rows: [[1, 2, 3]] } }],
  });
  expect(fixes).toContainEqual(expect.stringMatching(/column 2 'A' is 'A \(2\)', column 3 is/u));
});

it("prints the charts beside a short table two a page, never cut", async () => {
  const data = [
    { M: "Jan", A: 1 },
    { M: "Feb", A: 2 },
  ];
  const charts = Array.from({ length: 5 }, () => ({ type: "bar", x: "M", y: "A" }));
  const { bytes } = await create({ sheets: [{ name: "S", data, charts }] });
  const xml = OfficePackage.open(bytes).text("xl/worksheets/sheet1.xml");
  expect([...xml.matchAll(/<brk id="(\d+)"/gu)].map(([, id]) => Number(id))).toEqual([28, 56]);
  expect(Number(/ scale="(\d+)"/u.exec(xml)?.[1])).toBeGreaterThan(80);
  expect((await toPdf(bytes, NOW)).pages).toBe(3);
});

it("puts the charts beside a short table on its page", async () => {
  const charts = ["pie", "bar"].map((type) => ({ type, x: "M", y: "A" }));
  const { bytes } = await create({ sheets: [{ name: "S", data: [{ M: "Jan", A: 1 }], charts }] });
  const file = OfficePackage.open(bytes);
  expect(file.text("xl/worksheets/sheet1.xml")).toContain('fitToHeight="1"');
  const rows = [...file.text("xl/drawings/drawing1.xml").matchAll(/<xdr:row>(\d+)</gu)].map(([, row]) =>
    Number(row),
  );
  expect(rows).toEqual([0, 14]);
});
