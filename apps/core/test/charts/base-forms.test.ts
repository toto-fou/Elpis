// SPDX-License-Identifier: MIT
/** apps/core/test/charts/base-forms.test.ts — the chart cache base as `CHART_CACHE_DIR` writes it (trailing slash, dot part, a base that is a link, `..`) and the temporary folder used without it: what the reader accepts and where the writer puts an account's folder. */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { lireCacheGraphique } from "../../src/charts/incrustation";
import { chartsDir } from "../../src/charts/moteur/cache";

/** Temporary root, written `{T}` in the rows: `real/bob/aaaaaaaaaaaa.json`, `real/sub`, and `link` → `real`. */
let T = "";
const KEYS = ["CHART_CACHE_DIR", "TMPDIR", "TEMP", "TMP"] as const;
const saved = new Map<string, string | undefined>();

const at = (s: string): string => s.replaceAll("{T}", T);

/** Environment of one row: the given keys set, the others of `KEYS` removed. */
function setEnv(values: Partial<Record<(typeof KEYS)[number], string>>): void {
  for (const k of KEYS) {
    const v = values[k];
    if (v === undefined) Reflect.deleteProperty(process.env, k);
    else process.env[k] = at(v);
  }
}

beforeAll(() => {
  for (const k of KEYS) saved.set(k, process.env[k]);
  T = realpathSync.native(mkdtempSync(path.join(tmpdir(), "elpis-chart-bases-")));
  mkdirSync(path.join(T, "real", "bob"), { recursive: true, mode: 0o700 });
  mkdirSync(path.join(T, "real", "sub"), { mode: 0o700 });
  writeFileSync(path.join(T, "real", "bob", "aaaaaaaaaaaa.json"), '{"a": 1}', { mode: 0o600 });
  symlinkSync(path.join(T, "real"), path.join(T, "link"));
});

afterAll(() => {
  for (const [k, v] of saved)
    if (v === undefined) Reflect.deleteProperty(process.env, k);
    else process.env[k] = v;
  rmSync(T, { recursive: true, force: true });
});

describe("CHART_CACHE_DIR → cached file read back, account folder written", () => {
  const rows: [string, string | null, string][] = [
    ["{T}/real", '{"a": 1}', "{T}/real/bob"],
    ["{T}/real/", '{"a": 1}', "{T}/real/bob"],
    ["{T}/real/.", '{"a": 1}', "{T}/real/bob"],
    ["{T}/real//", '{"a": 1}', "{T}/real/bob"],
    ["{T}/link", null, "{T}/link/bob"],
    ["{T}/link/", null, "{T}/link/bob"],
    ["{T}/link/.", null, "{T}/link/bob"],
    ["{T}/real/sub/..", '{"a": 1}', "{T}/real/sub/../bob"],
  ];
  it.each(rows)("%j → %j, %j", (base, read, written) => {
    setEnv({ CHART_CACHE_DIR: base });
    expect(lireCacheGraphique("bob", "aaaaaaaaaaaa")?.toString() ?? null).toBe(read);
    expect(chartsDir("bob").replaceAll(T, "{T}")).toBe(written);
  });
});

describe("without CHART_CACHE_DIR: the temporary folder", () => {
  const rows: [Partial<Record<(typeof KEYS)[number], string>>, string][] = [
    [{ TMPDIR: "{T}/tx", TEMP: "{T}/ta", TMP: "{T}/tb" }, "{T}/tx/elpis_charts/bob"],
    [{ TEMP: "{T}/ta", TMP: "{T}/tb" }, "{T}/ta/elpis_charts/bob"],
    [{ TMP: "{T}/tb" }, "{T}/tb/elpis_charts/bob"],
  ];
  it.each(rows)("%j → %j", (values, written) => {
    setEnv(values);
    expect(chartsDir("bob").replaceAll(T, "{T}")).toBe(written);
  });
});
