// SPDX-License-Identifier: MIT
/** packages/office/test/slides/edit.test.ts — changes to an existing deck: numbers are those before the call, looks are kept, parts follow their slide, refusals are named. */
import { beforeAll, describe, expect, it } from "vitest";

import type { Fields } from "../../src/input/fields";
import { OfficePackage } from "../../src/ooxml/package";
import { readDeck } from "../../src/slides/read";
import { Workbook } from "../../src/sheets/workbook";
import { refusal } from "../sheets/tools";
import { altered, BAR, BROKEN, create, edit, FLOWS, partsIn, REVIEW, slideAt, titlesOf } from "./tools";

let deck: Uint8Array;
beforeAll(async () => {
  deck = (await create(REVIEW)).bytes;
});
const xmlOf = (bytes: Uint8Array, slide: number): string =>
  OfficePackage.open(bytes).text(`ppt/slides/slide${slide}.xml`);

describe("texts of a deck", () => {
  it("are replaced wherever they are: slides, tables, notes, charts and the data behind them", async () => {
    const { bytes, answer } = await edit(deck, { op: "replace", find: "2025", replace: "2024" });
    expect(answer["done"]).toEqual(["'2025' replaced 1 time(s)"]);
    expect(slideAt(bytes, 3).shapes.at(-1)?.series).toMatchObject([{ name: "2024" }, { name: "2026" }]);
    const [data = ""] = partsIn(bytes, "ppt/embeddings/");
    const book = Workbook.open(OfficePackage.open(bytes).data(data));
    expect(book.cells(book.sheet(1)).value(1, 2)).toBe("2024");
    const thanks = await edit(deck, { op: "replace", find: "the team", replace: "**everyone**" });
    expect(slideAt(thanks.bytes, 2).notes).toBe("Thank **everyone**");
  });

  it("are found across runs, whatever the quotes, the case and the spaces", async () => {
    const split = OfficePackage.open(deck);
    const xml = split
      .text("ppt/slides/slide2.xml")
      .replace(
        "<a:t>Hiring is late</a:t>",
        '<a:t>The “hir</a:t></a:r><a:r><a:rPr b="1"/><a:t>ing” is late</a:t>',
      );
    split.set("ppt/slides/slide2.xml", new TextEncoder().encode(xml));
    const { bytes } = await edit(await split.write(), {
      op: "replace",
      find: 'the "HIRING"',
      replace: "Recruiting",
    });
    expect(slideAt(bytes, 2).shapes[1]?.text).toContain("Recruiting is late");
  });

  it("are all changed in a paragraph with line breaks", async () => {
    const { bytes } = await create({ slides: [{ title: "Old name", text: "Old name" }] });
    const file = OfficePackage.open(bytes);
    const xml = file.text("ppt/slides/slide1.xml");
    const run =
      /<a:r>(?:(?!<\/a:r>).)*Old name<\/a:t><\/a:r>/su.exec(xml.slice(xml.lastIndexOf("<a:r>")))?.[0] ?? "";
    const twice = xml.replace(run, `${run}<a:br/>${run}`);
    file.set("ppt/slides/slide1.xml", new TextEncoder().encode(twice));
    const made = await edit(await file.write(), { op: "replace", find: "Old name", replace: "New name" });
    expect(made.answer["done"]).toEqual(["'Old name' replaced 3 time(s)"]);
    expect(xmlOf(made.bytes, 1)).not.toContain("Old name");
  });

  it("fill the fields of a template, and what is left to fill is said", async () => {
    const { bytes } = await create({
      slides: [{ title: "Offer for {{client}}", bullets: ["{{amount}} on {{date}}"] }],
    });
    expect(readDeck(bytes, {})["placeholders"]).toEqual(["client", "amount", "date"]);
    const made = await edit(bytes, { op: "fill", values: { client: "ACME", amount: "12 k€", town: "Lyon" } });
    expect(slideAt(made.bytes, 1)).toMatchObject({ title: "Offer for ACME" });
    expect(made.answer["still_to_fill"]).toEqual(["date"]);
    expect(made.warnings.join()).toContain("town");
  });

  it("are rewritten with the look of their level, and shrink when they no longer fit", async () => {
    const many = Array.from({ length: 24 }, (_, i) => `Point number ${i + 1}`);
    const { bytes } = await edit(deck, {
      op: "set",
      slide: 2,
      shape: 2,
      text: ["One **strong** word", "  A detail"],
    });
    expect(slideAt(bytes, 2).shapes[1]?.text).toBe("One strong word\n  A detail");
    expect(xmlOf(bytes, 2)).toMatch(/<a:rPr[^>]* b="1"[^>]*>(?:(?!<a:t>).)*<a:t>strong/su);
    const long = await edit(deck, { op: "set", slide: 2, shape: 2, text: many });
    expect(xmlOf(long.bytes, 2)).toMatch(/<a:normAutofit fontScale="\d+"\/>/u);
  });

  it("take the points a new slide takes, and keep what is typed at the start of a line", async () => {
    const textOf = async (text: unknown): Promise<string | undefined> => {
      const { bytes } = await edit(deck, { op: "set", slide: 2, shape: 2, text });
      return slideAt(bytes, 2).shapes[1]?.text;
    };
    const points = [
      { text: "A", items: ["a1"] },
      { text: "B", level: 1 },
    ];
    expect(await textOf(points)).toBe("A\n  a1\n  B");
    expect(await textOf(["A", ["a1", "a2"]])).toBe("A\n  a1\n  a2");
    expect(await textOf('["A", "  a1"]')).toBe("A\n  a1");
    expect(await textOf("1. A\n\nB")).toBe("1. A\n\nB");
    expect((await refusal(textOf([{ words: "A" }]))).code).toBe("invalid_op");
  });

  it("keep the marks of a run: raised, struck, code", async () => {
    const { bytes } = await edit(deck, { op: "set", slide: 2, shape: 2, text: "x^2^ H~2~O ~~old~~ `code`" });
    const xml = xmlOf(bytes, 2);
    for (const mark of ['baseline="30000"', 'baseline="-25000"', 'strike="sngStrike"', 'typeface="Consolas"'])
      expect(xml).toContain(mark);
  });

  it("are told when they are too long for their shape", async () => {
    const text = Array.from({ length: 90 }, (_, i) => `Point number ${i + 1}`);
    const { warnings } = await edit(deck, { op: "set", slide: 2, shape: 2, text });
    expect(warnings.join()).toContain("slide 2, shape 2: too much text");
  });

  it("shrink after the warp of the text, where the format wants it", async () => {
    const warp = '<a:prstTxWarp prst="textNoShape"><a:avLst/></a:prstTxWarp>';
    const warped = await altered(deck, "ppt/slides/slide2.xml", (xml) =>
      xml.replaceAll("<a:normAutofit/>", `${warp}<a:normAutofit/>`),
    );
    const { bytes } = await edit(warped, { op: "set", slide: 2, shape: 2, text: "Short" });
    expect(xmlOf(bytes, 2).split(`${warp}<a:normAutofit/>`)).toHaveLength(5);
  });

  it("keep their links and get new ones", async () => {
    const { bytes } = await edit(deck, {
      op: "set",
      slide: 5,
      shape: 3,
      text: "See [the plan](https://example.org/plan)",
    });
    const links = OfficePackage.open(bytes).relations("ppt/slides/slide5.xml");
    expect(links).toContainEqual(
      expect.objectContaining({ target: "https://example.org/plan", external: true }),
    );
  });
});

