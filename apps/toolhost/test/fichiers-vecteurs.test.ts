// SPDX-License-Identifier: MIT
/** apps/toolhost/test/fichiers-vecteurs.test.ts — vecteurs du vrai Python (migration-kit/vecteurs/toolhost_fichiers.py) : remplacement (re.subn et gabarits), champ, chemins, tailles, arbre, conflits de sauvegarde, aperçus de recherche, archives tar, envois par morceaux. */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { HttpError, pyJsonDumps } from "@elpis/common";
import type { GrepHit, ListEntry } from "../src/files";
import { describe, expect, it } from "vitest";

import { arbre } from "../src/files/commun";
import { conflictDetail, fmtOctets, saveConflict, uploadTmpRel } from "../src/files/ecriture";
import type { Etat } from "../src/files/aides";
import { apercuRecherche, nomDe, suffixeDe } from "../src/files/lecture";
import {
  dansLeChamp,
  posix,
  preparerRemplaceur,
  remplacement,
  remplacerDansTexte,
} from "../src/files/remplacement";
import { ArchiveTropGrosse, ErreurTar, extraireTarBorne } from "../src/files/tar";

type Dict = Record<string, unknown>;
const V = JSON.parse(readFileSync(new URL("./vecteurs/fichiers.json", import.meta.url), "utf-8")) as Record<
  string,
  Dict[]
>;

const rowKey = (query: string, replacement: string, text?: string): string =>
  JSON.stringify(text === undefined ? [query, replacement] : [query, replacement, text]);
const SEPARATORS = "a\u000Bb\u000Cc\u001Cd\u0085e\u2028f\u2029g";
const AFTER_EMPTY_MATCH = "after an empty match the search moves on one character";
const ONE_LINE =
  "lines end at \\r\\n, \\r or \\n as the editor numbers them: U+000B, U+000C, U+001C, U+0085, U+2028 and U+2029 end none";
const OCTAL = "octal escapes in a template are refused";

/** Rows that JavaScript patterns or the editor's line ends read differently from Python's `re` and `splitlines` (the file browser takes JavaScript patterns), with the reason; files-replace-characterization.test.ts and toolhost-texts-characterization.test.ts pin the new outcomes. */
const RETIRED: ReadonlyMap<string, string> = new Map([
  [rowKey("|a", "-"), AFTER_EMPTY_MATCH],
  [rowKey("a*?", "-"), AFTER_EMPTY_MATCH],
  [rowKey("(?x) a b # commentaire", "AB"), "verbose mode is refused by name"],
  [rowKey("(?a)\\w+", "W"), "the ASCII flag is refused by name"],
  [rowKey("[^\\W\\d]+", "L"), "\\W inside a class is refused with the advice"],
  [rowKey("\\w", "\\t\\\\\\a"), "\\a in a template is refused"],
  [rowKey("\\w", "\\012"), OCTAL],
  [rowKey("\\w", "\\0"), OCTAL],
  [rowKey("(\\w)", "\\101"), OCTAL],
  [rowKey("\\w", "\\$"), "a backslash before punctuation in a template is refused"],
  [
    rowKey("i", "I", "Été ÉTÉ été\nstraße STRASSE\n\u0130stanbul \u0131i\nKelvin \u212A k"),
    "case folding leaves dotted and dotless I apart from i",
  ],
  [rowKey("\\d+", "#", "foo_bar baz-qux 123 \u0663\u0664 \uFF12"), "\\d is ASCII digits"],
  [rowKey("\\s+", "_", SEPARATORS), "\\s leaves U+001C and U+0085 out"],
  [rowKey("\\s+", "_", "\uFEFFbom en tête\nsuite"), "\\s includes U+FEFF"],
  [rowKey(".", "*", SEPARATORS), ". leaves U+2028 and U+2029 out"],
  [rowKey("(?m)^", ">", SEPARATORS), "a multiline ^ also follows U+2028 and U+2029"],
  ...(
    [
      ["(\\w+)", "[\\1]"],
      ["(\\w+)", "[$1]"],
      ["(?P<mot>\\w+)", "<\\g<mot>>"],
      ["(?P<mot>\\w+)", "<\\g<0>>"],
      ["(a)|(b)", "\\1-\\2"],
      ["\\b", "|"],
      ["\\B", "."],
      ["^", ">"],
      ["$", "<"],
      ["x*", "-"],
      ["a|", "-"],
      ["(?:)", "+"],
      ["(a)?b", "[\\1]"],
      ["\\w", "\\n"],
      ["\\w", "$$"],
      ["\\w", "$&$&"],
      ["\\x41", "a"],
      ["a{,2}", "-"],
      ["(?s).", "*"],
      ["\\Ab", "B"],
    ] as const
  ).map(([query, replacement]) => [rowKey(query, replacement, SEPARATORS), ONE_LINE] as const),
]);

