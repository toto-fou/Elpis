// SPDX-License-Identifier: MIT
/** apps/frontend/test/css/declared-transitions.test.ts — every named Vue transition of the markup has its CSS classes (enter/leave-active, move for a group) and is neutralised under prefers-reduced-motion (WCAG 2.3.3). */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { beforeAll, describe, expect, it } from "vitest";
import { readSheet } from "./sheet";

const ROOT = join(import.meta.dirname, "../..");
const TAG = /<(transition(?:-group)?)\b[^>]*?\bname\s*=\s*["']([A-Za-z0-9_-]+)["']/gi;

function read(path: string): string {
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}

/** Application CSS: main sheet, skins, page sheets (`src/styles`) and the pages' <style> blocks. */
function sheets(): string {
  const cssIn = (d: string): string[] =>
    existsSync(d)
      ? readdirSync(d)
          .filter((f) => f.endsWith(".css"))
          .sort()
          .map((f) => join(d, f))
      : [];
  const parts = [
    join(ROOT, "css", "style.css"),
    ...cssIn(join(ROOT, "css", "skins")),
    ...cssIn(join(ROOT, "src", "styles")),
  ].map((f) => (f.endsWith("style.css") ? readSheet(f) : read(f)));
  for (const page of ["index.html", "admin.html"]) {
    for (const m of read(join(ROOT, page)).matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g))
      parts.push(m[1] ?? "");
  }
  return parts.join("\n");
}

function markupFiles(): string[] {
  return (readdirSync(ROOT, { recursive: true, encoding: "utf8" }) as string[])
    .filter((f) => !/(^|[\\/])(vendor|dist|node_modules)[\\/]/.test(f))
    .filter((f) => /\.(html|vue)$/.test(f))
    .sort()
    .map((f) => join(ROOT, f))
    .filter((p) => statSync(p).isFile());
}

function usedTransitions(): Map<string, { group: boolean; files: string[] }> {
  const found = new Map<string, { group: boolean; files: string[] }>();
  for (const f of markupFiles()) {
    for (const m of readFileSync(f, "utf8").matchAll(TAG)) {
      const name = m[2] ?? "";
      const e = found.get(name) ?? { group: false, files: [] };
      e.group = e.group || (m[1] ?? "").toLowerCase().endsWith("-group");
      e.files.push(relative(ROOT, f));
      found.set(name, e);
    }
  }
  return found;
}

/** Extents of the `@media (prefers-reduced-motion: reduce)` blocks, braces counted. */
function reducedBlocks(css: string): [number, number][] {
  const extents: [number, number][] = [];
  for (const m of css.matchAll(/@media[^{]*prefers-reduced-motion[^{]*\{/g)) {
    let i = m.index + m[0].length;
    let depth = 1;
    while (i < css.length && depth) {
      if (css[i] === "{") depth++;
      else if (css[i] === "}") depth--;
      i++;
    }
    extents.push([m.index, i]);
  }
  return extents;
}

let outsideReduced: string;
let insideReduced: string;
let transitions: Map<string, { group: boolean; files: string[] }>;

beforeAll(() => {
  const css = sheets();
  const blocks = reducedBlocks(css);
  insideReduced = blocks.map(([a, b]) => css.slice(a, b)).join("\n");
  let pos = 0;
  const rest: string[] = [];
  for (const [a, b] of blocks) {
    rest.push(css.slice(pos, a));
    pos = b;
  }
  rest.push(css.slice(pos));
  outsideReduced = rest.join("\n");
  transitions = usedTransitions();
});

describe("named Vue transitions", () => {
  it("the markup does declare transitions (guard)", () => {
    expect(transitions.size).toBeGreaterThanOrEqual(5);
  });

  it("each transition has enter-active and leave-active outside the reduced-motion block", () => {
    const missing: string[] = [];
    for (const [name, info] of [...transitions].sort()) {
      for (const phase of ["enter-active", "leave-active"]) {
        if (!outsideReduced.includes(`.${name}-${phase}`))
          missing.push(`.${name}-${phase} (in ${info.files[0]})`);
      }
    }
    expect(missing, "empty classes set by Vue: nothing will animate").toEqual([]);
  });

  it("each transition-group has its move class", () => {
    const missing = [...transitions]
      .filter(([name, info]) => info.group && !outsideReduced.includes(`.${name}-move`))
      .map(([name]) => `.${name}-move`);
    expect(missing).toEqual([]);
  });

  it("each transition is neutralised under prefers-reduced-motion", () => {
    expect(insideReduced, "@media (prefers-reduced-motion: reduce) block not found").not.toBe("");
    const forgotten = [...transitions.keys()]
      .sort()
      .filter(
        (name) =>
          !insideReduced.includes(`.${name}-enter-active`) &&
          !insideReduced.includes(`.${name}-leave-active`),
      );
    expect(forgotten).toEqual([]);
  });
});
