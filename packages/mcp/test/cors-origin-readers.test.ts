// SPDX-License-Identifier: MIT
/** packages/mcp/test/cors-origin-readers.test.ts — the two readers of `app.cors_origins` for each form: the web app's CORS origins and the origins the MCP endpoints allow. */
import { DOSSIER_TEST } from "./environnement";

import { writeFileSync } from "node:fs";
import path from "node:path";

import { corsOrigins, invalidateConfigCache } from "@elpis/config";
import { afterEach, describe, expect, it } from "vitest";

import { allowedOrigins } from "../src";

/** `app.cors_origins` as written (`undefined`: absent) → [web app's CORS origins, MCP allowed origins sorted]. */
const ROWS: [unknown, string[], string[]][] = [
  [undefined, [], []],
  [null, [], []],
  ["", [], []],
  ["  ", [], []],
  ["https://a.example, https://b.example", [], ["https://a.example", "https://b.example"]],
  [" https://a.example ", [], ["https://a.example"]],
  [
    ["https://a.example", " https://b.example ", ""],
    ["https://a.example", " https://b.example ", ""],
    ["https://a.example", "https://b.example"],
  ],
  [["https://a.example", 5], ["https://a.example"], []],
  [["https://a.example", null], ["https://a.example"], ["https://a.example"]],
  [["https://a.example", "  "], ["https://a.example", "  "], ["https://a.example"]],
  [["https://a.example", { o: 1 }, "https://b.example"], ["https://a.example", "https://b.example"], []],
  [["*"], ["*"], ["*"]],
  [[], [], []],
  [5, [], []],
  [{}, [], []],
  [true, [], []],
];

afterEach(() => {
  writeFileSync(path.join(DOSSIER_TEST, "config.json"), "{}");
  invalidateConfigCache();
});

describe("`app.cors_origins`: web app CORS and MCP allowed origins", () => {
  it("per form", () => {
    const read = ROWS.map(([v]) => {
      writeFileSync(
        path.join(DOSSIER_TEST, "config.json"),
        JSON.stringify(v === undefined ? {} : { app: { cors_origins: v } }),
      );
      invalidateConfigCache();
      return [corsOrigins(), [...allowedOrigins()].sort()];
    });
    expect(read).toEqual(ROWS.map(([, web, mcp]) => [web, mcp]));
  });
});