describe("tables, charts and pictures of a deck", () => {
  it("take new cells and new rows", async () => {
    const cell = await edit(deck, { op: "set_cell", slide: 4, shape: 2, row: 2, column: 2, text: "1 300" });
    expect(slideAt(cell.bytes, 4).shapes.at(-1)?.rows?.[1]).toEqual(["North", "1 300"]);
    const rows = [
      ["Region", "Sales", "Share"],
      ["West", "10", "100 %"],
    ];
    const table = await edit(deck, { op: "set", slide: 4, shape: 2, rows });
    expect(slideAt(table.bytes, 4).shapes.at(-1)?.rows).toEqual(rows);
  });

  it("are found by what they are when the slide has one of the kind", async () => {
    const made = await edit(
      deck,
      { op: "set", slide: 4, row: 2, column: 1, text: "East" },
      { op: "set", slide: 4, shape: "title", text: "Areas" },
      { op: "set", slide: 3, shape: "chart", chart: `!${FLOWS}` },
    );
    expect(slideAt(made.bytes, 4)).toMatchObject({ title: "Areas" });
    expect(slideAt(made.bytes, 4).shapes.at(-1)?.rows?.[1]).toEqual(["East", "1 200"]);
    expect(slideAt(made.bytes, 3).shapes.at(-1)?.kind).toBe("drawing");
  });

  it("are replaced in place, and the old parts go", async () => {
    const chart = await edit(deck, { op: "set", slide: 5, shape: 2, chart: `!${BAR}` });
    expect(slideAt(chart.bytes, 5).shapes.map((s) => s.kind)).toContain("chart");
    expect(partsIn(chart.bytes, "ppt/media/")).toEqual([]);
    const drawn = await edit(deck, { op: "set", slide: 3, shape: 3, chart: `!${FLOWS}` });
    expect(slideAt(drawn.bytes, 3).shapes.at(-1)).toMatchObject({ kind: "drawing", text: "Flows" });
    expect(partsIn(drawn.bytes, "ppt/charts/")).toEqual([]);
    const back = await edit(drawn.bytes, { op: "set", slide: 3, shape: 3, image: "site.png" });
    expect(slideAt(back.bytes, 3).shapes.at(-1)?.kind).toBe("picture");
  });
});

