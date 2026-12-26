// SPDX-License-Identifier: MIT
/** packages/office/test/text/markdown.test.ts — the Markdown models write: charts, figures, notes, references, contents, breaks, zones, and the marks inside a line. */
import { describe, expect, it } from "vitest";

import { inlineRuns, markdownOf, withoutMarks } from "../../src/text/inline";
import { readBlocks } from "../../src/text/markdown";

const typesOf = (markdown: string): string[] =>
  readBlocks(markdown)
    .map((token) => token.type)
    .filter((type) => type !== "space");

describe("blocks", () => {
  it("are figures when a chart or a picture is alone on its line, even right after a text", () => {
    const [text, chart, picture] = readBlocks(
      "Sales grow.\n!a1b2c3d4e5f6 {#fig:sales width=60%}\n\n![The site](my photos/site.png){width=8cm}",
    ).filter((token) => token.type !== "space");
    expect(text?.type).toBe("paragraph");
    expect(chart).toMatchObject({ type: "figure", chart: "a1b2c3d4e5f6", label: "fig:sales", width: "60%" });
    expect(picture).toMatchObject({
      type: "figure",
      path: "my photos/site.png",
      caption: "The site",
      width: "8cm",
    });
    expect(typesOf("See ![logo](a.png) in the text")).toEqual(["paragraph"]);
    expect(typesOf("```\n!a1b2c3d4e5f6\n```")).toEqual(["code"]);
  });

  it("are contents, page breaks, notes and zones", () => {
    expect(typesOf("[TOC]\n\n[[_TOC_]]\n\n<!-- toc -->")).toEqual(["contents", "contents", "contents"]);
    expect(typesOf("a\n\\newpage\nb\n\n<!-- pagebreak -->")).toEqual([
      "paragraph",
      "newpage",
      "paragraph",
      "newpage",
    ]);
    expect(readBlocks("[^1]: Source: the accounts\n  of 2026.\n\nNext")[0]).toMatchObject({
      type: "note",
      id: "1",
      text: "Source: the accounts of 2026.",
    });
    const [zone, after] = readBlocks("::: landscape\n| a | b |\n|---|---|\n| 1 | 2 |\n:::\n\nAfter");
    expect(zone).toMatchObject({ type: "zone", about: "landscape", tokens: [{ type: "table" }] });
    expect(after?.type).toBe("paragraph");
  });

  it("are notes right under a text and in several paragraphs, zones in one another, links by name", () => {
    expect(typesOf("Text[^1]\n[^1]: Note")).toEqual(["paragraph", "note"]);
    expect(readBlocks("[^1]: One\n\n    Two\n\nNext")[0]).toMatchObject({ text: "One\nTwo" });
    const [zone, after] = readBlocks("::: landscape\n::: note\nIn\n:::\nWide\n:::\nAfter");
    expect(zone).toMatchObject({ tokens: [{ type: "zone", about: "note" }, { type: "paragraph" }] });
    expect(after?.raw).toBe("After");
    expect(typesOf("::: landscape\n:::\nAfter")).toEqual(["zone", "paragraph"]);
    const [open] = readBlocks("::: landscape\n```\n:::\n```\nWide\n:::\nAfter");
    expect(open).toMatchObject({ tokens: [{ type: "code", text: ":::" }, { type: "paragraph" }] });
    const [heading] = readBlocks("# See [doc][a]\n\n[a]: https://e.org/x");
    expect(heading).toMatchObject({ text: "See [doc](https://e.org/x)" });
  });

  it("are read in a time that follows the length of the text", () => {
    const long = Array.from({ length: 6000 }, (_, i) => `Paragraph ${i} of a long text.`).join("\n\n");
    const start = performance.now();
    expect(typesOf(long)).toHaveLength(6000);
    expect(typesOf(`![a](${" ".repeat(2000)}`)).toEqual(["paragraph"]);
    expect(performance.now() - start).toBeLessThan(1500);
  });
});

describe("the marks of a line", () => {
  it("are looks, notes and references", () => {
    expect(inlineRuns("H~2~O at 10^3^ m, ~~old~~ [^1] see @fig:sales.")).toMatchObject([
      { text: "H" },
      { text: "2", raised: "sub" },
      { text: "O at 10" },
      { text: "3", raised: "super" },
      { text: " m, " },
      { text: "old", strike: true },
      { text: " " },
      { text: "[^1]", note: "1" },
      { text: " see " },
      { text: "@fig:sales", reference: "fig:sales" },
      { text: "." },
    ]);
  });

  it("are tags and entities of HTML; what is none of them is a text", () => {
    expect(inlineRuns("<b>a <span>b</span> c</b> d")).toMatchObject([
      { text: "a ", bold: true },
      { text: "b", bold: true },
      { text: " c", bold: true },
      { text: " d" },
    ]);
    expect(withoutMarks("Caf&eacute; R&amp;D &foo; for <Client name>")).toBe(
      "Café R&D &foo; for <Client name>",
    );
  });

  it("leave a product, a name and an address as they are", () => {
    for (const text of ["5*3*2 = 30", "snake_case_name", "~ 12 % ~", "a@fig-tree.org is text".slice(0, 2)])
      expect(withoutMarks(text)).toBe(text);
    expect(inlineRuns("write to team@example.org")).toMatchObject([
      { text: "write to " },
      { text: "team@example.org", link: "mailto:team@example.org" },
    ]);
  });
});

it("reads a formula, and leaves prices and what it does not know", () => {
  const shown = (text: string): string => markdownOf(inlineRuns(text));
  expect(shown("$E=mc^2$ et $5 ou $6")).toBe("*E*=*mc*^2^ et $5 ou $6");
  expect(withoutMarks("\\(\\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}\\)")).toBe("(-b ± √(b2-4ac))/2a");
  expect(withoutMarks("$$\\sum_{i=1}^n \\alpha_i \\leq 10$$")).toBe("∑i=1n αi ≤ 10");
  expect(withoutMarks("$\\unknown{x}^2$")).toBe("$\\unknown{x}^2$");
  for (const text of ["$x^{$ and b", "$HOME_DIR and $PATH_X$", "a ${HOME}_a$"])
    expect(withoutMarks(text)).toBe(text);
});
