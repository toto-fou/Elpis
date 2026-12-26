// SPDX-License-Identifier: MIT
/** packages/office/test/sheets/edit.test.ts — changes to an existing workbook: formulas, tables, rules and charts follow, the rest stays byte for byte. */
import { beforeAll, describe, expect, it } from "vitest";

import { Notes } from "../../src/input/fields";
import { OfficePackage } from "../../src/ooxml/package";
import { x } from "../../src/ooxml/xml";
import { editWorkbook } from "../../src/sheets/edit";
import { Workbook } from "../../src/sheets/workbook";
import { contextOf, create, edit, formulaAt, refusal, SALES, valueAt } from "./tools";

let sales: Uint8Array;
beforeAll(async () => {
  sales = (await create(SALES)).bytes;
});
const values = (bytes: Uint8Array, ...places: string[]): unknown[] =>
  places.map((place) => valueAt(bytes, place.includes("!") ? place : `Sales!${place}`));
/** The text of a part, found by its name or a piece of it. */
const partOf = (bytes: Uint8Array, name: string): string => {
  const file = OfficePackage.open(bytes);
  return file.text(file.names().find((n) => n.includes(name)) ?? "");
};

describe("cells", () => {
  it("writes a value as people write it, and computes what depends on it", async () => {
    const { bytes, answer } = await edit(sales, { op: "set", sheet: "Sales", cell: "B2", value: "$2,200" });
    expect(values(bytes, "B2", "E2", "B6", "Summary!A4")).toEqual([2200, 1400, 6340, 6340]);
    expect(answer["done"]).toHaveLength(1);
  });

  it("fills a block, and the rows a condition finds", async () => {
    const { bytes } = await edit(
      sales,
      {
        op: "set",
        sheet: "Sales",
        range: "B2:C3",
        values: [
          [1, 2],
          [3, 4],
        ],
      },
      { op: "set", sheet: "Sales", where: { Revenue: ">1,400" }, value: { Status: "Done" } },
    );
    expect(values(bytes, "B2", "C2", "B3", "C3", "D5", "D4")).toEqual([1, 2, 3, 4, "Done", "Late"]);
  });

  it("fills rows by their numbers, under the columns named by header or by letter", async () => {
    const { bytes } = await edit(
      sales,
      { op: "set", sheet: "Sales", row: 3, value: { Status: "Done", C: 900 } },
      { op: "set", sheet: "Sales", row: "4:5", column: "Status", value: "Open" },
      { op: "set", sheet: "Sales", row: 2, value: ["2026-09", 1000] },
    );
    expect(values(bytes, "C3", "D3", "D4", "D5", "A2", "B2")).toEqual([
      900,
      "Done",
      "Open",
      "Open",
      46_266,
      1000,
    ]);
    const refused = await refusal(edit(sales, { op: "set", sheet: "Sales", row: 3, value: { Qty: 4 } }));
    expect(refused).toMatchObject({ code: "bad_column" });
  });

  it("fills the fields of a template: a number stays a number", async () => {
    const { bytes: template } = await create({
      sheets: [
        {
          name: "Quote",
          data: [
            ["Item", "Amount"],
            ["Client: {{client}}", "{{amount}}"],
            ["Second", 20],
          ],
        },
      ],
    });
    const values = { client: "Acme", amount: "1,250" };
    const { bytes } = await edit(template, { op: "fill", values });
    expect(["A2", "B2"].map((place) => valueAt(bytes, place))).toEqual(["Client: Acme", 1250]);
  });

  it("replaces a text in the sheet that is named only, charts included", async () => {
    const { bytes } = await edit(sales, { op: "replace", find: "Late", replace: "Overdue", sheet: "Sales" });
    expect(values(bytes, "D4")).toEqual(["Overdue"]);
    const refused = await refusal(edit(sales, { op: "replace", find: "1200", replace: "1300" }));
    expect(refused.fix).toContain("numbers and formulas are changed with set");
  });

  it("formats rows and columns, and fits a width to what it shows", async () => {
    const { bytes } = await edit(
      sales,
      { op: "format", sheet: "Sales", row: 3, bold: true, fill: "#FFF2CC" },
      { op: "format", sheet: "Sales", column: "Status", width: 30 },
      { op: "format", sheet: "Sales", column: "Month", width: "auto" },
    );
    const sheet = partOf(bytes, "worksheets/sheet2");
    const styleOf = (cell: string): string | undefined =>
      new RegExp(`r="${cell}" s="(\\d+)"`, "u").exec(sheet)?.[1];
    expect(styleOf("A3")).not.toBe(styleOf("A4"));
    expect(sheet).toContain('<col min="4" max="4" width="30" customWidth="1"/>');
    expect(sheet).toMatch(/<col min="1" max="1" width="(?:9|1\d)(?:\.\d+)?" customWidth="1"\/>/u);
  });

  it("completes a formula with the names of the workbook", async () => {
    const { bytes } = await edit(sales, {
      op: "set",
      sheet: "Sales",
      cell: "G2",
      value: "=sum(sales[revenue])/4",
    });
    expect(formulaAt(bytes, "Sales!G2")).toBe("=SUM(Sales[Revenue])/4");
    expect(values(bytes, "G2")).toEqual([1335]);
  });

  it("replaces a text everywhere it is, rules and lists included", async () => {
    const { bytes } = await edit(sales, { op: "replace", find: "Done", replace: "Closed" });
    expect(values(bytes, "D2", "D3", "D4")).toEqual(["Closed", "Closed", "Late"]);
    const sheet = partOf(bytes, "worksheets/sheet2");
    expect(sheet).toContain('<formula1>"Closed,Open,Late"</formula1>');
    expect(sheet).not.toContain("Done");
  });

  it("tells the places a replacement leaves, takes one operation alone, and refuses an object as a text", async () => {
    const { bytes } = await create({ sheets: [{ name: "S", data: [["Text"], ["the plan"], ["The Plan"]] }] });
    const left = await edit(bytes, { op: "replace", find: "the plan", replace: "**it**" });
    expect([valueAt(left.bytes, "A2"), valueAt(left.bytes, "A3")]).toEqual(["**it**", "The Plan"]);
    expect(left.warnings).toEqual([expect.stringContaining("1 place(s) left with another case")]);
    const alone = { ops: { op: "set", cell: "A2", value: "done" } };
    const made = await editWorkbook(bytes, { ops: alone }, contextOf(), new Notes());
    expect(valueAt(made.bytes, "A2")).toBe("done");
    expect(await refusal(edit(bytes, { op: "fill", values: { client: { name: "Ann" } } }))).toMatchObject({
      message: expect.stringContaining("the value of 'client' is an object") as string,
    });
  });

  it("reads 50 in a column of percentages as 50 %, and tells what it does not apply", async () => {
    const { bytes } = await create({ lang: "en", sheets: [{ name: "S", data: [{ K: "A", Rate: "35 %" }] }] });
    const made = await edit(bytes, { op: "set", cell: "B2", value: "50" });
    expect(valueAt(made.bytes, "B2")).toBe(0.5);
    expect(made.fixes).toEqual([expect.stringContaining("50 read as 50 %")]);
    const refused = await refusal(edit(bytes, { op: "set", cell: "A2", value: { K: "B" } }));
    expect(refused.message).toContain("an object is not a value");
    const styled = await edit(bytes, { op: "format", range: "A2", align: "centre", size: "huge" });
    expect(styled.warnings).toEqual([expect.stringContaining("size 'huge'")]);
  });

  it("refuses to write over a cell another formula fills", async () => {
    const { bytes } = await edit(sales, { op: "set", sheet: "Sales", cell: "H2", value: "=UNIQUE(D2:D5)" });
    expect(values(bytes, "H2", "H3", "H4", "H5")).toEqual(["Done", "Late", "Open", null]);
    const refused = await refusal(edit(bytes, { op: "set", sheet: "Sales", cell: "H3", value: 1 }));
    expect(refused.message).toContain("filled by the formula of H2");
    const { bytes: emptied } = await edit(bytes, { op: "set", sheet: "Sales", cell: "H2", value: "x" });
    expect(values(emptied, "H2", "H3", "H4")).toEqual(["x", null, null]);
  });
});

