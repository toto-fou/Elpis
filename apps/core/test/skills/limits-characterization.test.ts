// SPDX-License-Identifier: MIT
/** apps/core/test/skills/limits-characterization.test.ts — how the environment sets the size limits of skill files and packages. */
import { afterEach, describe, expect, it, vi } from "vitest";

const NAMES = [
  "SKILL_FILE_MAX_BYTES",
  "SKILL_ZIP_MAX_BYTES",
  "SKILL_ZIP_MAX_UNCOMPRESSED",
  "SKILL_ZIP_MAX_FILES",
] as const;
const DEFAULTS = [262_144, 26_214_400, 26_214_400, 500];

async function limits(): Promise<number[]> {
  vi.resetModules();
  const m = await import("../../src/skills/bibliotheque");
  return [m.SKILL_FILE_MAX_BYTES, m.SKILL_ZIP_MAX_BYTES, m.SKILL_ZIP_MAX_UNCOMPRESSED, m.SKILL_ZIP_MAX_FILES];
}

afterEach(() => vi.unstubAllEnvs());

describe("size limits from the environment", () => {
  it("unset: the defaults", async () => {
    for (const n of NAMES) vi.stubEnv(n, undefined);
    expect(await limits()).toEqual(DEFAULTS);
  });

  // text -> limit of SKILL_FILE_MAX_BYTES
  const READ: [string, number][] = [
    ["1000", 1000],
    [" 1000 ", 1000],
    ["+1000", 1000],
    ["0", 0],
  ];
  it.each(READ)("%j", async (text, expected) => {
    vi.stubEnv("SKILL_FILE_MAX_BYTES", text);
    expect((await limits())[0]).toBe(expected);
  });

  it("a stored zero is the limit, not the default", async () => {
    vi.stubEnv("SKILL_ZIP_MAX_FILES", "0");
    expect((await limits())[3]).toBe(0);
  });

  const DEFAULT_FORMS = ["", "  ", "12abc", "1.5", "1e3", "abc", "0x10", "1_000"];
  it.each(DEFAULT_FORMS.flatMap((text) => NAMES.map((name, i) => [name, text, i] as const)))(
    "%s = %j gives the default",
    async (name, text, i) => {
      vi.stubEnv(name, text);
      expect((await limits())[i]).toBe(DEFAULTS[i]);
    },
  );
});
