// SPDX-License-Identifier: MIT
/** apps/core/test/accounts/json-text.test.ts — config.json and an account's config file as the account config routes read them, per text form. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { lireConfigInstance, lireJsonFichier } from "../../src/accounts/http-routes";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "elpis-accounts-json-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** A read value with its numbers as plain JS numbers. */
const plain = (v: unknown): unknown => JSON.parse(JSON.stringify(v)) as unknown;

// file text -> [config.json reading, account file reading]
const FORMS: [string, string | null, unknown, unknown][] = [
  ["missing file", null, {}, {}],
  ["not JSON", "{oops", {}, {}],
  ["empty", "", {}, {}],
  ["not an object", "[1, 2]", {}, [1, 2]],
  [
    "non-ASCII",
    '{"ui": {"title": "Été 日本"}}',
    { ui: { title: "Été 日本" } },
    { ui: { title: "Été 日本" } },
  ],
  [
    "escaped non-ASCII",
    '{"ui": {"title": "\\u00c9t\\u00e9"}}',
    { ui: { title: "Été" } },
    { ui: { title: "Été" } },
  ],
  [
    "whole-number float",
    '{"llm": {"temperature": 1.0}}',
    { llm: { temperature: 1 } },
    { llm: { temperature: 1 } },
  ],
  [
    "bare NaN beside a readable key",
    '{"llm": {"temperature": NaN}, "ui": {"title": "x"}}',
    { llm: { temperature: null }, ui: { title: "x" } },
    { llm: { temperature: null }, ui: { title: "x" } },
  ],
  ["two-space file with a final newline", '{\n  "a": 1\n}\n', { a: 1 }, { a: 1 }],
];

describe("JSON files read by the account config routes", () => {
  it.each(FORMS)("%s", async (_name, text, instance, account) => {
    const path = join(dir, "f.json");
    if (text !== null) writeFileSync(path, text, "utf-8");
    expect([plain(await lireConfigInstance(path)), plain(await lireJsonFichier(path))]).toEqual([
      instance,
      account,
    ]);
  });
});