describe("the shapes of a slide", () => {
  it("keep in a call the numbers they had before it", async () => {
    const sides = { left: { title: "HA", items: ["a"] }, right: { title: "HB", items: ["b"] } };
    const { bytes } = await create({ slides: [{ layout: "comparison", title: "T", ...sides }] });
    const made = await edit(
      bytes,
      { op: "set", slide: 1, shape: 3, chart: `!${BAR}` },
      { op: "set", slide: 1, shape: 5, text: "NEW" },
      { op: "set", slide: 1, shape: 3, image: "site.png" },
    );
    const shown = slideAt(made.bytes, 1).shapes.map(({ kind, text }) => (kind === "text" ? text : kind));
    expect(shown).toEqual(["title", "HA", "picture", "HB", "NEW"]);
  });

  it("are replaced where they are written twice, for new programs and for old ones", async () => {
    const both = await altered(deck, "ppt/slides/slide5.xml", (xml) =>
      xml.replace(
        /<p:pic>.*<\/p:pic>/su,
        (pic) =>
          `<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice Requires="p14">${pic}</mc:Choice><mc:Fallback>${pic}</mc:Fallback></mc:AlternateContent>`,
      ),
    );
    const { bytes } = await edit(both, { op: "set", slide: 5, shape: 2, chart: `!${BAR}` });
    expect(slideAt(bytes, 5).shapes.map(({ kind }) => kind)).toContain("chart");
    expect(xmlOf(bytes, 5)).not.toContain("AlternateContent");
  });

  it("stay when nothing can take their place, and it is said why", async () => {
    const set = (bytes: Uint8Array, more: object) => refusal(edit(bytes, { op: "set", slide: 2, ...more }));
    const lost = await altered(deck, "ppt/slides/slide2.xml", (xml) =>
      xml.replace('<p:ph idx="1"/>', '<p:ph type="pic" idx="77"/>'),
    );
    expect((await set(lost, { shape: 2, chart: `!${BAR}` })).message).toContain("where it stands");
    expect((await set(deck, { shape: 2, image: "none.png" })).message).toContain("'none.png' is not found");
    expect((await set(deck, { shape: 2, chart: `!${BROKEN}` })).message).toContain("no root");
    expect((await set(deck, { slide: 3, shape: 2, chart: `!${BAR}` })).message).toContain("too small");
  });

  it("are not emptied by a text that is missing, nor changed by two contents at once", async () => {
    const cell = { op: "set", slide: 4, shape: 2, row: 2, column: 1 };
    expect((await refusal(edit(deck, { ...cell, txt: "East" }))).message).toContain("'text' is required");
    expect((await refusal(edit(deck, { ...cell, rows: [["Nord", "7"]] }))).message).toContain("one thing");
    expect(
      (await refusal(edit(deck, { op: "set", slide: 2, shape: 2, image: "site.png", text: "x" }))).message,
    ).toContain("one thing");
    const emptied = await edit(deck, { ...cell, text: "" });
    expect(slideAt(emptied.bytes, 4).shapes.at(-1)?.rows?.[1]).toEqual(["", "1 200"]);
  });

  it("say which cell holds one that is merged, and when their rows leave the slide", async () => {
    const merged = await altered(deck, "ppt/slides/slide4.xml", (xml) =>
      xml.replace("<a:tc>", '<a:tc gridSpan="2">').replace("<a:tc>", '<a:tc hMerge="1">'),
    );
    const refused = await refusal(
      edit(merged, { op: "set", slide: 4, shape: 2, row: 1, column: 2, text: "X" }),
    );
    expect(refused.fix).toBe("write at row 1, column 1");
    const rows = Array.from({ length: 40 }, (_, i) => [`r${i}`, "x"]);
    const { warnings } = await edit(deck, { op: "set", slide: 4, shape: 2, rows });
    expect(warnings.join()).toContain("below the slide");
  });
});

