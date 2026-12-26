// SPDX-License-Identifier: MIT
/** packages/office/test/architecture.test.ts — the folders of the engine are layers: each one uses only those before it, so that a change is felt in one direction. */
import { globSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";

import { expect, it } from "vitest";

const SOURCE = join(import.meta.dirname, "../src");
/** The folders, from the base to the three formats, which do not know each other. */
const LAYERS = ["input", "ooxml", "text", "design", "charts", "sheets", "slides|documents", "pdf"];

const layerOf = (file: string): number =>
  LAYERS.findIndex((names) => names.split("|").includes(file.split("/")[0] ?? ""));

it("uses only the folders before it", () => {
  const wrong: string[] = [];
  for (const file of globSync("*/**/*.ts", { cwd: SOURCE }))
    for (const [, path = ""] of readFileSync(join(SOURCE, file), "utf8").matchAll(/from "(\.[^"]+)"/gu)) {
      const used = relative(SOURCE, join(SOURCE, dirname(file), path));
      const isInside = used.split("/")[0] === file.split("/")[0];
      if (!isInside && layerOf(used) >= layerOf(file)) wrong.push(`${file} uses ${used}`);
    }
  expect(wrong).toEqual([]);
});
