// SPDX-License-Identifier: MIT
/** packages/office/test/sheets/formulas.test.ts — 367 formulas against the results LibreOffice 25.2 gives for the same cells ("checked"), and those where it departs from Excel, or does not know the function ("excel"). */
import { readFileSync } from "node:fs";

import { beforeAll, describe, expect, it } from "vitest";

import { CellError } from "../../src/sheets/formulas/values";
import { Workbook } from "../../src/sheets/workbook";
import type { SheetCells } from "../../src/sheets/cells/cells";
import { create, edit, formulaAt, refusal, valueAt } from "./tools";

type Cell = string | number | boolean | null;
interface Golden<Result> {
  data: Cell[][];
  checked: [formula: string, result: Result][];
  excel: [formula: string, result: Result][];
}
const golden = JSON.parse(readFileSync(new URL("./formulas.golden.json", import.meta.url), "utf8")) as {
  single: Golden<Cell>;
  arrays: Golden<Cell[][]>;
};

const plain = (value: unknown): unknown => (value instanceof CellError ? value.code : value);
const isSame = (found: unknown, wanted: Cell): boolean =>
  typeof found === "number" && typeof wanted === "number"
    ? Math.abs(found - wanted) <= 1e-9 * Math.max(1, Math.abs(wanted))
    : found === wanted;
/** Letters of the columns, from A. */
const letters = (column: number): string =>
  column > 26
    ? letters(Math.floor((column - 1) / 26)) + letters(((column - 1) % 26) + 1)
    : String.fromCharCode(64 + column);

/** Writes the formulas beside the data, each in a cell of its own, and gives back the sheet computed. */
async function computed(
  { data, checked, excel }: Golden<unknown>,
  place: (index: number) => string,
): Promise<SheetCells> {
  const { bytes } = await create({ lang: "en", sheets: [{ name: "Sales", data }] });
  const formulas = [...checked, ...excel].map(([formula]) => formula);
  const { bytes: edited } = await edit(
    bytes,
    // A text made of digits, among numbers.
    ...(data[2]?.[14] === "12" ? [{ op: "set", cell: "O3", value: "'12" }] : []),
    ...formulas.map((formula, i) => ({ op: "set", cell: place(i), value: `=${formula}` })),
  );
  const book = Workbook.open(edited);
  return book.cells(book.sheet("Sales"));
}

describe("formulas that give one value", () => {
  const { single } = golden;
  let cells: SheetCells;
  beforeAll(async () => {
    cells = await computed(single, (i) => `AA${i + 1}`);
  });
  const differences = (list: Golden<Cell>["checked"], from: number): string[] =>
    list.flatMap(([formula, wanted], i) => {
      const found = plain(cells.value(from + i, 27));
      return isSame(found, wanted) ? [] : [`${formula} = ${String(found)}, not ${String(wanted)}`];
    });

  it("agree with LibreOffice", () => {
    expect(single.checked).toHaveLength(314);
    expect(differences(single.checked, 1)).toEqual([]);
  });
  it("follow Excel where LibreOffice departs from it", () => {
    expect(differences(single.excel, single.checked.length + 1)).toEqual([]);
  });
});

describe("formulas that work cell by cell", () => {
  const { arrays } = golden;
  let cells: SheetCells;
  beforeAll(async () => {
    cells = await computed(arrays, (i) => `${letters(6 + i * 4)}2`);
  });
  it("fill the cells their result takes", () => {
    const all = [...arrays.checked, ...arrays.excel];
    const differences = all.flatMap(([formula, wanted], i) => {
      const found = wanted.map((row, r) => row.map((_, c) => plain(cells.value(2 + r, 6 + i * 4 + c))));
      const isEqual = wanted.every((row, r) => row.every((v, c) => isSame(found[r]?.[c], v)));
      const after = plain(cells.value(2 + wanted.length, 6 + i * 4));
      return isEqual && after === null
        ? []
        : [`${formula} = ${JSON.stringify(found)}, then ${String(after)}`];
    });
    expect(all).toHaveLength(38);
    expect(differences).toEqual([]);
  });
});