describe("rows", () => {
  it("appends rows: table, totals, formulas, rules and chart grow", async () => {
    const rows = [{ Month: "2026-05", Revenue: 1600, Cost: 950, Status: "Open" }];
    const { bytes } = await edit(sales, { op: "append", sheet: "Sales", rows });
    expect(values(bytes, "A6", "B6", "E6", "B7", "Summary!A4")).toEqual([46_143, 1600, 650, 6940, 6940]);
    expect(partOf(bytes, "tables/table1")).toContain('ref="A1:E7"');
    expect(partOf(bytes, "worksheets/sheet2")).toContain('sqref="D2:D6"');
    const chart = partOf(bytes, "charts/chart1");
    expect(chart).toContain("Sales!$B$2:$B$6");
    expect(chart).toContain('<c:ptCount val="5"/>');
  });

  it("inserts and deletes rows: every reference follows", async () => {
    const { bytes: grown } = await edit(sales, { op: "insert", sheet: "Sales", row: 3, count: 2 });
    expect(values(grown, "B5", "B8", "Summary!A4")).toEqual([1350, 5340, 5340]);
    const { bytes: back } = await edit(grown, { op: "delete", sheet: "Sales", rows: "3:4" });
    expect(values(back, "B3", "B6", "Summary!A4")).toEqual([1350, 5340, 5340]);
    expect(partOf(back, "tables/table1")).toContain('ref="A1:E6"');
  });

  it("deletes the rows a condition finds, and keeps a table with one row to fill", async () => {
    const { bytes } = await edit(sales, { op: "delete", sheet: "Sales", where: { Status: "Done" } });
    expect(values(bytes, "D2", "D3", "B4")).toEqual(["Late", "Open", 2790]);
    const { bytes: none } = await edit(sales, { op: "delete", sheet: "Sales", rows: "2:5" });
    expect(values(none, "B2", "B3")).toEqual([null, 0]);
    const rows = [
      { Month: "2026-01", Revenue: 10, Cost: 4 },
      { Month: "2026-02", Revenue: 20, Cost: 5 },
    ];
    const { bytes: filled } = await edit(none, { op: "append", sheet: "Sales", rows });
    expect(values(filled, "B2", "E2", "B3", "E3", "B4")).toEqual([10, 6, 20, 15, 30]);
  });

  it("keeps the formula of a computed column, and says so", async () => {
    const { bytes, warnings } = await edit(sales, {
      op: "append",
      sheet: "Sales",
      rows: [["2026-05", 1600, 950, "Open", 9999]],
    });
    expect(values(bytes, "B6", "E6")).toEqual([1600, 650]);
    expect(formulaAt(bytes, "Sales!E6")).toContain("[Revenue]");
    expect(warnings).toEqual([expect.stringContaining("Margin: computed")]);
    const wide = { op: "append", sheet: "Sales", rows: [["2026-05", 1, 2, "Open", 3, "more"]] };
    expect(await refusal(edit(sales, wide))).toMatchObject({ code: "invalid_op" });
  });

  it("inserts rows with their values, sums included at both ends", async () => {
    const plain = [
      ["Item", "Amount"],
      ["a", 10],
      ["b", 20],
      ["c", 30],
    ];
    const { bytes } = await create({ sheets: [{ name: "S", data: plain, table: false }] });
    const { bytes: summed } = await edit(bytes, { op: "set", cell: "D1", value: "=SUM(B2:B4)" });
    const { bytes: first } = await edit(summed, { op: "insert", before: 2, rows: [["z", 5]] });
    expect(["A2", "B2", "B5", "D1"].map((place) => valueAt(first, place))).toEqual(["z", 5, 30, 65]);
    const { bytes: last } = await edit(summed, { op: "insert", after: 4, rows: [["d", 40]] });
    expect(["A5", "B5", "D1"].map((place) => valueAt(last, place))).toEqual(["d", 40, 100]);
    const { bytes: inside } = await edit(summed, { op: "insert", after: 2, rows: [["y", 1]] });
    expect(["A3", "D1"].map((place) => valueAt(inside, place))).toEqual(["y", 61]);
  });

  it("reads the header and the whole of a block that is no table, and refuses the total it does not have", async () => {
    const { bytes: empty } = await create({
      sheets: [{ name: "S", kpis: [{ label: "Items", value: 2 }] }],
    });
    const value = [
      ["Item", "Amount"],
      ["a", 10],
      ["b", 20],
    ];
    const { bytes } = await edit(empty, { op: "set", cell: "A9", value });
    const wanted = {
      "S[[#Headers],[Amount]]": "=$B$9",
      "SUM(S[#All])": "=SUM($A$9:$B$11)",
    };
    for (const [formula, stored] of Object.entries(wanted)) {
      const { bytes: changed } = await edit(bytes, { op: "set", cell: "E1", value: `=${formula}` });
      expect(formulaAt(changed, "E1")).toBe(stored);
    }
    const total = { op: "set", cell: "E1", value: "=S[[#Totals],[Amount]]" };
    expect(await refusal(edit(bytes, total))).toMatchObject({ code: "bad_formula" });
  });

  it("shows the total of a table with the format of its column", async () => {
    const value = "=Sales[[#Totals],[Revenue]]";
    const { bytes } = await edit(sales, { op: "set", cell: "Sales!H2", value });
    const book = Workbook.open(bytes);
    const cells = book.cells(book.sheet("Sales"));
    expect(cells.codeOf(2, 8)).toBe(cells.codeOf(2, 2));
    expect(cells.codeOf(2, 8)).not.toBe("General");
  });

  it("does not write under a chart nor against what is below", async () => {
    const { bytes } = await create({
      sheets: [
        {
          name: "S",
          data: [
            ["Item", "Amount"],
            ["a", 10],
            ["b", 20],
          ],
        },
      ],
    });
    const { bytes: noted } = await edit(
      bytes,
      { op: "set", cell: "A6", value: "Source: finance" },
      {
        op: "append",
        rows: [
          ["c", 30],
          ["d", 40],
        ],
      },
    );
    expect(["A4", "A5", "A8"].map((place) => valueAt(noted, place))).toEqual(["c", "d", "Source: finance"]);
    const { bytes: drawn } = await edit(
      bytes,
      { op: "add_chart", sheet: "S", type: "bar", at: "A5" },
      {
        op: "append",
        rows: [
          ["c", 30],
          ["d", 40],
        ],
      },
    );
    expect(partOf(drawn, "drawings/drawing1")).toContain("<xdr:row>6</xdr:row>");
  });

  it("draws a chart from any cells, the first row being their titles", async () => {
    const { bytes } = await create({
      sheets: [
        {
          name: "S",
          data: [
            ["A", "B"],
            ["x", 1],
          ],
        },
      ],
    });
    const rows = [
      ["Region", "Sales"],
      ["North", 5],
      ["South", 7],
    ];
    const { bytes: drawn } = await edit(
      bytes,
      { op: "set", sheet: "S", cell: "F3:G5", value: rows },
      { op: "add_chart", sheet: "S", type: "bar", range: "F3:G5", title: "Regions" },
    );
    const chart = partOf(drawn, "charts/chart1");
    expect(chart).toContain("$F$4:$F$5");
    expect(chart).toContain("$G$4:$G$5");
  });

  it("keeps a running total running", async () => {
    const rows = [
      ["Month", "Sales"],
      ["Jan", 10],
      ["Feb", 20],
      ["Mar", 30],
    ];
    const { bytes } = await create({
      sheets: [{ name: "S", data: rows, formulas: { Total: "=SUM(B$2:B2)" } }],
    });
    const { bytes: after } = await edit(
      bytes,
      { op: "append", rows: [["Apr", 40]] },
      { op: "insert", row: 3 },
      { op: "set", cell: "B3", value: 5 },
    );
    expect(["C2", "C3", "C4", "C6"].map((place) => valueAt(after, place))).toEqual([10, 15, 35, 105]);
    expect(formulaAt(after, "C6")).toBe("=SUM(B$2:B6)");
  });

  it("sorts by a column, and refuses when a formula reads another row", async () => {
    const { bytes } = await edit(sales, { op: "sort", sheet: "Sales", by: "Revenue", descending: true });
    expect(values(bytes, "B2", "B5", "E2", "B6")).toEqual([1510, 1200, 580, 5340]);
    const { bytes: linked } = await edit(sales, {
      op: "add_column",
      sheet: "Sales",
      name: "Change",
      formula: "=IFERROR(B2/B1-1,0)",
    });
    expect(await refusal(edit(linked, { op: "sort", sheet: "Sales", by: "Revenue" }))).toMatchObject({
      code: "invalid_op",
    });
  });
});

