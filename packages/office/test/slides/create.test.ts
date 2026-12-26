// SPDX-License-Identifier: MIT
/** packages/office/test/slides/create.test.ts — new decks: native parts, the spellings models use, long contents over several slides, templates, and nothing lost in silence. */
import { describe, expect, it } from "vitest";

import { OfficePackage } from "../../src/ooxml/package";
import { refusal } from "../sheets/tools";
import { altered, BAR, BROKEN, create, edit, FLOWS, partsIn, REVIEW, slideAt, titlesOf } from "./tools";

describe("a deck built from slides", () => {
  it("is made of placeholders, native charts and tables, with notes and slide numbers", async () => {
    const { bytes, answer, fixes, warnings } = await create(REVIEW);
    expect({ fixes, warnings }).toEqual({ fixes: [], warnings: [] });
    expect(answer["slides"]).toBe(5);
    expect(titlesOf(bytes)).toEqual(["Quarterly review", "What changed", "Revenue grows", "Regions", "Site"]);
    expect(slideAt(bytes, 2)).toMatchObject({
      layout: "Title and Content",
      notes: "Thank the team",
      shapes: [
        { kind: "title" },
        { kind: "text", text: "Two contracts signed\n  In energy\nHiring is late" },
      ],
    });
    expect(slideAt(bytes, 3).shapes.at(-1)).toMatchObject({
      kind: "chart",
      series: [
        { name: "2025", values: [10, 12, 9] },
        { name: "2026", values: [11, 15, 14] },
      ],
    });
    expect(slideAt(bytes, 4).shapes.at(-1)?.rows).toEqual([
      ["Region", "Sales"],
      ["North", "1 200"],
      ["South", "980"],
      ["Total", "2 180"],
    ]);
    const file = OfficePackage.open(bytes);
    expect(file.text("ppt/slides/slide2.xml")).toMatch(/type="ftr".*Board/su);
    expect(partsIn(bytes, "ppt/embeddings/")).toHaveLength(1);
  });

  it("has a content type for each part and no link to a missing one", async () => {
    const file = OfficePackage.open((await create(REVIEW)).bytes);
    const parts = file.names().filter((n) => !n.endsWith(".rels") && n !== "[Content_Types].xml");
    expect(parts.filter((name) => file.contentType(name) === "")).toEqual([]);
    const targets = ["", ...parts].flatMap((part) => file.relations(part));
    expect(targets.filter((r) => !r.external && !file.has(r.target))).toEqual([]);
  });

  it("reads the spellings models use, and says so", async () => {
    const { bytes, fixes } = await create({
      titre: "Plan",
      slides: JSON.stringify([
        { type: "cover", titre: "Plan", sous_titre: "Version 2" },
        { layout: "liste", title: "Next", content: "- Hire\n- Ship" },
        { layout: "KPIs", title: "Figures", kpis: [{ label: "Uptime", value: "99 %" }] },
      ]),
    });
    expect(titlesOf(bytes)).toEqual(["Plan", "Next", "Figures"]);
    expect(slideAt(bytes, 2).shapes[1]?.text).toBe("Hire\nShip");
    expect(fixes.length).toBeGreaterThan(0);
  });

  it("follows an outline in Markdown", async () => {
    const { bytes } = await create({
      title: "Launch",
      markdown:
        "# Launch\n\n## Why\n\n- Demand grows\n- Rivals are late\n\n## Budget\n\n| Item | k€ |\n|---|---|\n| Site | 40 |",
    });
    expect(titlesOf(bytes)).toEqual(["Launch", "Why", "Budget"]);
    expect(slideAt(bytes, 3).shapes.at(-1)?.rows?.[1]).toEqual(["Site", "40"]);
  });

  it("goes on over the next slides when a list or a table is too long, and loses nothing", async () => {
    const rows = Array.from({ length: 40 }, (_, i) => [`Agency ${i + 1}`, String(i * 3)]);
    const { bytes } = await create({
      slides: [{ layout: "table", title: "Agencies", table: { header: ["Agency", "Sales"], rows } }],
    });
    const titles = titlesOf(bytes);
    expect(titles[0]).toBe(`Agencies (1/${titles.length})`);
    const shown = titles.flatMap((_, i) => slideAt(bytes, i + 1).shapes.at(-1)?.rows ?? []);
    expect(shown.filter(([name]) => name !== "Agency")).toEqual(rows);
  });

  it("holds a very long list of points, all in their order", async () => {
    const bullets = Array.from({ length: 1200 }, (_, i) => `Point ${i}`);
    const { bytes, answer } = await create({ slides: [{ title: "All", bullets }] });
    const said = Array.from({ length: Number(answer["slides"]) }, (_, i) =>
      String(slideAt(bytes, i + 1).shapes.at(-1)?.text).split("\n"),
    );
    expect(said.flat()).toEqual(bullets);
  });

  it("goes on with its title and its numbers when an agenda is too long", async () => {
    const items = Array.from({ length: 30 }, (_, i) => `Item ${i + 1}`);
    const { bytes } = await create({ lang: "en", slides: [{ layout: "agenda", items }] });
    const titles = titlesOf(bytes);
    expect(titles[1]).toBe(`Agenda (2/${titles.length})`);
    const first = slideAt(bytes, 1).shapes[1]?.text?.split("\n").length ?? 0;
    expect(OfficePackage.open(bytes).text("ppt/slides/slide2.xml")).toContain(`startAt="${first + 1}"`);
  });

  it("says which slide has more than it can show", async () => {
    const words = "many words ".repeat(700);
    const { warnings } = await create({
      slides: [
        { layout: "bullets", title: "Fits", text: "Short" },
        { layout: "bullets", title: "Long", text: words },
        { layout: "title", title: words },
        { layout: "table", title: "Row", table: { header: ["a", "b"], rows: [["x", words]] } },
        { layout: "timeline", title: "Steps", milestones: Array(20).fill({ date: "Q1", title: words }) },
        {
          layout: "kpi",
          title: "Figures",
          items: Array.from({ length: 10 }, (_, i) => ({ value: i, label: "x" })),
        },
      ],
    });
    const over = warnings.filter((warning) => warning.includes("too much text"));
    expect(over.map((warning) => warning.slice(0, 9))).toEqual([1, 2, 3, 4].map((i) => `slides[${i}]`));
    expect(warnings).toContain("slides[5]: only the first 8 of 10 items are shown");
  });

  it("tells what a side does not show, and keeps the heading of one alone", async () => {
    const { bytes, warnings } = await create({
      slides: [
        { layout: "comparison", title: "C", left: { title: "A", text: "Intro", items: ["x"] }, right: 42 },
        { layout: "comparison", title: "D", left: { title: "Alone", items: ["x"] } },
      ],
    });
    expect(slideAt(bytes, 1).shapes.at(-1)?.text).toBe("42");
    expect(slideAt(bytes, 2).shapes[1]?.text).toBe("Alone");
    expect(warnings).toEqual([
      "slides[0].left: 'text' is ignored: a side shows one content",
      "slides[1]: only one side is given",
    ]);
  });

  it("writes a figure with its digits", async () => {
    const items = [1.2345, 0.004, 1234.5678].map((value) => ({ value, label: "x" }));
    const { bytes } = await create({ lang: "en", slides: [{ layout: "kpi", title: "K", items }] });
    const values = slideAt(bytes, 1).shapes.flatMap(({ text = "" }) => /^[\d.,]+/u.exec(text) ?? []);
    expect(values).toEqual(["1.2345", "0.004", "1,234.57"]);
  });

  it("keeps the order and the notes of an outline, and tells what it leaves", async () => {
    const table = (name: string): string => `| ${name} | b |\n|---|---|\n| 1 | 2 |`;
    const { bytes, warnings } = await create({
      markdown: [
        "## One\n\nIntro\n\n- a\n\nNotes: say hi",
        "## Two\n\n### A\n- a\n\n### B\n- b\n\nNotes: compare",
        `## Three\n\n${table("first")}\n\n${table("second")}\n\n> q1\n\nWords\n\n> q2`,
      ].join("\n\n"),
    });
    expect(slideAt(bytes, 1)).toMatchObject({ notes: "say hi", shapes: [{}, { text: "Intro\na" }] });
    expect(slideAt(bytes, 2).notes).toBe("compare");
    expect(slideAt(bytes, 3).shapes[1]?.rows?.[0]).toEqual(["first", "b"]);
    expect(slideAt(bytes, 3).shapes.at(-1)?.text).toBe("q1 q2");
    expect(warnings).toEqual(["slide 'Three': only its first table is shown"]);
    const both = await create({ slides: [{ title: "T", bullets: ["x"] }], markdown: "# D" });
    expect(both.warnings).toEqual(["'markdown' is ignored: 'slides' is given"]);
  });

  it("marks the place of a missing picture and refuses an unknown chart", async () => {
    const { bytes, warnings } = await create({
      slides: [{ layout: "image", title: "Site", image: "none.png" }],
    });
    expect(warnings).toEqual(["picture 'none.png' is not found: a grey frame marks its place"]);
    expect(slideAt(bytes, 1).shapes.at(-1)?.text).toBe("Missing picture");
    const refused = await refusal(
      create({ slides: [{ layout: "chart", title: "X", chart: "!ffffffffffff" }] }),
    );
    expect(refused.code).toBe("chart_not_found");
    expect((await refusal(create({ slides: [] }))).code).toBe("empty_content");
  });

  it("marks the place of a chart that cannot be drawn, and says why", async () => {
    const { bytes, warnings } = await create({
      slides: [{ layout: "chart", title: "Tree", chart: `!${BROKEN}` }],
    });
    expect(warnings.at(-1)).toContain("chart 'Broken' cannot be drawn (no root)");
    expect(slideAt(bytes, 1).shapes.at(-1)?.text).toBe("Broken");
  });

  it("draws a chart Office has no form for as shapes, in the colours of the deck", async () => {
    const { bytes, warnings } = await create({
      theme: { accent: "#00693C" },
      slides: [{ layout: "chart", title: "Clients", chart: `!${FLOWS}` }],
    });
    expect(warnings[0]).toContain("drawn as shapes");
    const xml = OfficePackage.open(bytes).text("ppt/slides/slide1.xml");
    expect(xml).toMatch(/<p:grpSp>.*descr="Flows".*prst="rect".*schemeClr val="accent1".*Salon/su);
    // The title says what the chart shows: the line above it only tells its unit, in the language of the deck.
    const said = await create({
      lang: "fr",
      slides: [{ layout: "chart", title: "Revenue", chart: `!${BAR}` }],
    });
    expect(slideAt(said.bytes, 1).shapes[1]?.text).toBe("En k€");
  });
});

