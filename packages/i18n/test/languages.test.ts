// SPDX-License-Identifier: MIT
/** packages/i18n/test/languages.test.ts — language registry, the `i18n` section read from outside, languages offered and language kept. */
import { existsSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, onTestFinished, vi } from "vitest";

import {
  DEFAULT_INSTANCE_LANGUAGE,
  INSTANCE_LANGUAGE_CODES,
  isLanguageCode,
  LANGUAGES,
  offeredLanguages,
  readLanguageConfig,
  REFERENCE_LANGUAGE,
} from "../src";
import type * as Registry from "../src";

const codes = (raw: unknown): string[] => offeredLanguages(readLanguageConfig(raw)).map((l) => l.code);
const STABLE = LANGUAGES.filter((l) => l.status === "stable").map((l) => l.code);

/** The package read with one more language, in progress (Klingon: no one will add it). */
async function withKlingon(): Promise<typeof Registry> {
  const klingon = { ...LANGUAGES[1], code: "tlh", name: "tlhIngan Hol", intl: "tlh", status: "preview" };
  vi.resetModules();
  vi.doMock("../languages.json", () => ({ default: [...LANGUAGES, klingon] }));
  onTestFinished(() => {
    vi.doUnmock("../languages.json");
    vi.resetModules();
  });
  return import("../src");
}

describe("registry", () => {
  it("unique codes, valid Intl locales, known statuses, the reference and the default present", () => {
    expect(new Set(LANGUAGES.map((l) => l.code)).size).toBe(LANGUAGES.length);
    for (const l of LANGUAGES) {
      expect(Intl.getCanonicalLocales(l.intl), l.code).toHaveLength(1);
      expect(["stable", "preview", "pseudo"], l.code).toContain(l.status);
      expect(["ltr", "rtl"], l.code).toContain(l.dir);
      expect(l.name.trim(), l.code).not.toBe("");
      if (l.status === "pseudo") expect(isLanguageCode(l.source), l.code).toBe(true);
    }
    expect(isLanguageCode(REFERENCE_LANGUAGE)).toBe(true);
    expect(INSTANCE_LANGUAGE_CODES).toContain(DEFAULT_INSTANCE_LANGUAGE);
    expect(INSTANCE_LANGUAGE_CODES).not.toContain("en-XA");
    expect(isLanguageCode("xx")).toBe(false);
    expect(isLanguageCode(3)).toBe(false);
  });
});

describe("instance settings", () => {
  it("each library code has its file: ECharts, Monaco", () => {
    const root = join(import.meta.dirname, "..", "..", "..", "node_modules");
    for (const l of LANGUAGES) {
      expect(existsSync(join(root, "echarts", "i18n", `lang${l.echarts}.js`)), l.code).toBe(true);
      if (l.monaco)
        expect(
          existsSync(join(root, "monaco-editor", "esm", "vs", "nls", "lang", `${l.monaco}.js`)),
          l.code,
        ).toBe(true);
    }
  });

  it("no section: the default language, no preview, only the finished languages offered", () => {
    expect(readLanguageConfig(undefined)).toEqual({ default_language: "fr", preview: false });
    expect(codes(undefined)).toEqual(STABLE);
  });

  it("unknown values dropped, the default always offered, preview only when true", () => {
    expect(readLanguageConfig({ default_language: "en", preview: "yes" })).toEqual({
      default_language: "en",
      preview: false,
    });
    expect(readLanguageConfig({ default_language: "en-XA" }).default_language).toBe("fr");
    expect(readLanguageConfig({ default_language: "xx" }).default_language).toBe("fr");
    expect(readLanguageConfig([]).default_language).toBe("fr");
  });

  it("the languages in progress are offered with the preview, or as the instance's own; never the pseudo-language", async () => {
    const i18n = await withKlingon();
    const offered = (raw: unknown): string[] =>
      i18n.offeredLanguages(i18n.readLanguageConfig(raw)).map((l) => l.code);
    expect(offered(undefined)).toEqual(STABLE);
    expect(offered({ default_language: "tlh" })).toEqual([...STABLE, "tlh"]);
    expect(offered({ preview: true })).toEqual([...STABLE, "tlh"]);
  });

  it("language kept: the choice when offered, otherwise the instance's", async () => {
    const i18n = await withKlingon();
    const off = i18n.readLanguageConfig(undefined);
    const preview = i18n.readLanguageConfig({ preview: true });
    expect(i18n.resolveLanguage("en", off)).toBe("en");
    expect(i18n.resolveLanguage("tlh", off)).toBe("fr");
    expect(i18n.resolveLanguage("tlh", preview)).toBe("tlh");
    for (const choice of ["", null, "xx", "en-XA"]) expect(i18n.resolveLanguage(choice, preview)).toBe("fr");
  });
});
