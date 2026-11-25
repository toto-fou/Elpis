// SPDX-License-Identifier: MIT
/** packages/config/test/error-paths.test.ts — fallbacks are narrowed and traced; unexpected failures are warned. */
import { DOSSIER_TEST } from "./environnement";

import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";

import { brancherJournal } from "@elpis/commun";

import { asInt, isExpectedReadError, readJsonFile, withFallback } from "../src/brut";
import { lireJetonLocal } from "../src/reglages";

const levels: string[] = [];
const log =
  (level: string) =>
  (...a: unknown[]) =>
    void levels.push(`${level} ${a.join(" ")}`);

afterEach(() => {
  levels.length = 0;
  brancherJournal(null);
});
afterAll(() => rmSync(DOSSIER_TEST, { recursive: true, force: true }));

function capture(): void {
  brancherJournal(() => ({ debug: log("debug"), info: log("info"), warn: log("warn"), error: log("error") }));
}

describe("config fallbacks", () => {
  it("an invalid integer falls back and is traced at debug", () => {
    capture();
    expect(asInt("abc", 7)).toBe(7);
    expect(levels[0]).toMatch(/^debug \[config\] integer coercion/u);
  });

  it("a malformed json file reads as empty and is warned", () => {
    capture();
    mkdirSync(DOSSIER_TEST, { recursive: true });
    const file = path.join(DOSSIER_TEST, "bad.json");
    writeFileSync(file, "{not json");
    expect(readJsonFile(file)).toEqual({});
    expect(levels[0]).toMatch(/^warn \[config\] read json file/u);
  });

  it("a missing json file reads as empty and is traced at debug", () => {
    capture();
    expect(readJsonFile(path.join(DOSSIER_TEST, "never-there.json"))).toEqual({});
    expect(levels.filter((l) => l.startsWith("warn"))).toEqual([]);
  });

  it("an unreadable token file (EACCES) reads as empty and is warned", () => {
    capture();
    mkdirSync(DOSSIER_TEST, { recursive: true });
    const file = path.join(DOSSIER_TEST, "locked-token");
    writeFileSync(file, "secret");
    chmodSync(file, 0o000);
    if (process.getuid?.() === 0) return;
    expect(lireJetonLocal(file)).toBe("");
    expect(levels[0]).toMatch(/^warn \[config\] read local token file.*EACCES/u);
  });

  it("an ERR_* code is not an expected read error", () => {
    expect(isExpectedReadError(Object.assign(new Error("x"), { code: "ERR_INVALID_ARG_TYPE" }))).toBe(false);
    expect(isExpectedReadError(Object.assign(new Error("x"), { code: "EACCES" }))).toBe(true);
  });

  it("a missing token file reads as empty and is traced at debug", () => {
    capture();
    expect(lireJetonLocal(path.join(DOSSIER_TEST, "absent-token"))).toBe("");
    expect(levels[0]).toMatch(/^debug \[config\] read local token file.*ENOENT/u);
  });

  it("an unexpected failure still falls back but is warned, never silent", () => {
    capture();
    const out = withFallback(
      "[config] probe",
      () => {
        throw new TypeError("bug");
      },
      "fallback",
    );
    expect(out).toBe("fallback");
    expect(levels[0]).toMatch(/^warn \[config\] probe: TypeError: bug/u);
  });

  it("a legitimate undefined result is not mistaken for a failure", () => {
    expect(withFallback("[config] probe", () => undefined, "fallback")).toBeUndefined();
  });
});