/** A recorded refusal stays a refusal of the same kind; the text after the colon is a French sentence for the person. */
const refusalKind = (message: string): string => message.slice(0, message.indexOf(" : "));

const json = (x: unknown): unknown => JSON.parse(pyJsonDumps(x));

describe("remplacement : re.subn de Python", () => {
  it(`${V["remplacements"]!.length} cas : même texte, même nombre, mêmes échantillons, mêmes refus`, () => {
    const ecarts: string[] = [];
    for (const c of V["remplacements"]!) {
      const spec = {
        query: c["query"] as string,
        replacement: c["replacement"] as string,
        regex: c["regex"] as boolean,
        caseSensitive: c["case_sensitive"] as boolean,
      };
      const k = rowKey(spec.query, spec.replacement);
      if (RETIRED.has(k) || RETIRED.has(rowKey(spec.query, spec.replacement, c["texte"] as string))) continue;
      const ctx = JSON.stringify([spec, c["texte"]]);
      const r = preparerRemplaceur(spec);
      if (c["erreur"] === null) {
        if ("erreur" in r) ecarts.push(`${ctx} : refusé (${r.erreur})`);
        continue;
      }
      if (c["erreur"] !== undefined) {
        if (!("erreur" in r)) {
          ecarts.push(`${ctx} : refus attendu ${String(c["erreur"])}`);
          continue;
        }
        const recorded = String(c["erreur"]);
        if (refusalKind(r.erreur) !== refusalKind(recorded))
          ecarts.push(`${ctx} : ${r.erreur} ≠ ${recorded}`);
        continue;
      }
      if ("erreur" in r) {
        ecarts.push(`${ctx} : refusé (${r.erreur})`);
        continue;
      }
      const [nouveau, n, echantillons] = remplacerDansTexte(c["texte"] as string, r);
      if (
        nouveau !== c["nouveau"] ||
        n !== c["n"] ||
        JSON.stringify(echantillons) !== JSON.stringify(c["echantillons"])
      )
        ecarts.push(
          `${ctx} : ${JSON.stringify([nouveau, n, echantillons])} ≠ ${JSON.stringify([c["nouveau"], c["n"], c["echantillons"]])}`,
        );
    }
    expect(ecarts).toEqual([]);
  });

  it("every retired row names recorded rows", () => {
    const keys = new Set(
      V["remplacements"]!.flatMap((c) => [
        rowKey(c["query"] as string, c["replacement"] as string),
        rowKey(c["query"] as string, c["replacement"] as string, c["texte"] as string),
      ]),
    );
    expect([...RETIRED.keys()].filter((k) => !keys.has(k))).toEqual([]);
  });

  it("_remplacement : binaire, UTF-8 invalide, BOM, liens et fichiers spéciaux", () => {
    const r = preparerRemplaceur({ query: "a", replacement: "A", regex: false, caseSensitive: false });
    if ("erreur" in r) throw new Error(r.erreur);
    for (const c of V["fichiers_remplaces"]!) {
      const entree = (c["entree"] as { kind: string; link?: boolean } | undefined) ?? { kind: "file" };
      const brut =
        c["b64"] === undefined && c["brut"] === undefined ? null : Buffer.from(String(c["brut"]), "base64");
      const res = remplacement(entree, brut, r);
      const rendu =
        res !== null && typeof res === "object"
          ? { nouveau: res.nouveau, n: res.n, echantillons: res.echantillons }
          : res;
      expect(rendu, JSON.stringify(c)).toEqual(c["resultat"]);
    }
  });
});