describe("values that depend on others", () => {
  it("are computed again before they sort or find rows", async () => {
    const change = { op: "set", sheet: "Sales", cell: "B2", value: 100 };
    const sorted = await edit(sales, change, { op: "sort", sheet: "Sales", by: "Margin" });
    expect(values(sorted.bytes, "E2", "E3", "E4", "E5")).toEqual([-700, 435, 490, 580]);
    const { bytes } = await edit(sales, change, { op: "delete", sheet: "Sales", where: { Margin: "<0" } });
    expect(values(bytes, "B2", "B4")).toEqual([1350, 1510]);
  });

  it("refuse to sort when Excel alone knows them", async () => {
    const add = { op: "add_column", sheet: "Sales", name: "Tag", formula: '=SEARCH("*",[Status])' };
    const refused = await refusal(edit(sales, add, { op: "sort", sheet: "Sales", by: "Tag" }));
    expect(refused.message).toContain("computed by Excel only");
  });

  it("sort by several columns, errors after the others", async () => {
    const { bytes } = await edit(sales, { op: "sort", sheet: "Sales", by: ["Status", "-Revenue"] });
    expect(values(bytes, "B2", "B3", "B4", "B5")).toEqual([1350, 1200, 1280, 1510]);
    const wrong = { op: "set", sheet: "Sales", cell: "B2", value: "=NA()" };
    const { bytes: last } = await edit(sales, wrong, { op: "sort", sheet: "Sales", by: "Revenue" });
    expect(values(last, "B2", "B5")).toEqual([1280, "#N/A"]);
  });
});