describe("formulas as Excel reads and computes them", () => {
  let bytes: Uint8Array;
  beforeAll(async () => {
    const data = [
      ["N", "Day", "Text", "Zero", "Empty"],
      [5, "2026-01-15", "abc", 0, null],
      [7, "2026-02-20", "What?", 0, null],
      [12, "2026-03-31", "What1", 3, null],
      [-3, "2026-04-30", "x*y", 4, null],
    ];
    ({ bytes } = await create({ lang: "en", sheets: [{ name: "S", data }] }));
  });
  const set = (value: string): ReturnType<typeof edit> => edit(bytes, { op: "set", cell: "H2", value });

  it.each([
    ["=LOG(D2)", "#NUM!"],
    ["=SLN(1000,0,D2)", "#DIV/0!"],
    ["=EFFECT(0.05,D2)", "#NUM!"],
    ["=0^0", "#NUM!"],
    ["=PRODUCT(E2:E5)", 0],
    ['=LEFT("abc",-1)', "#VALUE!"],
    ["=CEILING(5,-2)", "#NUM!"],
    ['=TRIM("a"&CHAR(160))', "a\u00a0"],
    ['=COUNTIF(B2:B5,">=2026-02-01")', 3],
    ["=COUNTIF(A2:E5,E2)", 2],
    ['=YEAR("2026-03-15")', 2026],
    ['="É"<"F"', true],
    ["=WEEKDAY(B2,12)", 3],
    ["=WEEKDAY(B2,9)", "#NUM!"],
    ["=VLOOKUP(6,A2:C5,3,)", "#N/A"],
    ['=XLOOKUP("What?",C2:C5,A2:A5)', 7],
    ['=XMATCH("x*",C2:C5)', "#N/A"],
    ["=SUMPRODUCT((MOD(ROW(A2:A5),2)=0)*A2:A5)", 17],
    ["=SUM(ROW(A2:A5))", 14],
    ["=S[[#Totals],[N]]", "#REF!"],
    ['=SUBSTITUTE("a-b","-","$$")', "a$$b"],
    ['=TEXT(0.6042,"h:mm AM/PM")', "2:30 PM"],
    ['=TEXT(1.5,"[h]:mm")', "36:00"],
    ['=TEXT(1234567,"0.0,,")', "1.2"],
    ['=TEXT(0,"0;-0;""-""")', "-"],
    ['=TEXT(5,"General")', "5"],
    ['=TEXT(1E15,"mmm")', "#VALUE!"],
  ])("%s gives %s", async (formula, wanted) => {
    expect(valueAt((await set(formula)).bytes, "H2")).toBe(wanted);
  });

  it.each([
    '=VALUE("1,200")',
    '=DATEDIF(B2,B4,"MD")',
    '=SEARCH("w*t",C3)',
    '=TEXT(12345,"0.00E+00")',
    '=TEXT(5,"000-00")',
    "=A2:A5 B2:B5",
  ])("%s is left to Excel, not guessed", async (formula) => {
    const made = await set(formula);
    expect(valueAt(made.bytes, "H2")).toBeNull();
    expect(made.answer["left_to_excel"]).toContain("1 formula(s)");
  });

  it("does not take a text made of digits for a number it compares", async () => {
    const made = await edit(
      bytes,
      { op: "set", cell: "A2", value: "'5" },
      { op: "set", cell: "H2", value: '=COUNTIF(A2:A5,">1")' },
      { op: "set", cell: "H3", value: "=COUNTIF(A2:A5,5)" },
    );
    expect([valueAt(made.bytes, "H2"), valueAt(made.bytes, "H3")]).toEqual([null, 1]);
  });

  it.each([
    ["=IF(A2!=0,1,2)", "=IF(A2<>0,1,2)"],
    ["=IF(A2==5,'ok',“no”)", '=IF(A2=5,"ok","no")'],
    ["=A2≥5", "=A2>=5"],
    ["=SI(A2>0;VRAI;FAUX)", "=IF(A2>0,TRUE,FALSE)"],
    ["=SUM({1;2};A2)", "=SUM({1;2},A2)"],
    ["=LET(x,A2,x*2)", "=_xlfn.LET(_xlpm.x,A2,_xlpm.x*2)"],
    ["=LAMBDA(x,x*2)(A2)", "=_xlfn.LAMBDA(_xlpm.x,_xlpm.x*2)(A2)"],
  ])("%s is stored as %s", async (formula, stored) => {
    const made = await set(formula);
    expect(formulaAt(made.bytes, "H2")).toBe(stored);
    expect(made.warnings).toEqual([]);
  });

  it.each([
    ["=A2*1,2", "outside a function"],
    ["=A2>0 && A3>0", "uses &&"],
    ["=A2+*3", "nothing before '*'"],
    ["=IF(A2>0 1,2)", "no operator before 1"],
    ["=SUM(A2:A5", "not closed"],
    ["=SUM(A2:A5)/", "stops before its end"],
    ['="abc', "does not read"],
    ["=ROUND(A2)", "which takes 2"],
    ["=[Book2.xlsx]S!A1", "another workbook"],
  ])("%s is refused: %s", async (formula, reason) => {
    expect(await refusal(set(formula))).toMatchObject({
      code: "bad_formula",
      message: expect.stringContaining(reason) as string,
    });
  });

  it("warns of a name nothing defines", async () => {
    expect((await set("=Total*2")).warnings).toEqual([expect.stringContaining("'Total' is no name")]);
  });

  it("stops computing what takes too long, and leaves it to Excel", async () => {
    const data = Array.from({ length: 6000 }, (_, i) => ({ Id: i, V: i % 97 }));
    const formulas = { X: "=SUMPRODUCT(([V]=[@V])*[Id])" };
    const { answer } = await create({ sheets: [{ name: "Long", data, formulas }] });
    expect(answer["left_to_excel"]).toMatch(/^\d+ formula/u);
  });
});