describe("chemins, champ et tailles", () => {
  it("_replace_path_in_scope", () => {
    for (const c of V["champs"]!)
      expect(
        dansLeChamp(c["rel"] as string, c["caches"] as boolean, c["glob"] as string),
        JSON.stringify(c),
      ).toBe(c["attendu"]);
  });

  it("PurePosixPath : name, suffix, as_posix", () => {
    for (const c of V["chemins"]!) {
      const p = c["p"] as string;
      expect([nomDe(p), suffixeDe(p), posix(p)], p).toEqual([c["nom"], c["suffixe"], c["posix"]]);
    }
  });

  it("_fmt_octets", () => {
    for (const c of V["octets"]!) expect(fmtOctets(c["n"] as number), String(c["n"])).toBe(c["texte"]);
  });

  it("_upload_tmp_rel", () => {
    for (const c of V["envois"]!) {
      if (c["erreur"] !== undefined) {
        let statut = 0;
        try {
          uploadTmpRel(c["chemin"] as string, c["id"] as string);
        } catch (e) {
          statut = e instanceof HttpError ? e.statusCode : -1;
        }
        expect(statut, JSON.stringify(c)).toBe(c["erreur"]);
      } else expect(uploadTmpRel(c["chemin"] as string, c["id"] as string)).toBe(c["tmp"]);
    }
  });
});

describe("arbre, conflits, aperçus", () => {
  it("_arbre", () => {
    // The agent writes `size` and `mtime_ns` as decimal text: a recorded number is given as its digits.
    for (const c of V["arbres"]!) {
      const entrees = (c["entrees"] as Dict[]).map((e): ListEntry => {
        const d: Dict = { size: 0, mtime_ns: 0, mode: 0, ...e };
        for (const k of ["size", "mtime_ns"]) if (typeof d[k] === "number") d[k] = String(d[k]);
        return d as ListEntry;
      });
      expect(json(arbre(entrees))).toEqual(c["arbre"]);
    }
  });

  it("_save_conflict", () => {
    for (const c of V["conflits"]!) {
      const r = saveConflict(c["etat"] as Etat, c["mtime"] as number | null, c["sha"] as string | null);
      expect(json(r), JSON.stringify(c)).toEqual(c["resultat"]);
    }
    expect(json(conflictDetail(true, null, "m", { x: 1 }))).toEqual({
      code: "conflict",
      missing: true,
      mtime: null,
      sha256: null,
      message: "m",
      x: 1,
    });
  });

  it("aperçu de la recherche par contenu", () => {
    for (const c of V["apercus"]!)
      expect(apercuRecherche(c["hit"] as GrepHit), JSON.stringify(c["hit"])).toEqual(c["item"]);
  });
});

/** Contenu d'un dossier comme `os.walk` du vecteur : `[chemin relatif, base64 ou null]`, trié. */
function contenu(d: string): [string, string | null][] {
  const sortie: [string, string | null][] = [];
  for (const nom of readdirSync(d, { recursive: true }) as string[]) {
    const p = path.join(d, nom);
    sortie.push([nom, statSync(p).isDirectory() ? null : readFileSync(p).toString("base64")]);
  }
  return sortie.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

describe("archives tar du miroir des skills", () => {
  it("extraction bornée : mêmes fichiers, mêmes refus", async () => {
    for (const c of V["archives"]!) {
      const d = mkdtempSync(path.join(tmpdir(), "elpis-tar-"));
      try {
        const t = path.join(d, "t");
        mkdirSync(t);
        let n: number | string;
        try {
          n = await extraireTarBorne(Buffer.from(c["b64"] as string, "base64"), t, {
            maxTotal: c["max_total"] as number,
            maxMembres: c["max_membres"] as number,
          });
        } catch (e) {
          n =
            e instanceof ArchiveTropGrosse
              ? "trop"
              : e instanceof ErreurTar
                ? "lecture"
                : `inattendu ${String(e)}`;
        }
        if (c["erreur"] !== undefined) {
          expect(n, String(c["nom"])).toBe(c["erreur"]);
          continue;
        }
        expect(n, String(c["nom"])).toBe(c["n"]);
        expect(contenu(t), String(c["nom"])).toEqual(c["contenu"]);
      } finally {
        rmSync(d, { recursive: true, force: true });
      }
    }
  });
});
