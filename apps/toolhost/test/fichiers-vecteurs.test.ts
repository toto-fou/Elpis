// SPDX-License-Identifier: MIT
/** apps/toolhost/test/fichiers-vecteurs.test.ts — enregistrement de la sortie de l'hôte : remplacement (motifs et gabarits), champ, chemins, tailles, arbre, conflits de sauvegarde, aperçus de recherche, archives tar, envois par morceaux. */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { HttpError } from "@elpis/common";
import type { GrepHit, ListEntry } from "../src/files";
import { describe, expect, it } from "vitest";

import { buildTree } from "../src/files/common";
import { conflictDetail, fmtBytes, saveConflict, uploadTmpRel } from "../src/files/write";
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

describe("remplacement : motifs et gabarits", () => {
  it(`${V["remplacements"]!.length} cas : même texte, même nombre, mêmes échantillons, mêmes refus`, () => {
    for (const c of V["remplacements"]!) {
      const spec = {
        query: c["query"] as string,
        replacement: c["replacement"] as string,
        regex: c["regex"] as boolean,
        caseSensitive: c["case_sensitive"] as boolean,
      };
      const ctx = JSON.stringify([spec, c["texte"]]);
      const r = preparerRemplaceur(spec);
      if (c["erreur"] !== undefined) {
        expect("erreur" in r ? r.erreur : null, ctx).toBe(c["erreur"]);
        continue;
      }
      if ("erreur" in r) throw new Error(`${ctx} : refusé (${r.erreur})`);
      const [nouveau, n, echantillons] = remplacerDansTexte(c["texte"] as string, r);
      expect([nouveau, n, echantillons], ctx).toEqual([c["nouveau"], c["n"], c["echantillons"]]);
    }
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
    for (const c of V["octets"]!) expect(fmtBytes(c["n"] as number), String(c["n"])).toBe(c["texte"]);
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
      expect(buildTree(entrees)).toEqual(c["arbre"]);
    }
  });

  it("_save_conflict", () => {
    for (const c of V["conflits"]!) {
      const r = saveConflict(c["etat"] as Etat, c["mtime"] as number | null, c["sha"] as string | null);
      expect(r, JSON.stringify(c)).toEqual(c["resultat"]);
    }
    expect(conflictDetail(true, null, "m", { x: 1 })).toEqual({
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
  it("an extended header that is too long, or that gives a negative size, is refused", async () => {
    const header = (size: number): Buffer => {
      const b = Buffer.alloc(512);
      b.write("x", 0);
      b.write("0000644\0", 100);
      b.write(`${size.toString(8).padStart(11, "0")}\0`, 124);
      b.write("        x", 148);
      b.write("ustar\x0000", 257);
      b.write(
        `${b
          .reduce((a, c) => a + c, 0)
          .toString(8)
          .padStart(6, "0")}\0 `,
        148,
      );
      return b;
    };
    const record = Buffer.alloc(512);
    record.write("11 size=-1\n");
    const d = mkdtempSync(path.join(tmpdir(), "elpis-tar-"));
    try {
      for (const archive of [
        Buffer.concat([header(2 << 20), Buffer.alloc(2 << 20)]),
        Buffer.concat([header(11), record, header(0), Buffer.alloc(1024)]),
      ])
        await expect(extraireTarBorne(archive, d, { maxTotal: 1e9, maxMembres: 10 })).rejects.toThrow(
          ErreurTar,
        );
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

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