describe("what a table loses", () => {
  it("leaves #REF! in the formulas that read a deleted column, and names them", async () => {
    const { bytes, warnings } = await edit(sales, { op: "delete", sheet: "Sales", column: "Cost" });
    expect(formulaAt(bytes, "Sales!D2")).toBe("=Sales[[#This Row],[Revenue]]-#REF!");
    expect(partOf(bytes, "tables/table1")).toContain("-#REF!</calculatedColumnFormula>");
    expect(warnings).toEqual([expect.stringContaining("Cost"), expect.stringContaining("Sales!D2")]);
  });

  it("goes with its rows, header and total included", async () => {
    const { bytes, warnings } = await edit(sales, { op: "delete", sheet: "Sales", row: "1:6" });
    expect(formulaAt(bytes, "Summary!A4")).toBe("=SUM(#REF!)");
    expect(warnings.at(-1)).toContain("Summary!A4");
    expect((await refusal(edit(sales, { op: "delete", sheet: "Sales", row: 1 }))).fix).toContain('"1:6"');
  });

  it("changes a sheet again after all its rows were deleted", async () => {
    const { bytes } = await edit(sales, { op: "delete", sheet: "Sales", row: "1:6" });
    const { bytes: back } = await edit(bytes, { op: "set", sheet: "Sales", cell: "A1", value: "new" });
    expect(values(back, "A1", "A2")).toEqual(["new", null]);
  });

  it("has no total any more when its row is deleted", async () => {
    const table = partOf(
      (await edit(sales, { op: "delete", sheet: "Sales", row: 6 })).bytes,
      "tables/table1",
    );
    expect(table).toContain('ref="A1:E5"');
    expect(table).toContain('totalsRowShown="0"');
    expect(table).not.toMatch(/totalsRow(?:Count|Label|Function|Formula)/u);
  });

  it("keeps its filter on the same column", async () => {
    const data = Array.from({ length: 14 }, (_, i) => ({ a: i, b: i, c: i % 2 }));
    const file = OfficePackage.open((await create({ sheets: [{ name: "S", data }] })).bytes);
    const name = "xl/tables/table1.xml";
    const column = '<filterColumn colId="2"><filters><filter val="1"/></filters></filterColumn>';
    const text = file.text(name).replace(/(<autoFilter [^>]*)\/>/u, `$1>${column}</autoFilter>`);
    file.set(name, Buffer.from(text), file.contentType(name));
    const { bytes } = await edit(await file.write(), { op: "delete", column: "a" });
    expect(partOf(bytes, "tables/table1")).toContain('colId="1"');
  });
});

