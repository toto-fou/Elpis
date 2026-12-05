// SPDX-License-Identifier: MIT
/** apps/toolhost/test/service-token-readers.test.ts — the three readers of the local token file give the same token: the core's settings, the manifest's `${file:…}` reference and the tool host. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { calculerReglages } from "@elpis/config";
import { substitute } from "@elpis/mcp";
import { afterAll, describe, expect, it } from "vitest";

import { lireFichierJeton } from "../src/config";

const folder = mkdtempSync(path.join(tmpdir(), "service-token-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

const LS = String.fromCharCode(0x2028);

/** File text → the token: its first line (CR, LF or CRLF ends it), trimmed. */
const ROWS: [string, string][] = [
  ["tok\n", "tok"],
  ["  tok  \r\nsecond", "tok"],
  ["tok\rsecond", "tok"],
  ["\ntok", ""],
  ["﻿tok\n", "tok"],
  ["tok\u000bsecond", "tok\u000bsecond"],
  ["tok\u000csecond", "tok\u000csecond"],
  ["tok\u001csecond", "tok\u001csecond"],
  ["tok\u0085second", "tok\u0085second"],
  [`tok${LS}second`, `tok${LS}second`],
];

describe("local token file", () => {
  it("the core, the manifest and the tool host read the same token", () => {
    const file = path.join(folder, ".local_mcp_token");
    const read = ROWS.map(([text]) => {
      writeFileSync(file, text);
      const { reglages } = calculerReglages(
        { APP_DB_PATH: path.join(folder, "app.db") },
        {},
        folder,
        path.join(folder, "config.json"),
      );
      const warnings: string[] = [];
      return [
        reglages.LOCAL_MCP_TOKEN,
        substitute("${file:.local_mcp_token}", { root: folder, warnings }),
        lireFichierJeton(file),
        warnings,
      ];
    });
    expect(read).toEqual(ROWS.map(([, token]) => [token, token, token, []]));
  });
});
