// SPDX-License-Identifier: MIT
/** packages/mcp/test/file-reference-first-line.test.ts — what a `${file:…}` reference of the manifest gives for each line ending in the file: its first line, trimmed. */
import "./environnement";

import { writeFileSync } from "node:fs";
import path from "node:path";

import { config } from "@elpis/config";
import { describe, expect, it } from "vitest";

import { substitute } from "../src";

const LS = String.fromCharCode(0x2028);
const PS = String.fromCharCode(0x2029);

/** File text → the value of `${file:…}`: CR, LF or CRLF ends the first line. */
const ROWS: [string, string][] = [
  ["tok\n", "tok"],
  ["tok", "tok"],
  ["  tok  \nsecond", "tok"],
  ["tok\r\nsecond", "tok"],
  ["tok\rsecond", "tok"],
  ["\ntok", ""],
  ["tok\u000bsecond", "tok\u000bsecond"],
  ["tok\u000csecond", "tok\u000csecond"],
  ["tok\u001csecond", "tok\u001csecond"],
  ["tok\u001dsecond", "tok\u001dsecond"],
  ["tok\u001esecond", "tok\u001esecond"],
  ["tok\u0085second", "tok\u0085second"],
  [`tok${LS}second`, `tok${LS}second`],
  [`tok${PS}second`, `tok${PS}second`],
  ["tok\u001fsecond", "tok\u001fsecond"],
];

describe("`${file:…}` reference: the file's first line", () => {
  it("per line ending", () => {
    const read = ROWS.map(([text], i) => {
      writeFileSync(path.join(config.DATA_DIR, `f${i}`), text);
      const warnings: string[] = [];
      return [substitute(`\${file:f${i}}`, warnings), warnings];
    });
    expect(read).toEqual(ROWS.map(([, value]) => [value, []]));
  });
});
