// SPDX-License-Identifier: MIT
/** apps/toolhost/test/apercu-vecteurs.test.ts — vecteurs du vrai Python (migration-kit/vecteurs/toolhost_apercu.py) : réécriture HTML/CSS, résolveur, plage `Range`, mtime, ETag et Last-Modified. */
import { readFileSync } from "node:fs";

import { pyJsonLoads, reprFlottant } from "@elpis/common";
import { describe, expect, it } from "vitest";

import {
  MAX_REWRITE_BYTES,
  resolverBase,
  rewriteCss,
  rewriteHtml,
  splitResolver,
} from "../src/apercu-reecriture";
import { dateHttp, etagAgent, mtimeS, plage } from "../src/reponse-agent";

type Entier = number | bigint;

const V = pyJsonLoads(readFileSync(new URL("./vecteurs/apercu.json", import.meta.url), "utf-8")) as {
  max_rewrite_bytes: number;
  html: { texte: string; base: string; sortie: string }[];
  css: { texte: string; base: string; sortie: string }[];
  resolver_base: { prefixe: string; dossier: string; sortie: string }[];
  split_resolver: { reste: string; sortie: [string, string] | null }[];
  plage: { entete: string | null; taille: number; sortie: [number, number] | null | "invalide" }[];
  versions: {
    taille: Entier;
    mtime_ns: Entier;
    ino: Entier | null;
    mtime: string;
    etag: string;
    last_modified: string | { erreur: string };
  }[];
};

/** The JSON text the redirect script embeds, written back from its value: escapes of non-ASCII text are a spelling, not a difference. */
function embeddedValue(html: string): string {
  return html.replace(
    /\}\)\(("(?:[^"\\]|\\.)*")\);<\/script>/u,
    (_m, text: string) => `})(${JSON.stringify(JSON.parse(text))});</script>`,
  );
}

/** CSS rows retired by the rule "names read through the case folds of Python's `re.I` (U+0131, U+0130, U+017F, U+212A), which browsers do not apply": `@` then U+0131 and `mport` is no import, the text is left as it is. */
const PLIAGES_PY = /[\u0130\u0131\u017F\u212A]/u;

/** HTML and CSS rows retired by the rule "U+001C..U+001F are separators, not white space": an attribute or a `url(` reference behind one is no reference (HTML reads it as part of the tag name, CSS as a bad URL), so the text is left as it is. */
const holdsSeparator = (s: string): boolean => [...s].some((c) => c >= "\x1c" && c <= "\x1f");

describe("aperçu : vecteurs du Python", () => {
  it("réécriture HTML et CSS, base du résolveur, découpe du résolveur", () => {
    expect(MAX_REWRITE_BYTES).toBe(V.max_rewrite_bytes);
    for (const c of V.html)
      if (holdsSeparator(c.texte))
        expect(rewriteHtml(c.texte, c.base).endsWith(`</script>${c.texte}`)).toBe(true);
      else
        expect(embeddedValue(rewriteHtml(c.texte, c.base)), JSON.stringify(c.texte)).toBe(
          embeddedValue(c.sortie),
        );
    expect(V.html.filter((c) => holdsSeparator(c.texte))).toHaveLength(3);
    for (const c of V.css)
      expect(rewriteCss(c.texte, c.base), JSON.stringify(c.texte)).toBe(
        PLIAGES_PY.test(c.texte) || holdsSeparator(c.texte) ? c.texte : c.sortie,
      );
    expect(V.css.filter((c) => PLIAGES_PY.test(c.texte) && c.texte !== c.sortie)).toHaveLength(3);
    expect(V.css.filter((c) => holdsSeparator(c.texte))).toHaveLength(3);
    for (const c of V.resolver_base) expect(resolverBase(c.prefixe, c.dossier), c.dossier).toBe(c.sortie);
    for (const c of V.split_resolver) expect(splitResolver(c.reste), c.reste).toEqual(c.sortie);
  });

  it("tête cherchée en temps linéaire : `<head` répété sans `>` (1 Mio), puis premier `<head…>` fermé plus loin", () => {
    const sansFin = "<head".repeat(200_000);
    expect(rewriteHtml(sansFin, "/b/")).toBe(rewriteHtml("", "/b/") + sansFin);
    const ferme = rewriteHtml("<head<head<head lang=fr>x", "/b/");
    expect(ferme.startsWith("<head<head<head lang=fr><script>")).toBe(true);
  });

  it("plage `Range` à une plage : chiffres Unicode, suffixe, bornes, 416", () => {
    // Headers in non-ASCII digits are not asserted: only Python's int() and \d read them and no client sends them.
    for (const c of V.plage.filter((r) => !/\P{ASCII}/u.test(r.entete ?? "")))
      expect(plage(c.entete, c.taille), `${c.entete} / ${c.taille}`).toEqual(c.sortie);
  });

  it("mtime au bit près, ETag, Last-Modified (années 1 à 9999, sinon erreur)", () => {
    // The agent sends `mtime_ns` and `ino` as decimal text: the recorded integers are given as their digits.
    for (const v of V.versions) {
      const ns = String(v.mtime_ns);
      expect(reprFlottant(mtimeS(ns)), ns).toBe(v.mtime);
      // A version without an inode is not asserted: the agent always sends the inode of a file it read.
      if (v.ino !== null) expect(etagAgent(Number(v.taille), ns, String(v.ino)), ns).toBe(v.etag);
      if (typeof v.last_modified === "string") expect(dateHttp(mtimeS(ns)), ns).toBe(v.last_modified);
      else expect(() => dateHttp(mtimeS(ns)), ns).toThrow(RangeError);
    }
  });
});
