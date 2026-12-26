// SPDX-License-Identifier: MIT
/** packages/office/test/slides/meaning.test.ts — what a deck says is what was meant: signs and numbers of its points, links, levels, the unit and the numbers of its charts. */
import { describe, expect, it } from "vitest";

import type { Fields } from "../../src/input/fields";
import { OfficePackage } from "../../src/ooxml/package";
import { Workbook } from "../../src/sheets/workbook";
import { refusal } from "../sheets/tools";
import { altered, create, edit, partsIn, slideAt } from "./tools";

const deckOf = (...slides: Fields[]) => create({ lang: "fr", slides });
const xmlOf = (bytes: Uint8Array, part = "ppt/slides/slide1.xml"): string =>
  OfficePackage.open(bytes).text(part);
const pointsOf = (bytes: Uint8Array, slide = 1): string[] | undefined =>
  slideAt(bytes, slide).shapes[1]?.text?.split("\n");

describe("the points of a slide", () => {
  it("keep the sign of an amount and the years they start with", async () => {
    const { bytes } = await deckOf(
      { title: "A", bullets: ["+ 8 % de ventes", "- 12 % de charges", "– 5 points"] },
      { title: "B", bullets: ["2026. Une année record", "2025) Une année moyenne"] },
      { title: "C", bullets: ["1. Lire", "2. Signer"] },
      { title: "D", text: "- Un\n- Deux" },
      { title: "E", bullets: ["Résultats :", "- 12 % de coûts", "- 8 % de délais"] },
    );
    expect(pointsOf(bytes)?.map((point) => point.replaceAll("\u00a0", " "))).toEqual([
      "+ 8 % de ventes",
      "- 12 % de charges",
      "– 5 points",
    ]);
    expect(pointsOf(bytes, 2)).toEqual(["2026. Une année record", "2025) Une année moyenne"]);
    expect(pointsOf(bytes, 3)).toEqual(["Lire", "Signer"]);
    expect(pointsOf(bytes, 4)).toEqual(["Un", "Deux"]);
    expect(pointsOf(bytes, 5)).toEqual(["Résultats :", "- 12 % de coûts", "- 8 % de délais"]);
  });

  it("lose the dash they share, and keep the years that go down", async () => {
    const { bytes } = await deckOf(
      { title: "A", bullets: ["- Un", "- 2 sites ouverts"] },
      { title: "B", text: "Ventes :\n- 12 sites\n- 3 pays" },
    );
    expect(pointsOf(bytes)).toEqual(["Un", "2 sites ouverts"]);
    expect(slideAt(bytes, 2).shapes[1]?.text).not.toContain("-");
    const years = ["2026. Une année record", "2025. Une année moyenne"];
    const outline = await create({ lang: "fr", markdown: `## Bilan\n\n${years.join("\n")}` });
    expect(pointsOf(outline.bytes)).toEqual(years);
  });

  it("stand further in at each level", async () => {
    const bullets = ["Un", "  Sous", "    Plus bas"];
    const { bytes } = await deckOf({ title: "A", kpis: [{ value: "12", label: "Sites" }], bullets });
    const lefts = [...xmlOf(bytes).matchAll(/<a:pPr[^>]*marL="(\d+)" indent="-228600"/gu)];
    expect(lefts.map(([, left]) => Number(left))).toEqual([228_600, 469_900, 711_200]);
  });

  it("are asked for an agenda that has none", async () => {
    expect(await refusal(deckOf({ layout: "agenda", title: "Ordre du jour" }))).toMatchObject({
      message: expect.stringContaining("items") as string,
    });
  });
});

it("writes a link after the typeface of its words", async () => {
  const kpis = [{ value: "[18 M€](https://example.org)", label: "CA" }];
  expect(xmlOf((await deckOf({ title: "A", kpis })).bytes)).toMatch(
    /<a:latin [^>]*\/>(?:<a:(?:ea|cs|sym) [^>]*\/>)*<a:hlinkClick/u,
  );
});

it("draws the chart an outline gives by its values", async () => {
  const chart = "```chart bar\n,Q1,Q2\n2025,10,20\n2026,12,25\n```";
  const { bytes } = await create({ lang: "en", markdown: `# Deck\n\n## Sales\n\n${chart}` });
  expect(slideAt(bytes, 2).shapes.at(-1)?.series).toEqual([
    { name: "Q1", values: [10, 12] },
    { name: "Q2", values: [20, 25] },
  ]);
});