describe("a deck built from a template", () => {
  it("keeps the design of the template and none of its slides", async () => {
    const { bytes: template } = await create({ ...REVIEW, theme: { accent: "#7A1FA2" } });
    const { bytes, warnings } = await create(
      { template: "brand.potx", theme: "midnight", slides: [{ title: "Only one", bullets: ["A point"] }] },
      { "brand.potx": template },
    );
    expect(titlesOf(bytes)).toEqual(["Only one"]);
    expect(partsIn(bytes, "ppt/slides/")).toEqual(["ppt/slides/slide1.xml"]);
    expect(partsIn(bytes, "ppt/charts/")).toEqual([]);
    expect(OfficePackage.open(bytes).text("ppt/theme/theme1.xml")).toContain(
      '<a:accent1><a:srgbClr val="7A1FA2"/>',
    );
    expect(warnings.join()).toContain("template");
  });

  it("loses no text when its layouts have no places, and says what has none", async () => {
    let bare = (await create({ slides: [{ title: "x", bullets: ["y"] }] })).bytes;
    for (const part of partsIn(bare, "ppt/slideLayouts/"))
      bare = await altered(bare, part, (xml) =>
        xml
          .replace(/ type="\w+"/u, "")
          .replace(/<p:sp>.*<\/p:sp>/su, "")
          .replace("preserve", "userDrawn"),
      );
    const { bytes, warnings } = await create(
      {
        template: "bare.pptx",
        footer: "Board",
        slides: [
          { layout: "title", title: "Cover", subtitle: "Below", author: "Ann" },
          { layout: "bullets", title: "Points", bullets: ["x"] },
          { layout: "quote", text: "Words said", author: "Bob" },
        ],
      },
      { "bare.pptx": bare },
    );
    expect(titlesOf(bytes)).toEqual(["Cover", "Points", "Words said"]);
    expect(slideAt(bytes, 1).shapes[1]?.text).toBe("Below\nAnn");
    expect(warnings).toEqual(["'footer' is not shown: the layouts of these slides have no place for it"]);
  });

  it("is named when it is what cannot be read", async () => {
    const request = { template: "brand.pptx", slides: [{ title: "x", bullets: ["y"] }] };
    const refused = await refusal(create(request, { "brand.pptx": new Uint8Array([1, 2]) }));
    expect(refused).toMatchObject({ code: "bad_file" });
    expect(refused.message).toMatch(/^template 'brand\.pptx': /u);
  });

  it("takes the colour its slides are drawn in when its theme has another", async () => {
    const { bytes: plain } = await create({ slides: [{ title: "A", bullets: ["x"] }] });
    // A deck of someone else, whose slides are written in orange.
    const file = OfficePackage.open(plain);
    const theme = file.text("ppt/theme/theme1.xml").replace('name="Elpis"', 'name="Brand"');
    file.set("ppt/theme/theme1.xml", new TextEncoder().encode(theme));
    const orange =
      '<a:r><a:rPr><a:solidFill><a:srgbClr val="E4572E"/></a:solidFill></a:rPr><a:t>x</a:t></a:r>';
    const slide = file.text("ppt/slides/slide1.xml").replace("</a:p>", `${orange.repeat(4)}</a:p>`);
    file.set("ppt/slides/slide1.xml", new TextEncoder().encode(slide));
    const { bytes } = await edit(await file.write(), {
      op: "add_slides",
      slides: [{ layout: "chart", title: "Sales", chart: `!${BAR}` }],
    });
    const [chart = ""] = partsIn(bytes, "ppt/charts/chart");
    expect(OfficePackage.open(bytes).text(chart)).toContain("E4572E");
  });
});

