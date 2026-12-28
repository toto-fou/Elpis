// SPDX-License-Identifier: MIT
/** packages/common/test/legacy/barres.test.ts — `rstripPy(s, "/")` and `lstripPy(s, "/")`: same results as the regexes they replace, pathological input in linear time. */
import { describe, expect, it } from "vitest";

import { lstripPy, rstripPy, stripPy } from "../../src/legacy/python";

/** Tous les textes de 0 à `n` caractères sur `alphabet`. */
function textes(alphabet: readonly string[], n: number): string[] {
  let niveau = [""];
  const tous = [""];
  for (let i = 0; i < n; i++) {
    niveau = niveau.flatMap((t) => alphabet.map((c) => t + c));
    tous.push(...niveau);
  }
  return tous;
}

describe("barres retirées sans regex", () => {
  it('rstripPy(s, "/") : barres finales seulement', () => {
    expect(rstripPy("http://h:1/", "/")).toBe("http://h:1");
    expect(rstripPy("http://h:1///", "/")).toBe("http://h:1");
    expect(rstripPy("http://h/a/b", "/")).toBe("http://h/a/b");
    expect(rstripPy("http://q/a//b/", "/")).toBe("http://q/a//b");
    expect(rstripPy("//a//b/", "/")).toBe("//a//b");
    expect(rstripPy("a/\n", "/")).toBe("a/\n");
    expect(rstripPy("///", "/")).toBe("");
    expect(rstripPy("", "/")).toBe("");
  });

  it('lstripPy(s, "/") : barres de tête seulement, blancs gardés ; stripPy(s) : blancs des deux bouts', () => {
    expect(lstripPy("/a/b/", "/")).toBe("a/b/");
    expect(lstripPy("///a//b///", "/")).toBe("a//b///");
    expect(lstripPy(" /a/ ", "/")).toBe(" /a/ ");
    expect(lstripPy("a", "/")).toBe("a");
    expect(lstripPy("///", "/")).toBe("");
    expect(lstripPy("", "/")).toBe("");
    expect(stripPy(" \t a \n")).toBe("a");
  });

  it("mêmes résultats que /\\/+$/ et /^\\/+/ sur tous les textes courts", () => {
    const ecarts = textes(["/", "a", "\n", "é", "\uD800", "\\", " "], 5).filter(
      (t) =>
        rstripPy(t, "/") !== t.replace(/\/+$/u, "") ||
        rstripPy(t, "/") !== t.replace(/\/+$/, "") ||
        lstripPy(t, "/") !== t.replace(/^\/+/u, "") ||
        lstripPy(t, "/") !== t.replace(/^\/+/, ""),
    );
    expect(ecarts).toEqual([]);
  });

  it("reste linéaire sur 100 000 barres", () => {
    const t0 = performance.now();
    expect(rstripPy(`${"/".repeat(100_000)}x`, "/").length).toBe(100_001);
    expect(rstripPy("x" + "/".repeat(100_000), "/")).toBe("x");
    expect(lstripPy(`a${"/".repeat(100_000)}b`, "/").length).toBe(100_002);
    expect(lstripPy("/".repeat(100_000) + "a", "/")).toBe("a");
    expect(performance.now() - t0).toBeLessThan(1000);
  });
});