describe("columns", () => {
  it("names a header as a text, whatever is written there", async () => {
    const { bytes } = await edit(sales, { op: "set", sheet: "Sales", cell: "B1", value: 2026 });
    expect([valueAt(bytes, "Sales!B1"), formulaAt(bytes, "Sales!E2")]).toEqual([
      "2026",
      "=Sales[[#This Row],[2026]]-Sales[[#This Row],[Cost]]",
    ]);
    const { bytes: money } = await edit(sales, { op: "set", sheet: "Sales", cell: "B1", value: "Sales $'" });
    expect(formulaAt(money, "Sales!E2")).toContain("[Sales $'']");
    for (const value of ["=YEAR(TODAY())", "month"])
      await refusal(edit(sales, { op: "set", sheet: "Sales", cell: "B1", value }));
  });

  it("tells 'Margin' from 'Margin %', and refuses more values than rows", async () => {
    const formula = "=[Margin]/[Revenue]";
    const { bytes } = await edit(sales, { op: "add_column", sheet: "Sales", name: "Margin %", formula });
    expect(formulaAt(bytes, "Sales!F2")).toBe("=Sales[[#This Row],[Margin]]/Sales[[#This Row],[Revenue]]");
    const add = { op: "add_column", sheet: "Sales", name: "N" };
    expect((await refusal(edit(sales, { ...add, values: [1, 2, 3, 4, 5] }))).message).toContain("5 values");
    expect((await edit(sales, { ...add, values: [1, 2] })).warnings).toEqual([
      expect.stringContaining("the last ones are empty"),
    ]);
  });

  it("adds a computed column with its total, in the table itself", async () => {
    const op = { op: "add_column", sheet: "Sales", name: "Tax", formula: "=[Margin]*0.25" };
    const { bytes } = await edit(sales, op);
    expect(values(bytes, "F1", "F2", "F6")).toEqual(["Tax", 100, 476.25]);
    const table = partOf(bytes, "tables/table1");
    expect(table).toContain("<calculatedColumnFormula>");
    expect(table).toContain('ref="A1:F6"');
  });

  it("adds a column where it is asked, in the table and its formulas", async () => {
    const op = { op: "add_column", sheet: "Sales", name: "Tax", formula: "=[Margin]*0.25", after: "Cost" };
    const { bytes } = await edit(sales, op);
    expect(values(bytes, "C1", "D1", "E1", "D2", "F2", "D6")).toEqual([
      "Cost",
      "Tax",
      "Status",
      100,
      400,
      476.25,
    ]);
    const names = [...partOf(bytes, "tables/table1").matchAll(/<tableColumn [^>]*name="([^"]*)"/gu)];
    expect(names.map(([, name]) => name)).toEqual(["Month", "Revenue", "Cost", "Tax", "Status", "Margin"]);
    const { bytes: front } = await edit(sales, { ...op, after: undefined, before: "Month" });
    expect(values(front, "A1", "B1", "A2", "F2", "Summary!A4")).toEqual(["Tax", "Month", 100, 400, 5340]);
  });

  it("inserts and deletes columns", async () => {
    const { bytes } = await edit(sales, { op: "insert", sheet: "Sales", column: "C" });
    expect(values(bytes, "D2", "F2", "Summary!A4")).toEqual([800, 400, 5340]);
    const { bytes: without } = await edit(sales, { op: "delete", sheet: "Sales", column: "Status" });
    expect(values(without, "D1", "D2")).toEqual(["Margin", 400]);
  });

  it("renames a header with the formulas that name it", async () => {
    const { bytes } = await edit(sales, { op: "set", sheet: "Sales", cell: "B1", value: "Turnover" });
    expect(formulaAt(bytes, "Sales!E2")).toContain("[Turnover]");
    expect(values(bytes, "Summary!A4")).toEqual([5340]);
  });
});