it("shares a long table between slides evenly, in one size of text", async () => {
  const rows = Array.from({ length: 19 }, (_, i) => [`Row ${i}`, "text"]);
  const { bytes } = await create({ slides: [{ title: "T", table: { header: ["A", "B"], rows } }] });
  const file = OfficePackage.open(bytes);
  const slides = [1, 2].map((n) => file.text(`ppt/slides/slide${n}.xml`));
  expect(slides.map((xml) => xml.match(/<a:tr /gu)?.length)).toEqual([11, 10]);
  const sizes = slides.map((xml) => new Set(xml.slice(xml.indexOf("<a:tbl>")).match(/ sz="\d+"/gu)));
  expect(sizes[0]).toEqual(sizes[1]);
});

it("names a target line, and keeps the labels out of its way", async () => {
  const chart = { type: "column", x: ["a", "b"], series: { CA: [1900, 1000] }, target: 2000 };
  const { bytes } = await create({ lang: "fr", slides: [{ title: "T", chart }] });
  const xml = OfficePackage.open(bytes).text("ppt/charts/chart1.xml");
  expect(xml).toContain("<c:v>Objectif</c:v>");
  expect(xml).toContain("<c:legend>");
  expect(xml.match(/dLblPos val="inEnd"/gu)).toHaveLength(1);
});
