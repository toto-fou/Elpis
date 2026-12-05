// SPDX-License-Identifier: MIT
/** packages/mcp/test/file-reference-first-line.test.ts — what a `${file:…}` reference of the manifest gives for each line ending in the file: its first line, trimmed. */
import "./environnement";

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { substitute } from "../src";

const root = mkdtempSync(path.join(tmpdir(), "elpis-file-reference-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const LS = String.fromCharCode(0x2028);
const PS = String.fromCharCode(0x2029);

/** File text → the value of `${file:…}`. */
const ROWS: [string, string][] = [
  ["tok\n", "tok"],
  ["tok", "tok"],
  ["  tok  \nsecond", "tok"],
  ["tok\r\nsecond", "tok"],
  ["tok\rsecond", "tok"],
  ["\ntok", ""],
  ["tok\u000bsecond", "tok"],
  ["tok\u000csecond", "tok"],
  ["tok\u001csecond", "tok"],
  ["tok\u001dsecond", "tok"],
  ["tok\u001esecond", "tok"],
  ["tok\u0085second", "tok"],
  [`tok${LS}second`, "tok"],
  [`tok${PS}second`, "tok"],
  ["tok\u001fsecond", "tok\u001fsecond"],
];

describe("`${file:…}` reference: the file's first line", () => {
  it("per line ending", () => {
    const read = ROWS.map(([text], i) => {
      writeFileSync(path.join(root, `f${i}`), text);
      const warnings: string[] = [];
      return [substitute(`\${file:f${i}}`, { root, warnings }), warnings];
    });
    expect(read).toEqual(ROWS.map(([, value]) => [value, []]));
  });
});