describe("sheets", () => {
  it("renames, adds and deletes them", async () => {
    const { bytes } = await edit(
      sales,
      { op: "rename_sheet", sheet: "Sales", name: "2026 sales" },
      {
        op: "add_sheet",
        name: "By status",
        pivot: { from: "2026 sales", rows: "Status", values: { Revenue: "sum" } },
      },
    );
    const book = Workbook.open(bytes);
    expect(book.sheets.map((s) => s.name)).toEqual(["Summary", "2026 sales", "By status"]);
    expect(values(bytes, "Summary!A4")).toEqual([5340]);
    expect(await refusal(edit(bytes, { op: "delete_sheet", sheet: "2026 sales" }))).toMatchObject({
      code: "invalid_op",
    });
    const { bytes: fewer } = await edit(bytes, { op: "delete_sheet", sheet: "Summary" });
    expect(Workbook.open(fewer).sheets.map((s) => s.name)).toEqual(["2026 sales", "By status"]);
  });
});

describe("what is added", () => {
  it("keeps as a text what a file of data starts with '='", async () => {
    const { bytes } = await create({ sheets: [{ name: "S", data: [{ N: "a", V: "b" }] }] });
    const files = { "more.csv": Buffer.from("N;V\nx;=1+1\n") };
    const ops = [{ op: "append", source: "more.csv" }];
    const made = await editWorkbook(bytes, { ops }, contextOf(files), new Notes());
    expect([formulaAt(made.bytes, "B3"), valueAt(made.bytes, "B3")]).toEqual([null, "=1+1"]);
  });

  it("gives a table another name than those defined in the workbook", async () => {
    const file = OfficePackage.open(sales);
    const names =
      '<definedNames><definedName name="Budget">Sales!$B$2</definedName></definedNames></workbook>';
    const main = file.text("xl/workbook.xml").replace("</workbook>", names);
    file.set("xl/workbook.xml", Buffer.from(main), file.contentType("xl/workbook.xml"));
    const { bytes } = await edit(await file.write(), { op: "add_sheet", name: "Budget", data: [{ a: 1 }] });
    expect(Workbook.open(bytes).tables.map((t) => t.name)).toEqual(["Sales", "Budget_2"]);
  });
});

describe("sheets read by others", () => {
  it("rename both ends of a range of sheets, and refuse to lose one", async () => {
    const data = [["a"], [1]];
    const { bytes } = await create({ sheets: ["Jan", "Feb", "Sum"].map((name) => ({ name, data })) });
    const { bytes: renamed } = await edit(
      bytes,
      { op: "set", sheet: "Sum", cell: "D2", value: "=SUM(Jan:Feb!A2)" },
      { op: "rename_sheet", sheet: "Feb", name: "March" },
    );
    expect(formulaAt(renamed, "Sum!D2")).toBe("=SUM('Jan:March'!A2)");
    expect((await refusal(edit(renamed, { op: "delete_sheet", sheet: "Jan" }))).message).toContain("Sum");
  });

  it("are deleted with their own chart", async () => {
    const data = [{ Month: "Jan", Revenue: 5 }];
    const charts = [{ type: "bar", x: "Month", y: "Revenue" }];
    const sheets = [
      { name: "A", data, charts },
      { name: "B", data },
    ];
    const { bytes } = await edit((await create({ sheets })).bytes, { op: "delete_sheet", sheet: "A" });
    expect(Workbook.open(bytes).sheets.map((s) => s.name)).toEqual(["B"]);
  });

  it("are followed by the source of a pivot table", async () => {
    const file = OfficePackage.open(sales);
    const name = "xl/pivotCache/pivotCacheDefinition1.xml";
    const source = x(
      "cacheSource",
      { type: "worksheet" },
      x("worksheetSource", { ref: "A1:E5", sheet: "Sales" }),
    );
    file.set(name, x("pivotCacheDefinition", null, source), "application/xml");
    file.relate("xl/workbook.xml", "pivotCacheDefinition", name);
    const { bytes } = await edit(
      await file.write(),
      { op: "insert", sheet: "Sales", row: 1 },
      { op: "rename_sheet", sheet: "Sales", name: "Ventes" },
    );
    expect(OfficePackage.open(bytes).text(name)).toContain('ref="A2:E6" sheet="Ventes"');
  });
});

