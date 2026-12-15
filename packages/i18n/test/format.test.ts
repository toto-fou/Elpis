// SPDX-License-Identifier: MIT
/** packages/i18n/test/format.test.ts — formats of a registry language: French as the `fr-FR` calls wrote it, English, the pseudo-language as English, an unknown code as English, an invalid date as `toLocaleString` writes it. */
import { describe, expect, it } from "vitest";

import { formatsFor } from "../src/format";

const D = new Date(2026, 11, 12, 19, 5, 3);

describe("formats", () => {
  it("French: the same text as the fr-FR calls they replace", () => {
    const f = formatsFor("fr");
    expect(f.number(1234.5)).toBe((1234.5).toLocaleString("fr-FR"));
    expect(f.number(0.123, { maximumFractionDigits: 1 })).toBe("0,1");
    expect(f.date(D)).toBe(D.toLocaleDateString("fr-FR"));
    expect(f.time(D)).toBe(D.toLocaleTimeString("fr-FR"));
    expect(f.dateTime(D)).toBe(D.toLocaleString("fr-FR"));
    expect(f.dateTime(D, { dateStyle: "short", timeStyle: "short" })).toBe(
      D.toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" }),
    );
    expect(f.relative(-3, "minute")).toBe("il y a 3 minutes");
    expect(f.list(["a", "b", "c"])).toBe("a, b et c");
    expect(["é", "z", "a"].sort(f.compare)).toEqual(["a", "é", "z"]);
  });

  it("English, the pseudo-language and an unknown code", () => {
    for (const code of ["en", "en-XA", "xx"]) {
      const f = formatsFor(code);
      expect(f.number(1234.5)).toBe("1,234.5");
      expect(f.date(D)).toBe("12/12/2026");
      expect(f.relative(2, "day")).toBe("in 2 days");
      expect(f.list(["a", "b", "c"])).toBe("a, b, and c");
      expect(f.number(3, { style: "unit", unit: "megabyte" })).toBe("3 MB");
    }
  });

  it("a date as a number or a string; an invalid date does not throw", () => {
    const f = formatsFor("fr");
    expect(f.date(D.getTime())).toBe(f.date(D));
    expect(f.date(D.toISOString())).toBe(f.date(D));
    expect(f.dateTime("nope")).toBe(new Date("nope").toLocaleString("fr"));
  });
});
