// SPDX-License-Identifier: MIT
/** apps/toolhost/test/office-vecteurs.test.ts — enregistrement de la sortie de l'hôte : formats xlsx, classeurs lus en flux, grilles, contrôles OOXML/PDF, pages, clés, docx, ElementTree. */
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { HttpError } from "@elpis/common";
import { afterAll, describe, expect, it } from "vitest";

import {
  buildXlsxSheet,
  cacheKey,
  checkOoxml,
  checkPdf,
  kindOf,
  payload,
  xlsxSkeleton,
} from "../src/office/preview";
import { ArchiveOffice } from "../src/office/archive";
import { parseManifest } from "../src/office/manifest-schema";
import { countPdfPages } from "../src/office/conversion";
import { texteDocx } from "../src/office/docx";
import {
  colIndex,
  colOf,
  compileFormats,
  countRows,
  dimension,
  Format,
  formatValue,
  isDateFormat,
  iterRows,
  numberFormats,
  sharedStrings,
  sheets,
  splitRef,
  stripSections,
  workbookPart,
} from "../src/office/xlsx";
import { analyserTout } from "../src/office/xml";
import type { ElementXml } from "../src/office/xml";

type Res = { valeur?: unknown; erreur?: string; code?: string; status?: number; message?: string };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const V: any = JSON.parse(readFileSync(new URL("./vecteurs/toolhost_office.json", import.meta.url), "utf-8"));
const tmp = mkdtempSync(path.join(tmpdir(), "elpis-office-vec-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

/** Nom de l'erreur : son `type` quand elle en porte un, sinon son nom. */
function nomErreur(e: unknown): string {
  const t = (e as { type?: unknown }).type;
  if (typeof t === "string") return t;
  return (e as Error).name;
}

async function essai(f: () => Promise<unknown> | unknown): Promise<Res> {
  try {
    return { valeur: await f() };
  } catch (e) {
    const r: Res = { erreur: nomErreur(e) };
    const o = e as { code?: unknown; status?: unknown; message?: unknown };
    if (r.erreur === "OfficeError") Object.assign(r, { code: o.code, status: o.status, message: o.message });
    return r;
  }
}

/** Un résultat réduit à ce qu'on enregistre : l'erreur (et, pour `OfficeError`, son code, son statut et son message) ou la valeur lue en JSON. */
function enregistre(r: Res): Res {
  if (r.erreur === undefined) return { valeur: JSON.parse(JSON.stringify(r.valeur ?? null)) };
  return r.erreur === "OfficeError"
    ? { erreur: r.erreur, code: r.code, status: r.status, message: r.message }
    : { erreur: r.erreur, ...(r.message !== undefined ? { message: r.message } : {}) };
}

/** Compare le résultat à l'enregistré (même erreur, ou même valeur relue en JSON). */
function attendre(ts: Res, rec: Res, contexte: string): void {
  expect(enregistre(ts), contexte).toEqual(enregistre(rec));
}

function fichier(nom: string, b64: string): string {
  const p = path.join(tmp, nom);
  writeFileSync(p, Buffer.from(b64, "base64"));
  return p;
}

describe("formats d'affichage (office_xlsx.Format)", () => {
  it("analyse des codes", () => {
    for (const i of V.formats.infos) {
      const f = new Format(i.code);
      expect(
        [f.general, f.isDate, f.elapsed, f.percent, f.decimals, f.thousands, f.hasDay, f.hasClock],
        i.code,
      ).toEqual([
        i.general,
        i.is_date,
        i.elapsed,
        i.percent,
        i.decimals,
        i.thousands,
        i.has_day,
        i.has_clock,
      ]);
      expect(isDateFormat(i.code), i.code).toBe(i.is_date_format);
      expect(stripSections(i.code), i.code).toBe(i.strip);
    }
  });

  it(`${V.formats.valeurs.length} valeurs rendues comme le tableur`, async () => {
    for (const v of V.formats.valeurs)
      attendre(
        await essai(() => formatValue(v.brut, null, new Format(v.code), v.date1904)),
        v,
        `${JSON.stringify(v.code)} ${JSON.stringify(v.brut)} ${v.date1904}`,
      );
  });

  it("types de cellule", () => {
    for (const t of V.formats.types)
      expect(formatValue(t.brut, t.type, new Format("General")), JSON.stringify(t)).toBe(t.valeur);
  });

  it("références de cellule", () => {
    for (const r of V.refs) {
      expect(colOf(r.ref), r.ref).toBe(r.col);
      expect(splitRef(r.ref), r.ref).toEqual(r.split);
      expect(colIndex(r.ref), r.ref).toBe(r.index);
    }
  });
});

describe("classeurs lus en flux (office_xlsx, xlsx_skeleton, build_xlsx_sheet)", () => {
  for (const c of V.classeurs)
    it(c.nom, async () => {
      const chemin = fichier(`${c.nom}.xlsx`, c.b64);
      const zf = await ArchiveOffice.ouvrir(chemin);
      expect(await workbookPart(zf)).toBe(c.workbook_part);
      expect(await sheets(zf)).toEqual(c.sheets);
      const sst = await essai(() => sharedStrings(zf));
      attendre(sst, c.sst, "sst");
      const codes = await essai(() => numberFormats(zf));
      attendre(codes, c.formats, "formats");
      const formats = compileFormats((codes.valeur as string[] | undefined) ?? []);
      for (const [i, f] of c.feuilles.entries()) {
        attendre(await essai(() => dimension(zf, f.member)), f.dimension, `dimension ${i}`);
        attendre(await essai(() => countRows(zf, f.member, 1000)), f.count_rows, `count_rows ${i}`);
        for (const [maxCols, cellChars] of [
          [512, 1000],
          [3, 10],
        ] as const) {
          const rec = f[`rows_${maxCols}_${cellChars}`];
          const lignes: unknown[] = [];
          let erreur: string | undefined;
          try {
            for await (const l of iterRows(zf, c.sheets[i], (sst.valeur as string[]) ?? [], formats, {
              maxCols,
              cellChars,
            }))
              lignes.push(l);
          } catch (e) {
            erreur = nomErreur(e);
          }
          expect(lignes, `lignes ${i} ${maxCols}`).toEqual(rec.valeur);
          expect(erreur, `erreur ${i} ${maxCols}`).toBe(rec.erreur);
        }
      }
      attendre(await essai(() => checkOoxml(chemin, "xlsx")), c.check_ooxml, "check_ooxml");
      const sq = await essai(() => xlsxSkeleton(chemin));
      attendre(sq, c.skeleton, "skeleton");
      for (const b of c.builds) {
        const sources = (sq.valeur as [unknown, { member: string; date1904: boolean }[]])[1];
        const g = path.join(tmp, `${c.nom}-grid-${b.sheet}-${b.max_rows}-${b.budget}`);
        const r = await essai(() =>
          buildXlsxSheet(chemin, g, sources[b.sheet] as { member: string; date1904: boolean }, b.sheet, {
            maxRows: b.max_rows,
            budget: b.budget,
          }),
        );
        attendre(r, b, `build ${b.sheet} ${b.max_rows} ${b.budget}`);
        const morceaux: Record<string, string> = {};
        const s = path.join(g, `s${b.sheet}`);
        try {
          for (const n of readdirSync(s).sort()) morceaux[n] = readFileSync(path.join(s, n), "utf-8");
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; // no chunk written
        }
        expect(morceaux, `morceaux ${b.sheet} ${b.max_rows} ${b.budget}`).toEqual(b.morceaux);
      }
    });
});

describe("contrôles OOXML et PDF, pages, clés, formats pris en charge, manifestes", () => {
  it("check_ooxml / check_pdf", async () => {
    for (const [i, o] of V.ooxml.entries()) {
      const p = fichier(`o${i}`, o.b64);
      attendre(
        await essai(() => (o.kind === "pdf" ? checkPdf(p) : checkOoxml(p, o.kind))),
        o,
        `${i} ${o.kind}`,
      );
    }
  });

  it("count_pdf_pages", async () => {
    for (const [i, p] of V.pages.entries())
      expect(await countPdfPages(fichier(`p${i}.pdf`, p.b64), p.bloc), `${i} ${p.bloc}`).toBe(p.pages);
  });

  it("cache_key", () => {
    for (const c of V.cles) {
      const st = {
        size: c.size,
        mtimeNs: String(c.mtime_ns),
        mtime: c.mtime,
        dev: Number(c.dev),
        ino: String(c.ino),
      };
      expect(cacheKey(c.uid, c.rel, st, c.version), c.rel).toBe(c.cle);
      expect(Number(st.mtimeNs) / 1e9).toBe(c.mtime);
    }
  });

  it("kind_of", () => {
    for (const t of V.types) expect(kindOf(t.chemin), t.chemin).toBe(t.kind);
  });

  it("_payload", () => {
    for (const m of V.manifestes) {
      const lu = parseManifest(m.manifeste);
      if (lu === null) throw new Error("manifest without its document");
      expect(JSON.parse(JSON.stringify(payload(lu, m.vue)))).toEqual(m.payload);
    }
  });
});

describe("texte d'un .docx (_texte_docx)", () => {
  for (const d of V.docx)
    it(d.nom, () => {
      const donnees = Buffer.from(d.b64, "base64");
      let lu: Record<string, unknown>;
      try {
        lu = { texte: texteDocx(donnees) };
      } catch (e) {
        lu =
          e instanceof HttpError
            ? { status: e.statusCode, detail: String(e.detail) }
            : { erreur: (e as Error).name, message: (e as Error).message };
      }
      const { nom: _nom, b64: _b64, ...enregistre } = d;
      expect(lu).toEqual(enregistre);
    });
});

function arbre(e: ElementXml): unknown {
  return { tag: e.tag, attrib: [...e.attrib], text: e.text, tail: e.tail, children: e.children.map(arbre) };
}

describe("analyseur XML (documents lus)", () => {
  it(`${V.xml.length} documents`, () => {
    for (const x of V.xml) {
      const octets = Buffer.from(x.b64, "base64");
      let r: unknown;
      try {
        r = { arbre: arbre(analyserTout(octets)) };
      } catch (e) {
        if ((e as Error).name !== "ParseError") throw e;
        r = { erreur: true };
      }
      expect(r, JSON.stringify(octets.toString("latin1"))).toEqual(
        x.erreur ? { erreur: true } : { arbre: x.arbre },
      );
    }
  });
});