describe("what was not asked", () => {
  it("keeps in their namespace the parts written with a prefix", async () => {
    const file = OfficePackage.open((await create(SALES)).bytes);
    for (const name of ["xl/workbook.xml", "xl/styles.xml"]) {
      const text = file.text(name).replace(/<(\/?)([a-zA-Z]+)(?=[ >/])/gu, "<$1x:$2");
      file.set(name, Buffer.from(text.replace('xmlns="', 'xmlns:x="')), file.contentType(name));
    }
    const { bytes } = await edit(await file.write(), { op: "set", sheet: "Sales", cell: "B2", value: 5 });
    for (const name of ["xl/workbook.xml", "xl/styles.xml"])
      expect(OfficePackage.open(bytes).text(name)).toMatch(/<\w+ [^>]*xmlns="[^"]*spreadsheetml[^"]*"/u);
  });

  it("leaves unknown parts and untouched sheets byte for byte", async () => {
    const file = OfficePackage.open(sales);
    const secret = new Uint8Array([1, 2, 3, 250]);
    file.set("customXml/item9.bin", secret, "application/octet-stream");
    file.relate("xl/workbook.xml", "customXml", "customXml/item9.bin");
    const { bytes } = await edit(await file.write(), {
      op: "set",
      sheet: "Sales",
      cell: "H9",
      value: "note",
    });
    const [before, after] = [OfficePackage.open(sales), OfficePackage.open(bytes)];
    expect([...after.data("customXml/item9.bin")]).toEqual([...secret]);
    for (const part of [
      "xl/styles.xml",
      "xl/theme/theme1.xml",
      "xl/worksheets/sheet1.xml",
      "xl/charts/chart1.xml",
    ])
      expect(Buffer.from(after.data(part)).equals(Buffer.from(before.data(part)))).toBe(true);
  });

  it("reads a sheet written with a namespace prefix, shared formulas included", async () => {
    const file = OfficePackage.open(
      (
        await create({
          sheets: [
            {
              name: "S",
              data: [
                ["a", "b"],
                [1, null],
                [2, null],
                [3, null],
              ],
            },
          ],
        })
      ).bytes,
    );
    const sheet = file.edit("xl/worksheets/sheet1.xml");
    const data = sheet.children.find((c) => typeof c !== "string" && c.name === "sheetData");
    if (data === undefined || typeof data === "string") throw new Error("no data");
    const cell = (r: string, ...children: Parameters<typeof x>[2][]) => x("c", { r }, ...children);
    data.children = [
      x(
        "row",
        { r: 2 },
        cell("A2", x("v", null, "1")),
        cell("B2", x("f", { t: "shared", ref: "B2:B4", si: 0 }, "A2*10"), x("v", null, "10")),
      ),
      x(
        "row",
        { r: 3 },
        cell("A3", x("v", null, "2")),
        cell("B3", x("f", { t: "shared", si: 0 }), x("v", null, "20")),
      ),
      x(
        "row",
        { r: 4 },
        cell("A4", x("v", null, "3")),
        cell("B4", x("f", { t: "shared", si: 0 }), x("v", null, "30")),
      ),
    ];
    const plain = await file.write();
    const prefixed = OfficePackage.open(plain);
    const text = prefixed
      .text("xl/worksheets/sheet1.xml")
      .replace(/<(\/?)([a-zA-Z]+)(?=[\s/>])/gu, "<$1x:$2")
      .replace("xmlns=", "xmlns:x=");
    prefixed.set("xl/worksheets/sheet1.xml", new TextEncoder().encode(text));
    for (const bytes of [plain, await prefixed.write()]) {
      const { bytes: edited } = await edit(bytes, { op: "set", cell: "A4", value: 7 });
      expect(["B2", "B3", "B4"].map((place) => valueAt(edited, place))).toEqual([10, 20, 70]);
      expect(formulaAt(edited, "B4")).toBe("=A4*10");
    }
  });
});

