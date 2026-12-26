// SPDX-License-Identifier: MIT
/** packages/office/test/text/legible.test.ts — the texts of a request as a file can hold them: ends of line, control characters, formulas. */
import { describe, expect, it } from "vitest";

import { Notes } from "../../src/input/fields";
import { inlineRuns, markdownOf, withoutMarks } from "../../src/text/inline";
import { legible } from "../../src/text/legible";

describe("a text as it comes", () => {
  it("has one sign for its ends of line, and tells the control characters it loses", () => {
    const notes = new Notes();
    const given = { title: "One\u2028Two", items: ["A\r\nB", { text: "C\u000bD" }, 3, "E\u0007F"] };
    expect(legible(given, notes)).toEqual({
      title: "One\nTwo",
      items: ["A\nB", { text: "C\nD" }, 3, "E\u0007F"],
    });
    expect(notes.warnings).toEqual(["1 text(s) written without their control characters"]);
  });

  it("gets back the commands of a formula that JSON read as signs", () => {
    const notes = new Notes();
    const swallowed = "$\frac{a}{b}$, $3 \times 4$, $v = \frac{distance}{time}$, a\tb";
    expect(legible({ content: swallowed }, notes)).toEqual({
      content: "$\\frac{a}{b}$, $3 \\times 4$, $v = \\frac{distance}{time}$, a\tb",
    });
    expect(notes.warnings).toEqual([]);
  });

  it.each([
    "Custo: R$ 500\ne receita: R$ 900",
    "Il costo è 5$\ne vendiamo a $ 6",
    "Le prix est de $5\nu à $6",
    "5 $\tan Kunde\t6 $",
  ])("keeps its lines between two amounts: %j", (content) => {
    expect(legible({ content }, new Notes())).toEqual({ content });
  });

  it("tells the formula that stays as it is typed", () => {
    const notes = new Notes();
    legible({ content: "$\\unknown{x}^2$ and `$\\unknown{y}^2$`" }, notes);
    expect(notes.warnings).toEqual([expect.stringContaining("the formula $\\unknown{x}^2$ stays")]);
  });
});

describe("the signs of a text", () => {
  it.each([
    "1$=0,92€ and 5$=4,60€",
    "Today $1 = 0.92€ and 2$ = 1.84€.",
    "=SI($A1=$B1;1;0)",
    "PATH=$GO_BIN:$PATH",
    "$DB_URL/$DB_NAME",
    "a==b and c==d",
  ])("stay when they open no formula and no mark: %s", (text) => {
    expect(withoutMarks(text)).toBe(text);
  });

  it("raise what is raised twice", () => {
    expect(markdownOf(inlineRuns("$2^{2^n}$"))).toBe("2^2^^*^n^*");
  });
});
