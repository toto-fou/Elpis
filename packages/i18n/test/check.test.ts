// SPDX-License-Identifier: MIT
/** packages/i18n/test/check.test.ts — catalogue check: the shipped catalogues pass, then missing keys, parameters, plurals and the code's keys. */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { checkCatalogues, LANGUAGES, NAMESPACES } from "../src";
import type { KeysInCode, Language } from "../src";

const en: Language = {
  code: "en",
  name: "English",
  intl: "en",
  echarts: "EN",
  dir: "ltr",
  status: "stable",
};
const fr: Language = { ...en, code: "fr", name: "Français", intl: "fr" };
const de: Language = { ...en, code: "de", name: "Deutsch", intl: "de", status: "preview" };
const check = (cats: Record<string, Record<string, unknown>>, keys?: KeysInCode) =>
  checkCatalogues(cats, [en, fr, de], ["app"], keys);

describe("shipped catalogues", () => {
  it("each real language has every namespace and passes the check", () => {
    const cats: Record<string, Record<string, unknown>> = {};
    for (const l of LANGUAGES.filter((x) => x.status !== "pseudo")) {
      const namespaces: Record<string, unknown> = {};
      for (const ns of NAMESPACES) {
        const path = join(import.meta.dirname, "..", "locales", l.code, `${ns}.json`);
        namespaces[ns] = JSON.parse(readFileSync(path, "utf8")) as unknown;
      }
      cats[l.code] = namespaces;
    }
    expect(checkCatalogues(cats, LANGUAGES, NAMESPACES).errors).toEqual([]);
  });
});

describe("rules", () => {
  it("missing: an error for a stable language, a plain report for one in progress", () => {
    const r = check({ en: { app: { a: "A", b: "B" } }, fr: { app: { a: "A" } }, de: { app: {} } });
    expect(r.errors).toEqual(["fr app:b: to translate"]);
    expect(r.missing).toEqual(["de app:a: to translate", "de app:b: to translate"]);
  });

  it("different parameters, unknown key, a leaf that is not text", () => {
    const r = check({
      en: { app: { a: "Hi {{name}}", n: { x: "X" } } },
      fr: { app: { a: "Salut {{nom}}", n: { x: 3 }, z: "Z" } },
    });
    expect(r.errors).toContain("fr app:a: parameters {nom} instead of {name}");
    expect(r.errors).toContain("app:n.x: text expected");
    expect(r.errors).toContain("fr app:z: key missing from en");
  });

  it("a slot of the English text (markup) that a translation leaves out is an error", () => {
    const r = check({
      en: { app: { a: "Open the {link} page", b: "Hi {{name}}" } },
      fr: { app: { a: "Ouvrez la page", b: "Salut {{name}}" } },
    });
    expect(r.errors).toEqual(["fr app:a: parameters {} instead of {slot:link}"]);
    expect(check({ en: { app: { a: "Open {link}" } }, fr: { app: { a: "Ouvrez {link}" } } }).errors).toEqual(
      [],
    );
  });

  it("plurals: the language's forms required (many in French), foreign forms refused", () => {
    const base = { en: { app: { f_one: "{{count}} file", f_other: "{{count}} files" } } };
    expect(
      check({ ...base, fr: { app: { f_one: "{{count}} fichier", f_other: "{{count}} fichiers" } } }).errors,
    ).toEqual(["fr app:f_many: to translate"]);
    const full = {
      f_one: "{{count}} fichier",
      f_many: "{{count}} de fichiers",
      f_other: "{{count}} fichiers",
    };
    expect(check({ ...base, fr: { app: full } }).errors).toEqual([]);
    expect(check({ ...base, fr: { app: { ...full, f_two: "deux" } } }).errors).toEqual([
      "fr app:f_two: plural form unknown to fr",
    ]);
    expect(check({ en: { app: { f_one: "one" } }, fr: { app: {} } }).errors).toContain(
      "en app:f_other: plural form missing",
    );
  });

  it("plurals: {{count}} left out of a form, _zero accepted everywhere, unknown parameter refused", () => {
    const base = { en: { app: { f_one: "One file", f_other: "{{count}} files", f_zero: "No file" } } };
    const frForms = { f_one: "Un fichier", f_many: "{{count}} de fichiers", f_other: "{{count}} fichiers" };
    expect(check({ ...base, fr: { app: frForms } }).errors).toEqual([]);
    expect(check({ ...base, fr: { app: { ...frForms, f_zero: "Aucun fichier" } } }).errors).toEqual([]);
    expect(check({ ...base, fr: { app: { ...frForms, f_other: "{{n}} fichiers" } } }).errors).toEqual([
      "fr app:f_other: parameters {n} instead of {count}",
    ]);
  });

  it("keys of the code: unused by the code, passed to t() but unknown to the catalogue", () => {
    const cats = { en: { app: { a: "A", b: "B" } }, fr: { app: { a: "A", b: "B" } } };
    expect(
      check(cats, { quoted: new Set(["app:a", "app:c", "app:d"]), called: new Set(["app:c"]) }).errors,
    ).toEqual(["app:b: key the code does not use", "app:c: key used by the code, missing from en"]);
  });
});
