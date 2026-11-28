// SPDX-License-Identifier: MIT
/** packages/config/test/config-json-spelling.test.ts — how config.json is read for a rewrite and written back: numbers, non-ASCII text, non-finite values, lone surrogates, the final newline. */
import { DOSSIER_TEST } from "./environnement";

import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  lireConfigDisque,
  mettreAJourConfigJson,
  reinitialiserCaches,
  surchargerConfig,
  writeConfigJson,
} from "../src/index";

let file = "";
let restore: () => void = () => undefined;

beforeEach(() => {
  file = path.join(realpathSync(mkdtempSync(path.join(DOSSIER_TEST, "spelling-"))), "config.json");
  restore = surchargerConfig({ CONFIG_JSON_PATH: file });
  reinitialiserCaches();
});

afterEach(() => {
  restore();
  reinitialiserCaches();
});

afterAll(() => {
  rmSync(DOSSIER_TEST, { recursive: true, force: true });
});

async function rewrite(text: string, change: (cfg: Record<string, unknown>) => void): Promise<string> {
  writeFileSync(file, text);
  await mettreAJourConfigJson(change, (message) => new Error(message));
  return readFileSync(file, "utf8");
}

describe("config.json read for a rewrite", () => {
  it("a float written 1.0 and an integer beyond 2^53 are written back as read", async () => {
    expect(await rewrite('{"a": 1.0, "b": 12345678901234567890}', () => undefined)).toBe(
      '{\n  "a": 1.0,\n  "b": 12345678901234567890\n}',
    );
  });

  it("a value written 1.0 is not a plain number for the raw reader", () => {
    writeFileSync(file, '{"a": 1.0, "b": 2}');
    const cfg = lireConfigDisque();
    expect(typeof cfg?.["a"]).toBe("object");
    expect(cfg?.["b"]).toBe(2);
  });

  it("a bare NaN or Infinity is read and written back", async () => {
    expect(await rewrite('{"a": NaN, "b": [Infinity, -Infinity]}', () => undefined)).toBe(
      '{\n  "a": NaN,\n  "b": [\n    Infinity,\n    -Infinity\n  ]\n}',
    );
    writeFileSync(file, '{"a": NaN}');
    expect(Number(lireConfigDisque()?.["a"])).toBeNaN();
  });

  it("a text that is not JSON: the rewrite is refused and the raw reader gives null", async () => {
    await expect(rewrite("{nope", () => undefined)).rejects.toThrow(
      "config.json est illisible : corrigez-le avant d'enregistrer.",
    );
    expect(readFileSync(file, "utf8")).toBe("{nope");
    expect(lireConfigDisque()).toBeNull();
  });
});

describe("writeConfigJson", () => {
  it("non-ASCII text as is, two-space indent, no final newline", () => {
    writeConfigJson({ app: { name: "Élpis ✓" }, list: [1, 2.5], empty: {} });
    expect(readFileSync(file, "utf8")).toBe(
      '{\n  "app": {\n    "name": "Élpis ✓"\n  },\n  "list": [\n    1,\n    2.5\n  ],\n  "empty": {}\n}',
    );
  });

  it("a non-finite number is written as its Python literal", () => {
    writeConfigJson({ a: Number.NaN, b: -Infinity });
    expect(readFileSync(file, "utf8")).toBe('{\n  "a": NaN,\n  "b": -Infinity\n}');
  });

  it("a lone surrogate is refused and the file is left as it was", () => {
    writeFileSync(file, "{}");
    expect(() => writeConfigJson({ a: `x${String.fromCharCode(0xd800)}` })).toThrow();
    expect(readFileSync(file, "utf8")).toBe("{}");
  });
});
