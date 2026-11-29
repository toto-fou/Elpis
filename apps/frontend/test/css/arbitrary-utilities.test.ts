// SPDX-License-Identifier: MIT
/** apps/frontend/test/css/arbitrary-utilities.test.ts — the precompiled Tailwind sheet covers the arbitrary-value utilities written in the markup (static extraction used to miss them: classes with no effect, silently); regenerate with node tools/generate_tailwind_css.mts. */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { beforeAll, describe, expect, it } from "vitest";
import { readSheet } from "./sheet";

const ROOT = join(import.meta.dirname, "../..");
const SHEET = join(ROOT, "css", "style.tailwind.css");

// Static class attribute only: `:class` and `v-bind:class` carry a JS expression.
const CLASS_ATTR = /(?<![:\w-])class\s*=\s*"([^"]*)"/g;
const IS_ARBITRARY = /^[A-Za-z0-9:/_-]+-\[[^[\]]*\]$/;
// Class selector of the sheet: identifiers and CSS escapes; the lookbehind skips decimals (`0.15s`).
const SELECTOR = /(?<![0-9])\.((?:\\[0-9a-fA-F]{1,6}[ ]?|\\.|[A-Za-z0-9_-])+)/g;
// The original extraction filter, the one that let the regression through.
const OLD_FILTER = /^[a-z0-9!:./[\]#%@-]+$/;

function unescapeCss(ident: string): string {
  return ident.replace(
    /\\(?:([0-9a-fA-F]{1,6}) ?|(.))/g,
    (_m, hex: string | undefined, ch: string | undefined) =>
      hex ? String.fromCodePoint(parseInt(hex, 16)) : (ch ?? ""),
  );
}

function sourceFiles(): string[] {
  return (readdirSync(ROOT, { recursive: true, encoding: "utf8" }) as string[])
    .filter((f) => !/(^|[\\/])(vendor|dist|node_modules)[\\/]/.test(f))
    .filter((f) => /\.(html|js|vue|ts)$/.test(f))
    .map((f) => join(ROOT, f))
    .filter((p) => statSync(p).isFile());
}

function arbitraryUtilities(): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const f of sourceFiles()) {
    for (const m of readFileSync(f, "utf8").matchAll(CLASS_ATTR)) {
      for (const token of (m[1] ?? "").split(/\s+/)) {
        if (token.includes("[") && IS_ARBITRARY.test(token)) {
          found.set(token, [...(found.get(token) ?? []), relative(ROOT, f)]);
        }
      }
    }
  }
  return found;
}

let compiled: Set<string>;
let arbitrary: Map<string, string[]>;

beforeAll(() => {
  const css = readFileSync(SHEET, "utf8");
  compiled = new Set([...css.matchAll(SELECTOR)].map((m) => unescapeCss(m[1] ?? "")));
  arbitrary = arbitraryUtilities();
});

describe("precompiled Tailwind sheet", () => {
  it("exists and is not empty", () => {
    expect(existsSync(SHEET), `${SHEET} missing: node tools/generate_tailwind_css.mts`).toBe(true);
    expect(statSync(SHEET).size).toBeGreaterThan(20_000);
  });

  it("the markup does use arbitrary values (guard for the extraction itself)", () => {
    expect(arbitrary.size).toBeGreaterThanOrEqual(20);
  });

  it("every arbitrary utility of the markup is compiled", () => {
    const missing = [...arbitrary]
      .filter(([cls]) => !compiled.has(cls))
      .map(([cls, f]) => `${cls} (e.g. ${f[0]})`);
    expect(
      missing,
      "written in the markup but absent from the sheet: no effect. Regenerate: node tools/generate_tailwind_css.mts",
    ).toEqual([]);
  });

  it("the forms the old filter rejected are present, then compiled", () => {
    const forms = [...arbitrary.keys()].filter((c) => !OLD_FILTER.test(c));
    expect(forms.length, "the regression guard no longer bites").toBeGreaterThanOrEqual(8);
    expect(forms.filter((c) => !compiled.has(c))).toEqual([]);
  });

  it("every referenced arbitrary animation has its @keyframes", () => {
    const style = join(ROOT, "css", "style.css");
    const all = [SHEET, style]
      .filter((f) => existsSync(f))
      .map((f) => readSheet(f))
      .join("\n");
    const defined = new Set([...all.matchAll(/@keyframes\s+([A-Za-z0-9_-]+)/g)].map((m) => m[1]));
    const referenced = new Set(
      [...[...arbitrary.keys()].join(" ").matchAll(/animate-\[([A-Za-z][A-Za-z0-9_-]*)_/g)].map((m) => m[1]),
    );
    expect(referenced.size, "no arbitrary animation found in the markup").toBeGreaterThan(0);
    expect([...referenced].filter((n) => !defined.has(n))).toEqual([]);
  });
});
