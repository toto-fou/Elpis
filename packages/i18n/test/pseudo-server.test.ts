// SPDX-License-Identifier: MIT
/** packages/i18n/test/pseudo-server.test.ts — pseudo-language (parameters and tags kept) and the server's texts per language. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { pseudoCatalogue, pseudoText } from "../src";
import { createServerTranslator } from "../src/server";

describe("pseudo-language", () => {
  it("accents the letters, keeps parameters, slots, nesting and tags, lengthens by a third", () => {
    expect(pseudoText("Hello {{name}}")).toBe("[Ĥéĺĺó {{name}}~~]");
    expect(pseudoText("Go <b>{link}</b> $t(chat:ok)")).toBe("[Ĝó <b>{link}</b> $t(chat:ok)~]");
    expect(pseudoText("")).toBe("[]");
  });

  it("an unclosed mark repeated many times stays fast and is accented as text", () => {
    const n = 30_000;
    const start = performance.now();
    const out = pseudoText("{{".repeat(n) + "$t(".repeat(n) + "<".repeat(n) + "{a".repeat(n));
    expect(performance.now() - start).toBeLessThan(1000);
    expect(out.startsWith("[{{{{")).toBe(true);
    expect(out).toContain("$ţ($ţ(");
  });

  it("walks the whole catalogue without touching the keys", () => {
    expect(pseudoCatalogue({ a: { b: "ab" }, c: "c" })).toEqual({ a: { b: "[áƀ~]" }, c: "[ç~]" });
  });
});

describe("server texts", () => {
  const texts = createServerTranslator(join(import.meta.dirname, "..", "locales"));

  it("each language from its catalogue, English for the pseudo-language and an unknown code", () => {
    expect(texts("fr")("boot:diagnostic.actions")).toBe("Actions à tenter :");
    expect(texts("en")("boot:diagnostic.actions")).toBe("Things to try:");
    for (const code of ["en-XA", "xx"]) expect(texts(code)("boot:diagnostic.actions")).toBe("Things to try:");
  });

  it("a number with decimals takes the marks of the language, every digit kept; a whole number and a text stay as given", () => {
    const written = (code: string, value: number | string): string =>
      texts(code)("common:crop.percent", { value });
    expect(written("fr", 12.345678)).toBe("12,345678 %");
    expect(written("en", 12.345678)).toBe("12.345678%");
    expect(written("fr", 1234.5)).toMatch(/^1\s234,5 %$/u);
    expect(written("fr", 8443)).toBe("8443 %");
    expect(written("fr", "0.4.18")).toBe("0.4.18 %");
  });

  it("a catalogue that does not parse stops the start", () => {
    const dir = mkdtempSync(join(tmpdir(), "elpis-locales-"));
    mkdirSync(join(dir, "en"));
    writeFileSync(join(dir, "en", "boot.json"), '{ "app": ');
    expect(() => createServerTranslator(dir)).toThrow(SyntaxError);
    rmSync(dir, { recursive: true, force: true });
  });
});