describe("workbooks made elsewhere", () => {
  const PART = "xl/worksheets/sheet1.xml";
  /** A workbook whose only sheet has this content. */
  async function made(content: string, book = ""): Promise<Uint8Array> {
    const file = OfficePackage.open(
      (await create({ sheets: [{ name: "Data", data: [["a"], ["b"]] }] })).bytes,
    );
    for (const { id } of file.relations(PART)) file.unrelate(PART, id);
    file.delete("xl/tables/table1.xml");
    const xmlns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
    file.set(PART, Buffer.from(`<worksheet xmlns="${xmlns}">${content}</worksheet>`), file.contentType(PART));
    if (book) {
      const main = file.text("xl/workbook.xml").replace("<bookViews", `${book}<bookViews`);
      file.set("xl/workbook.xml", Buffer.from(main), file.contentType("xl/workbook.xml"));
    }
    return file.write();
  }
  const cell = (place: string, value: string | number): string =>
    typeof value === "number"
      ? `<c r="${place}"><v>${value}</v></c>`
      : value.startsWith("=")
        ? `<c r="${place}"><f>${value.slice(1)}</f></c>`
        : `<c r="${place}" t="inlineStr"><is><t>${value}</t></is></c>`;
  const rowsOf = (...rows: (string | number | null)[][]): string =>
    `<sheetData>${rows
      .map((row, r) => {
        const cells = row.map((v, c) => (v === null ? "" : cell(`${"ABCDE"[c] ?? ""}${r + 1}`, v)));
        return `<row r="${r + 1}">${cells.join("")}</row>`;
      })
      .join("")}</sheetData>`;

  it("keeps the formulas several rows share when one of them changes", async () => {
    const shared = `<sheetData>${[1, 2, 3]
      .map((r) => {
        const f = r === 1 ? '<f t="shared" ref="B1:B3" si="0">A1*10</f>' : '<f t="shared" si="0"/>';
        return `<row r="${r}"><c r="A${r}"><v>${r}</v></c><c r="B${r}">${f}<v>${r * 10}</v></c></row>`;
      })
      .join("")}</sheetData>`;
    const { bytes } = await edit(await made(shared), { op: "set", cell: "D1", value: "note" });
    expect(["B1", "B2", "B3"].map((place) => formulaAt(bytes, place))).toEqual([
      "=A1*10",
      "=A2*10",
      "=A3*10",
    ]);
    expect(OfficePackage.open(bytes).text(PART)).not.toContain("shared");
  });

  it("sorts whole rows, columns with a year or nothing for a title included", async () => {
    const rows = rowsOf(["Region", "Country", 2025, null], ["South", "IT", 1, "s"], ["East", "PL", 3, "e"]);
    const { bytes } = await edit(await made(rows), { op: "sort", by: "Region" });
    expect(["A2", "B2", "C2", "D2"].map((place) => valueAt(bytes, place))).toEqual(["East", "PL", 3, "e"]);
  });

  it("keeps in the sheet the ranges that reach its edge", async () => {
    const rule = '<cfRule type="containsBlanks" priority="1"><formula>LEN(A1)=0</formula></cfRule>';
    const content = `${rowsOf(["n", "v"], ["a", 1], [null, "=SUM(B1:B1048576)"])}<conditionalFormatting sqref="A1:A1048576">${rule}</conditionalFormatting>`;
    const { bytes } = await edit(await made(content), { op: "insert", row: 2 });
    expect(formulaAt(bytes, "B4")).toBe("=SUM(B1:B1048576)");
    expect(OfficePackage.open(bytes).text(PART)).toContain('sqref="A1:A1048576"');
  });

  it("refuses to sort merged rows", async () => {
    const merged = `${rowsOf(["a", "b"], ["x", 1], ["y", 2])}<mergeCells count="1"><mergeCell ref="A2:A3"/></mergeCells>`;
    expect((await refusal(edit(await made(merged), { op: "sort", by: "b" }))).message).toContain("merged");
  });

  it("takes the links along when it sorts", async () => {
    const links = `${rowsOf(["a", "b"], ["z", 1], ["y", 2])}<hyperlinks><hyperlink ref="A2" location="z"/></hyperlinks>`;
    const { bytes } = await edit(await made(links), { op: "sort", by: "a" });
    expect(OfficePackage.open(bytes).text(PART)).toContain('<hyperlink ref="A3" location="z"/>');
  });

  it("refuses to change days counted from 1904", async () => {
    const old = await made(rowsOf(["a", "b"], ["x", 1]), '<workbookPr date1904="1"/>');
    expect((await refusal(edit(old, { op: "set", cell: "A2", value: "z" }))).message).toContain("1904");
  });
});

describe("refusals", () => {
  it.each([
    ["an unknown operation", { op: "explode" }, "unknown_op"],
    ["a missing sheet", { op: "set", sheet: "Nowhere", cell: "A1", value: 1 }, "bad_sheet"],
    ["a missing column", { op: "sort", sheet: "Sales", by: "Weight" }, "bad_column"],
    ["a text that is nowhere", { op: "replace", find: "zebra", replace: "x" }, "not_found"],
  ])("explains %s", async (_, op, code) => {
    const refused = await refusal(edit(sales, op));
    expect(refused).toMatchObject({ code });
    expect(refused.fix).toBeTruthy();
  });
});

it("takes away the chart that only showed the column that is deleted", async () => {
  const data = [
    { M: "Jan", A: 1, B: 2 },
    { M: "Feb", A: 2, B: 3 },
  ];
  const charts = [
    { type: "scatter", x: "B", y: "A" },
    { type: "bar", x: "M", y: "B" },
  ];
  const { bytes } = await create({ sheets: [{ name: "S", data, charts }] });
  const { bytes: after, warnings } = await edit(bytes, { op: "delete_column", sheet: "S", column: "A" });
  const file = OfficePackage.open(after);
  const left = file.names().filter((name) => /charts\/chart\d+\.xml$/u.test(name));
  expect(left).toHaveLength(1);
  expect(file.text(left[0] ?? "")).not.toContain("#REF!");
  expect(file.text("xl/drawings/drawing1.xml").match(/<c:chart /gu)).toHaveLength(1);
  expect(warnings).toEqual([expect.stringContaining("no longer show A")]);
});

it("takes out of a chart the column that is deleted, and leaves the others in it", async () => {
  const data = [{ M: "Jan", A: 1, B: 2 }];
  const charts = [{ type: "area", x: "M", y: ["A", "B"] }];
  const { bytes } = await create({ sheets: [{ name: "S", data, charts }] });
  const { bytes: after, warnings } = await edit(bytes, { op: "delete", sheet: "S", column: "A" });
  const chart = partOf(after, "charts/chart1");
  expect(chart).not.toContain("#REF!");
  expect(chart.match(/<c:ser>/gu)).toHaveLength(2);
  expect(chart).toContain('<c:legendEntry><c:idx val="0"/>');
  expect(warnings).toEqual([expect.stringContaining("no longer show A")]);
});