describe("a chart that gets other values", () => {
  const CHART = "ppt/charts/chart1.xml";
  const given = (values: number[], unit?: string): Fields => ({
    x: values.map((_, i) => `T${i + 1}`),
    series: { CA: values },
    ...(unit ? { unit } : {}),
  });
  const changed = async (bytes: Uint8Array, chart: Fields) => {
    const made = await edit(bytes, { op: "set", slide: 1, shape: "chart", chart });
    const [part = ""] = partsIn(made.bytes, "ppt/charts/chart");
    return { ...made, xml: xmlOf(made.bytes, part), said: JSON.stringify(slideAt(made.bytes, 1)) };
  };

  it("says its new unit, with the decimals they need", async () => {
    const { bytes } = await deckOf({ title: "Ventes", chart: { type: "bar", ...given([10, 12], "k€") } });
    const { xml, said } = await changed(bytes, given([1.25, 1.6], "M€"));
    expect(said).toContain("En M€");
    expect(said).not.toContain("k€");
    expect(xml).toContain('#,##0.00"');
  });

  const codesIn = (xml: string): string =>
    [...xml.matchAll(/formatCode="([^"]*)"/gu)].map(([, code]) => code).join(" ");

  it.each([
    ["k€", "€"],
    ["€", "$"],
    ["km", "m"],
    ["kg", "t"],
    ["MWh", "kWh"],
    ["Mio. €", "tCO2e"],
  ])("no longer says the unit it had: %s, then %s", async (old, unit) => {
    const chart = { type: "bar", title: "Suivi", ...given([10, 12], old) };
    const { bytes } = await deckOf({ title: "Point", chart });
    const { xml, said } = await changed(bytes, given([11, 13], unit));
    const shown = `${said} ${codesIn(xml)}`;
    expect(shown).toMatch(new RegExp(`[\\s(]${unit.replace("$", "\\$")}[)&"]`, "u"));
    expect(shown).not.toMatch(new RegExp(`[\\s(]${old}[)&"]`, "u"));
  });

  it("reads its new unit in the name of its series, and keeps no share of something for another title", async () => {
    const { bytes } = await deckOf({ title: "Point", chart: { type: "bar", ...given([10, 12], "k€") } });
    const named = await changed(bytes, { x: ["T1", "T2"], series: { "Conso (kWh)": [13, 15] } });
    expect([named.said.includes("En kWh"), named.said.includes("k€")]).toEqual([true, false]);
    const share = { type: "bar", ...given([10, 12], "% du CA") };
    const alone = await deckOf({ title: "Point", chart: share });
    expect((await changed(alone.bytes, given([11, 13], "€"))).said).not.toContain("% du CA");
    const titled = await deckOf({ title: "Point", chart: { ...share, title: "Répartition" } });
    const { said } = await changed(titled.bytes, { ...given([130, 150]), title: "Effectif" });
    expect([said.includes("Effectif"), said.includes("% du CA")]).toEqual([true, false]);
  });

  it("reads its new unit in the values, and in a title only what is one", async () => {
    const valued = (...CA: string[]): Fields => ({ x: ["T1", "T2"], series: { CA } });
    const { bytes } = await deckOf({ title: "Ventes", chart: { type: "bar", ...valued("10 k€", "12 k€") } });
    expect((await changed(bytes, valued("20 M€", "22 M€"))).said).toContain("En M€");
    const title = "In line with the plan";
    const plan = await create({
      lang: "en",
      slides: [{ title: "Sales", chart: { type: "bar", title, ...valued("€10", "€12") } }],
    });
    expect((await changed(plan.bytes, valued("£11", "£13"))).said).toContain(title);
    const point = "En % du CA, la marge recule";
    const share = await deckOf({ title: "Point", chart: { type: "bar", title: point, ...given([10, 12]) } });
    expect((await changed(share.bytes, given([11, 13], "k€"))).said).toContain(point);
  });

  it("keeps the language of its numbers under other decimals", async () => {
    const { bytes } = await create({
      lang: "es",
      slides: [{ title: "Ventas", chart: { type: "bar", ...given([10, 12]) } }],
    });
    expect(codesIn((await changed(bytes, given([10.5, 12]))).xml)).toContain("[$-C0A]#,##0.0");
  });

  it("shows their decimals in the format of another program, on its axis too", async () => {
    const { bytes } = await create({
      lang: "en",
      slides: [{ title: "Sales", chart: { type: "line", ...given([10, 12]) } }],
    });
    const { xml } = await changed(bytes, given([0.25, 0.75]));
    expect(xml).toContain('<c:numFmt formatCode="#,##0.00"');
    expect(/<c:valAx>.*?<c:numFmt formatCode="([^"]*)"/su.exec(xml)?.[1]).toBe("#,##0.00");
  });

  it("labels again the parts of a stack that are no longer thin", async () => {
    const stack = { type: "stacked_bar", x: ["T1", "T2"], series: { A: [100, 100], B: [2, 90] } };
    const { bytes } = await deckOf({ title: "Ventes", chart: stack });
    const hidden = /<c:dLbl><c:idx val="\d"\/><c:delete val="1"\/>/u;
    expect(xmlOf(bytes, CHART)).toMatch(hidden);
    const { x, series } = { ...stack, series: { ...stack.series, B: [80, 90] } };
    expect((await changed(bytes, { x, series })).xml).not.toMatch(hidden);
  });

  it("follows its series along the rows they are in", async () => {
    const chart = { type: "bar", x: ["Q1", "Q2"], series: { A: [10, 12], B: [20, 22] } };
    const { bytes } = await deckOf({ title: "T", chart });
    const rows: Readonly<Record<string, string>> = {
      "$A$2:$A$3": "$B$1:$C$1",
      $B$1: "$A$2",
      "$B$2:$B$3": "$B$2:$C$2",
      $C$1: "$A$3",
      "$C$2:$C$3": "$B$3:$C$3",
    };
    const turned = await altered(bytes, CHART, (xml) =>
      xml.replace(/(<c:f>Data!)([^<]*)/gu, (_, sheet: string, cells: string) => sheet + (rows[cells] ?? "")),
    );
    const made = await changed(turned, { x: ["Q1", "Q2", "Q3"], series: { A: [1, 2, 3], B: [7, 8, 9] } });
    expect(made.xml).toContain("Data!$B$3:$D$3");
    const [data = ""] = partsIn(made.bytes, "ppt/embeddings/");
    const book = Workbook.open(OfficePackage.open(made.bytes).data(data));
    const cells = book.cells(book.sheet(1));
    expect([2, 3, 4].map((column) => cells.value(3, column))).toEqual([7, 8, 9]);
  });
});
