// SPDX-License-Identifier: MIT
/** packages/config/test/error-outcomes.test.ts — what a config document refused at write or at read gives: the sentence and the file left alone. */
import { DOSSIER_TEST } from "./environnement";

import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { readJsonFile } from "../src/brut";
import { writeTextAtomic } from "../src/vivant";

afterAll(() => {
  rmSync(DOSSIER_TEST, { recursive: true, force: true });
});

function folder(): string {
  return realpathSync(mkdtempSync(path.join(DOSSIER_TEST, "erreurs-")));
}

describe("document refused at write", () => {
  it("a text with a lone surrogate is refused with its sentence; the existing file and the folder stay as they were", () => {
    const d = folder();
    const f = path.join(d, "config.json");
    writeFileSync(f, "{}");
    expect(() => writeTextAtomic(f, '{"a": "\ud800"}')).toThrow(
      "'utf-8' codec can't encode a lone surrogate",
    );
    expect(readFileSync(f, "utf-8")).toBe("{}");
    expect(existsSync(path.join(d, "fresh.json"))).toBe(false);
    expect(() => writeTextAtomic(path.join(d, "fresh.json"), "\udfff")).toThrow(
      "'utf-8' codec can't encode a lone surrogate",
    );
    expect(existsSync(path.join(d, "fresh.json"))).toBe(false);
  });
});

describe("file that is not UTF-8", () => {
  it("reads as an empty document, the file is left alone", () => {
    const d = folder();
    const f = path.join(d, "x.json");
    writeFileSync(f, Buffer.from([0x7b, 0xff, 0x7d]));
    expect(readJsonFile(f)).toEqual({});
    expect([...readFileSync(f)]).toEqual([0x7b, 0xff, 0x7d]);
  });
});