describe("slides of a deck", () => {
  it("are added, moved, copied and deleted by the numbers they had before the call", async () => {
    const { bytes, answer } = await edit(
      deck,
      { op: "delete_slide", slide: 2 },
      { op: "add_slides", after: 3, slides: [{ title: "Added", bullets: ["x"] }] },
      { op: "move_slide", slide: 5, before: 1 },
      { op: "duplicate_slide", slide: 4 },
    );
    const order = ["Site", "Quarterly review", "Revenue grows", "Added", "Regions", "Regions"];
    expect(titlesOf(bytes)).toEqual(order);
    expect(answer["slides"]).toBe(6);
    expect(
      (await refusal(edit(deck, { op: "delete_slide", slide: 1 }, { op: "notes", slide: 1, text: "x" })))
        .code,
    ).toBe("bad_index");
  });

  it("keep the order they are asked in, even after one that goes", async () => {
    const slide = (title: string): object => ({ title, bullets: ["x"] });
    const { bytes } = await edit(
      deck,
      { op: "add_slides", after: 3, slides: [slide("A")] },
      { op: "delete_slide", slide: 3 },
      { op: "add_slides", after: 3, slides: [slide("B"), slide("C")] },
      { op: "add_slides", before: "start", slides: [slide("First")] },
    );
    const order = ["First", "Quarterly review", "What changed", "A", "B", "C", "Regions", "Site"];
    expect(titlesOf(bytes)).toEqual(order);
    const moved = await edit(
      deck,
      { op: "move_slide", slide: "3-4", after: 1 },
      { op: "delete_slide", slide: "4-5" },
    );
    expect(titlesOf(moved.bytes)).toEqual(["Quarterly review", "Revenue grows", "What changed"]);
  });

  it("have a chart and notes of their own once copied, and leave nothing behind once deleted", async () => {
    const copied = await edit(deck, { op: "duplicate_slide", slide: 3 }, { op: "duplicate_slide", slide: 2 });
    expect(partsIn(copied.bytes, "ppt/charts/chart")).toHaveLength(2);
    expect(partsIn(copied.bytes, "ppt/embeddings/")).toHaveLength(2);
    const noted = await edit(copied.bytes, { op: "notes", slide: 3, text: "Only here" });
    expect([slideAt(noted.bytes, 2).notes, slideAt(noted.bytes, 3).notes]).toEqual([
      "Thank the team",
      "Only here",
    ]);
    const { bytes } = await edit(deck, { op: "delete_slide", slide: [2, 3, 5] });
    for (const folder of ["ppt/charts/", "ppt/embeddings/", "ppt/media/", "ppt/notesSlides/"])
      expect(partsIn(bytes, folder)).toEqual([]);
  });

  it("keep their notes when the new ones are missing", async () => {
    expect((await refusal(edit(deck, { op: "notes", slide: 2, remark: "New" }))).message).toContain(
      "'text' is required",
    );
    const { bytes } = await edit(deck, { op: "notes", slide: 2, note: "New" });
    expect(slideAt(bytes, 2).notes).toBe("New");
    const none = await edit(deck, { op: "notes", slide: 2, text: "" });
    expect(slideAt(none.bytes, 2).notes).toBeUndefined();
  });

  it("no longer lead to one that is deleted, even by the mouse over a word", async () => {
    const file = OfficePackage.open(deck);
    const id = file.relate("ppt/slides/slide2.xml", "slide", "ppt/slides/slide3.xml");
    const linked = await altered(await file.write(), "ppt/slides/slide2.xml", (xml) =>
      xml.replace(/(<a:rPr[^>]*)\/>/u, `$1><a:hlinkMouseOver r:id="${id}"/></a:rPr>`),
    );
    const { bytes } = await edit(linked, { op: "delete_slide", slide: 3 });
    expect(xmlOf(bytes, 2)).toContain('<a:hlinkMouseOver r:id=""');
  });

  it("are added in the design of the deck, with its footer and its numbers", async () => {
    const { bytes } = await edit(deck, { op: "add_slides", markdown: "## Next\n\n- Hire" });
    const added = xmlOf(bytes, 6);
    expect(added).toMatch(/type="ftr".*Board/su);
    expect(added).toContain('type="sldNum"');
  });
});

