// SPDX-License-Identifier: MIT
/** apps/toolhost/test/browser-idle-config.test.ts — how long a sandbox's browser relay stays bound without a call, for each form of `browser.sandbox_idle_minutes` in config.json. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { afterAll, describe, expect, it } from "vitest";

import { bindingLifetimeMs } from "../src/mcp/browser/sandbox-service";

const folder = mkdtempSync(path.join(tmpdir(), "browser-idle-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

/** `browser.sandbox_idle_minutes` as written (`undefined`: absent) → the binding's lifetime in seconds. */
const ROWS: [unknown, number][] = [
  [undefined, 900],
  [15, 900],
  [2, 120],
  [2.5, 150],
  [0, 1],
  [-3, 1],
  ["5", 300],
  [" 5 ", 300],
  [".5", 30],
  ["1e1", 600],
  ["0x10", 900],
  ["abc", 900],
  ["", 900],
  [null, 900],
  [true, 900],
  [false, 900],
  [[], 900],
  [[5], 900],
];

describe("browser relay lifetime without a call", () => {
  it("per form of `browser.sandbox_idle_minutes`", () => {
    const file = path.join(folder, "config.json");
    const restore = surchargerConfig({ CONFIG_JSON_PATH: file });
    try {
      const seconds = ROWS.map(([v]) => {
        writeFileSync(file, JSON.stringify(v === undefined ? {} : { browser: { sandbox_idle_minutes: v } }));
        invalidateConfigCache();
        return bindingLifetimeMs() / 1000;
      });
      expect(seconds).toEqual(ROWS.map(([, s]) => s));
      writeFileSync(file, JSON.stringify({ browser: "x" }));
      invalidateConfigCache();
      expect(bindingLifetimeMs() / 1000).toBe(900);
    } finally {
      restore();
      invalidateConfigCache();
    }
  });
});
