// SPDX-License-Identifier: MIT
/** packages/i18n/test/languages.test.ts — language registry, the `i18n` section read from outside, languages offered and language kept. */
import { existsSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  DEFAULT_INSTANCE_LANGUAGE,
  INSTANCE_LANGUAGE_CODES,
  isLanguageCode,
  LANGUAGES,
  offeredLanguages,
  readLanguageConfig,
  REFERENCE_LANGUAGE,
  resolveLanguage,
} from "../src";

const codes = (raw: unknown): string[] => offeredLanguages(readLanguageConfig(raw)).map((l) => l.code);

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
    expect(codes(undefined)).toEqual(["fr"]);
  });

  it("unknown values dropped, the default always offered, preview only when true", () => {
    expect(readLanguageConfig({ default_language: "en", preview: "yes" })).toEqual({
      default_language: "en",
      preview: false,
    });
    expect(codes({ default_language: "en" })).toEqual(["fr", "en"]);
    expect(readLanguageConfig({ default_language: "en-XA" }).default_language).toBe("fr");
    expect(readLanguageConfig({ default_language: "xx" }).default_language).toBe("fr");
    expect(readLanguageConfig([]).default_language).toBe("fr");
  });

  it("the preview adds the languages in progress, never the pseudo-language", () => {
    expect(codes({ preview: true })).toEqual(["fr", "en"]);
  });

  it("language kept: the choice when offered, otherwise the instance's", () => {
    const off = readLanguageConfig(undefined);
    const preview = readLanguageConfig({ preview: true });
    expect(resolveLanguage("en", off)).toBe("fr");
    expect(resolveLanguage("en", preview)).toBe("en");
    expect(resolveLanguage("", preview)).toBe("fr");
    expect(resolveLanguage(null, preview)).toBe("fr");
    expect(resolveLanguage("xx", preview)).toBe("fr");
  });
});