describe("refusals", () => {
  it("name the operation and say what exists", async () => {
    const wrongShape = await refusal(edit(deck, { op: "set", slide: 3, shape: 10, text: "x" }));
    expect(wrongShape).toMatchObject({ code: "bad_index", fix: "its shapes: 1 title, 2 text, 3 chart" });
    expect((await refusal(edit(deck, { op: "set", slide: 12, shape: 2, text: "x" }))).fix).toContain(
      "1 to 5",
    );
    expect((await refusal(edit(deck, { op: "replace", find: "nowhere", replace: "x" }))).code).toBe(
      "not_found",
    );
    expect((await refusal(edit(deck, { op: "set", slide: 3, shape: 3, chart: "!ffffffffffff" }))).code).toBe(
      "chart_not_found",
    );
    expect((await refusal(edit(deck))).code).toBe("no_ops");
  });
});

describe("a deck whose slides draw their own look over a bare layout", () => {
  const box = (y: number, height: number): string =>
    `<p:spPr><a:xfrm><a:off x="700000" y="${y}"/><a:ext cx="10700000" cy="${height}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>`;
  const shape = (id: number, place: string, look: string, text: string): string =>
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="S${id}"/><p:cNvSpPr/><p:nvPr>${place}</p:nvPr></p:nvSpPr>${look}<p:txBody><a:bodyPr/><a:p>${text}</a:p></p:txBody></p:sp>`;
  const run = (text: string, size: number): string =>
    `<a:r><a:rPr sz="${size}00"><a:solidFill><a:srgbClr val="123456"/></a:solidFill></a:rPr><a:t>${text}</a:t></a:r>`;
  const drawn = (n: number): string =>
    [
      shape(2, '<p:ph type="title"/>', box(480_000, 630_000), run(`Title ${n}`, 27)),
      shape(3, "", box(1_180_000, 32_000), ""),
      shape(4, "", box(1_400_000 + n, 4_700_000), run(`Text ${n}`, 16)),
      shape(5, "", box(6_300_000, 200_000), `<a:fld id="{A}" type="slidenum"><a:t>${n}</a:t></a:fld>`),
      shape(6, "", box(6_300_000, 210_000), run("Committee", 9)),
    ].join("");
  const house = async (): Promise<Uint8Array> => {
    const slides = [1, 2, 3].map((n) => ({ layout: "blank", title: "", bullets: [`x${n}`] }));
    let { bytes } = await create({ slides, lang: "en" });
    for (const n of [1, 2, 3])
      bytes = await altered(bytes, `ppt/slides/slide${n}.xml`, (xml) =>
        xml.replace(/(<\/p:grpSpPr>).*(<\/p:spTree>)/su, `$1${drawn(n)}$2`),
      );
    return bytes;
  };

  it("gives it to the slides that are added", async () => {
    const slides = [{ title: "Decisions", bullets: ["Hire", "Ship"] }];
    const { bytes, warnings } = await edit(await house(), { op: "add_slides", before: 3, slides });
    const xml = OfficePackage.open(bytes).text("ppt/slides/slide4.xml");
    expect(warnings).toEqual([]);
    expect(xml).toMatch(/sz="2700".*123456.*Decisions/su);
    expect(xml).toContain("Committee");
    expect(xml).toMatch(/type="slidenum">.*<a:t>3<\/a:t>/su);
    expect(xml).not.toMatch(/Title \d|Text \d/u);
    const ids = [...xml.matchAll(/<p:cNvPr id="(\d+)"/gu)].map(([, id]) => id);
    expect(new Set(ids).size).toBe(ids.length);
    const last = OfficePackage.open(bytes).text("ppt/slides/slide3.xml");
    expect(last).toMatch(/type="slidenum"><a:t>4</u);
  });

  it("leaves alone a deck whose layouts say it", async () => {
    const { bytes } = await create(REVIEW);
    const slides = [{ title: "Added", bullets: ["x"] }];
    const made = await edit(bytes, { op: "add_slides", slides });
    const xml = OfficePackage.open(made.bytes).text("ppt/slides/slide6.xml");
    expect(xml).toContain('<p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr/>');
  });
});

it("keeps the target line and the unit of a chart that gets other values", async () => {
  const chart = { type: "column", x: ["a", "b"], series: { CA: [1900, 1000] }, unit: "k€", target: 2000 };
  const { bytes } = await create({ lang: "fr", slides: [{ layout: "chart", title: "Ventes", chart }] });
  const shape = slideAt(bytes, 1).shapes.find(({ kind }) => kind === "chart")?.shape;
  const change = async (values: Fields): Promise<unknown> => {
    const made = await edit(bytes, { op: "set", slide: 1, shape, chart: values });
    expect(made.warnings).toEqual([]);
    expect(JSON.stringify(slideAt(made.bytes, 1))).toContain("k€");
    return slideAt(made.bytes, 1).shapes.find(({ kind }) => kind === "chart")?.series;
  };
  const sales = { name: "CA", values: [900, 1200, 2100] };
  const given = { x: ["a", "b", "c"], series: { CA: sales.values } };
  expect(await change(given)).toEqual([sales, { name: "Objectif", values: [2000, 2000, 2000] }]);
  expect(await change({ ...given, target: 1500 })).toEqual([
    sales,
    { name: "Objectif", values: [1500, 1500, 1500] },
  ]);
});

describe("a text that has to hold", () => {
  const scaleOf = (bytes: Uint8Array, text: string): number => {
    const xml = OfficePackage.open(bytes).text("ppt/slides/slide1.xml");
    const before = xml.slice(0, xml.indexOf(text));
    return Number(/fontScale="(\d+)"/u.exec(before.slice(before.lastIndexOf("<a:bodyPr")))?.[1] ?? 100_000);
  };
  const box = (y: number, height: number, inside: string, words: string): string =>
    `<p:sp><p:nvSpPr><p:cNvPr id="${y}" name="B"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="${y}"/><a:ext cx="2540000" cy="${height}"/></a:xfrm>${inside}</p:spPr><p:txBody><a:bodyPr wrap="square"/><a:p><a:r><a:rPr sz="2400"/><a:t>${words}</a:t></a:r></a:p></p:txBody></p:sp>`;
  const drawn = async (panel: string): Promise<Uint8Array> =>
    altered(
      (await create({ title: "D", lang: "en", slides: [{ title: "A" }] })).bytes,
      "ppt/slides/slide1.xml",
      (xml) => xml.replace("</p:spTree>", `${panel}${box(1_270_000, 1_270_000, "", "Words")}</p:spTree>`),
    );
  const said = "Six words here that take lines";
  const rewritten = async (panel: string, text: string) => {
    const bytes = await drawn(panel);
    const { shape = 0 } = slideAt(bytes, 1).shapes.find((s) => s.text === "Words") ?? {};
    return edit(bytes, { op: "set", slide: 1, shape, text });
  };

  it("stays on the coloured shape behind it", async () => {
    const panel = box(1_000_000, 700_000, '<a:solidFill><a:srgbClr val="1F4E79"/></a:solidFill>', "");
    expect(scaleOf((await rewritten("", said)).bytes, said)).toBe(100_000);
    expect(scaleOf((await rewritten(panel, said)).bytes, said)).toBeLessThan(100_000);
    expect((await rewritten(panel, `${said} `.repeat(6))).warnings).toHaveLength(1);
  });

  it("keeps a number on one line", async () => {
    const { bytes } = await rewritten("", "457 000 000 000 000 €");
    expect(scaleOf(bytes, "457 000")).toBeLessThan(100_000);
  });
});

describe("a box as tall as its text", () => {
  const [LINE, WIDTH] = [274_320, 5_080_000];
  const height = 3 * LINE;
  const written = (text: string): string => `<a:p><a:r><a:rPr sz="1800"/><a:t>${text}</a:t></a:r></a:p>`;
  const change = async (about: string, text: readonly string[], tall = height): Promise<number[]> => {
    const { bytes } = await create({ title: "D", lang: "en", slides: [{ title: "A" }] });
    const box = `<p:sp><p:nvSpPr><p:cNvPr id="90" name="Fit"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="1270000" y="1270000"/><a:ext cx="${WIDTH}" cy="${tall}"/></a:xfrm></p:spPr><p:txBody><a:bodyPr ${about}><a:spAutoFit/></a:bodyPr>${written("One 2025")}${written("Two")}</p:txBody></p:sp>`;
    const deck = await altered(bytes, "ppt/slides/slide1.xml", (xml) =>
      xml.replace("</p:spTree>", `${box}</p:spTree>`),
    );
    const { shape = 0 } = slideAt(deck, 1).shapes.find((s) => s.text?.startsWith("One")) ?? {};
    const made = await edit(deck, { op: "set", slide: 1, shape, text });
    const size = /name="Fit".*?<a:ext cx="(\d+)" cy="(\d+)"/su.exec(xmlOf(made.bytes, 1));
    return size?.slice(1).map(Number) ?? [];
  };

  it("keeps its height for as many lines, and takes that of one more", async () => {
    expect(await change('wrap="square"', ["One 2026", "Two"])).toEqual([WIDTH, height]);
    const [, higher] = await change('wrap="square"', ["One 2026", "Two", "Three"]);
    expect(higher).toBeCloseTo(height + LINE, -4);
  });

  it("keeps the room another program gave it, and is never smaller than its text", async () => {
    expect(await change('wrap="none"', ["One 2026 and some more words", "Two"])).toEqual([WIDTH, height]);
    const [, lower = 0] = await change('wrap="square" tIns="457200"', ["One 2026"]);
    expect(lower).toBeGreaterThan(457_200 + LINE);
  });

  it("stays while its text holds in it, and takes all that it needs when it was too small", async () => {
    const lines = ["One 2026", "Two", "Three", "Four"];
    expect(await change('wrap="square"', lines, 6 * LINE)).toEqual([WIDTH, 6 * LINE]);
    const [, taken] = await change('wrap="square"', lines, LINE);
    expect(taken).toBeGreaterThan(4 * LINE);
  });

  it("is left alone when its text is turned", async () => {
    expect(await change('vert="vert270" wrap="square"', ["One 2026", "Two", "Three"])).toEqual([
      WIDTH,
      height,
    ]);
  });
});

describe("the cells another program left without words", () => {
  const cell = (text: string): string =>
    `<a:tc><a:txBody><a:bodyPr/><a:p>${text ? `<a:r><a:rPr sz="900"/><a:t xml:space="preserve">${text}</a:t></a:r>` : ""}<a:endParaRPr sz="900"/></a:p></a:txBody><a:tcPr marT="25400" marB="25400"/></a:tc>`;
  const row = (...texts: string[]): string => `<a:tr h="193040">${texts.map(cell).join("")}</a:tr>`;

  it("take words of the size they had, and no more room than they do", async () => {
    const rows = [
      row("Task", "Who"),
      ...Array.from({ length: 23 }, (_, i) => row(`Task ${i}`, i % 2 ? "" : " ")),
    ];
    const table = await altered(deck, "ppt/slides/slide4.xml", (xml) =>
      xml.replace(/<a:tr .*<\/a:tr>/su, rows.join("")),
    );
    const { bytes, warnings } = await edit(
      table,
      { op: "set", slide: 4, row: 2, column: 2, text: "Ann" },
      { op: "set", slide: 4, row: 3, column: 2, text: "Bob" },
    );
    expect(warnings).toEqual([]);
    for (const name of ["Ann", "Bob"])
      expect(xmlOf(bytes, 4)).toMatch(new RegExp(`sz="900"(?:(?!<a:rPr).)*<a:t>${name}`, "su"));
  });
});

it("tells a row longer than the header, and too many parts in a pie", async () => {
  const x = Array.from({ length: 9 }, (_, i) => `p${i}`);
  const { warnings } = await create({
    title: "D",
    lang: "en",
    slides: [
      {
        layout: "table",
        title: "T",
        table: {
          header: ["a", "b"],
          rows: [
            ["1", "2"],
            ["3", "4", "5"],
          ],
        },
      },
      {
        layout: "chart",
        title: "P",
        chart: { type: "pie", x, series: [{ name: "v", data: x.map((_, i) => i + 1) }] },
      },
    ],
  });
  expect(warnings.join()).toMatch(/more cells than the header.*9 parts/su);
});
