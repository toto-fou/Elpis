// SPDX-License-Identifier: MIT
/** apps/toolhost/test/office/previews/vectors.test.ts — recording of the host's output: xlsx formats, workbooks read as streams, grids, OOXML/PDF checks, docx, ElementTree. */
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { HttpError } from "@elpis/common";
import { afterAll, describe, expect, it } from "vitest";

import { checkPdf, openOoxml } from "../../../src/office/previews/checks";
import { buildXlsxSheet, xlsxSkeleton } from "../../../src/office/previews/grid";
import { kindOf } from "../../../src/office/previews/source";
import { ArchiveOffice } from "../../../src/office/archive";
import { texteDocx } from "../../../src/office/docx";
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
} from "../../../src/office/xlsx";
import { analyserTout } from "../../../src/office/xml";
import type { ElementXml } from "../../../src/office/xml";

type Res = { valeur?: unknown; erreur?: string; code?: string; status?: number; message?: string };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const V: any = JSON.parse(
  readFileSync(new URL("../../vecteurs/toolhost_office.json", import.meta.url), "utf-8"),
);
const tmp = mkdtempSync(path.join(tmpdir(), "elpis-office-vec-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

/** The error's name: its `type` when it carries one, else its name. */
function errorName(e: unknown): string {
  const t = (e as { type?: unknown }).type;
  if (typeof t === "string") return t;
  return (e as Error).name;
}

async function attempt(f: () => Promise<unknown> | unknown): Promise<Res> {
  try {
    return { valeur: await f() };
  } catch (e) {
    const r: Res = { erreur: errorName(e) };
    const o = e as { code?: unknown; status?: unknown; message?: unknown };
    if (r.erreur === "PreviewError") Object.assign(r, { code: o.code, status: o.status, message: o.message });
    return r;
  }
}

/** A result reduced to what is recorded: the error (and, for `PreviewError`, its code, status and message) or the value read as JSON. */
function toRecorded(r: Res): Res {
  if (r.erreur === undefined) return { valeur: JSON.parse(JSON.stringify(r.valeur ?? null)) };
  return r.erreur === "PreviewError"
    ? { erreur: r.erreur, code: r.code, status: r.status, message: r.message }
    : { erreur: r.erreur, ...(r.message !== undefined ? { message: r.message } : {}) };
}

/** What the checks of a file say; an archive is opened, which gives nothing to record. */
const checked = (file: string, kind: string): Promise<Res> =>
  attempt(async () => {
    if (kind === "pdf") await checkPdf(file);
    else await openOoxml(readFileSync(file), kind);
  });

/** Compares the result with the record (same error, or same value read back as JSON). */
function expectSame(ts: Res, rec: Res, context: string): void {
  expect(toRecorded(ts), context).toEqual(toRecorded(rec));
}

function writeFixture(name: string, b64: string): string {
  const p = path.join(tmp, name);
  writeFileSync(p, Buffer.from(b64, "base64"));
  return p;
}

describe("display formats", () => {
  it("parsing of the codes", () => {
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

  it(`${V.formats.valeurs.length} values rendered like the spreadsheet`, async () => {
    for (const v of V.formats.valeurs)
      expectSame(
        await attempt(() => formatValue(v.brut, null, new Format(v.code), v.date1904)),
        v,
        `${JSON.stringify(v.code)} ${JSON.stringify(v.brut)} ${v.date1904}`,
      );
  });

  it("cell types", () => {
    for (const t of V.formats.types)
      expect(formatValue(t.brut, t.type, new Format("General")), JSON.stringify(t)).toBe(t.valeur);
  });

  it("cell references", () => {
    for (const r of V.refs) {
      expect(colOf(r.ref), r.ref).toBe(r.col);
      expect(splitRef(r.ref), r.ref).toEqual(r.split);
      expect(colIndex(r.ref), r.ref).toBe(r.index);
    }
  });
});

describe("workbooks read as streams", () => {
  for (const c of V.classeurs)
    it(c.nom, async () => {
      const filePath = writeFixture(`${c.nom}.xlsx`, c.b64);
      const zf = new ArchiveOffice(readFileSync(filePath));
      expect(await workbookPart(zf)).toBe(c.workbook_part);
      expect(await sheets(zf)).toEqual(c.sheets);
      const sst = await attempt(() => sharedStrings(zf));
      expectSame(sst, c.sst, "sst");
      const codes = await attempt(() => numberFormats(zf));
      expectSame(codes, c.formats, "formats");
      const formats = compileFormats((codes.valeur as string[] | undefined) ?? []);
      for (const [i, f] of c.feuilles.entries()) {
        expectSame(await attempt(() => dimension(zf, f.member)), f.dimension, `dimension ${i}`);
        expectSame(await attempt(() => countRows(zf, f.member, 1000)), f.count_rows, `count_rows ${i}`);
        for (const [maxCols, cellChars] of [
          [512, 1000],
          [3, 10],
        ] as const) {
          const rec = f[`rows_${maxCols}_${cellChars}`];
          const rows: unknown[] = [];
          let failure: string | undefined;
          try {
            for await (const l of iterRows(zf, c.sheets[i], (sst.valeur as string[]) ?? [], formats, {
              maxCols,
              cellChars,
            }))
              rows.push(l);
          } catch (e) {
            failure = errorName(e);
          }
          expect(rows, `rows ${i} ${maxCols}`).toEqual(rec.valeur);
          expect(failure, `error ${i} ${maxCols}`).toBe(rec.erreur);
        }
      }
      expectSame(await checked(filePath, "xlsx"), c.check_ooxml, "check_ooxml");
      const sq = await attempt(() => xlsxSkeleton(zf));
      expectSame(sq, c.skeleton, "skeleton");
      for (const b of c.builds) {
        const sources = (sq.valeur as [unknown, { member: string; date1904: boolean }[]])[1];
        const g = path.join(tmp, `${c.nom}-grid-${b.sheet}-${b.max_rows}-${b.budget}`);
        const r = await attempt(() =>
          buildXlsxSheet(zf, g, sources[b.sheet] as { member: string; date1904: boolean }, b.sheet, {
            maxRows: b.max_rows,
            budget: b.budget,
          }),
        );
        expectSame(r, b, `build ${b.sheet} ${b.max_rows} ${b.budget}`);
        const chunks: Record<string, string> = {};
        const s = path.join(g, `s${b.sheet}`);
        try {
          for (const n of readdirSync(s).sort()) chunks[n] = readFileSync(path.join(s, n), "utf-8");
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; // no chunk written
        }
        expect(chunks, `chunks ${b.sheet} ${b.max_rows} ${b.budget}`).toEqual(b.morceaux);
      }
    });
});

describe("OOXML and PDF checks, supported formats", () => {
  it("what is opened, what is refused", async () => {
    for (const [i, o] of V.ooxml.entries()) {
      const p = writeFixture(`o${i}`, o.b64);
      expectSame(await checked(p, o.kind), o, `${i} ${o.kind}`);
    }
  });

  it("the kind of a file, by its name", () => {
    for (const t of V.types) expect(kindOf(t.chemin), t.chemin).toBe(t.kind);
  });
});

describe("text of a .docx", () => {
  for (const d of V.docx)
    it(d.nom, () => {
      const data = Buffer.from(d.b64, "base64");
      let read: Record<string, unknown>;
      try {
        read = { texte: texteDocx(data) };
      } catch (e) {
        read =
          e instanceof HttpError
            ? { status: e.statusCode, detail: String(e.detail) }
            : { erreur: (e as Error).name, message: (e as Error).message };
      }
      const { nom: _nom, b64: _b64, ...recorded } = d;
      expect(read).toEqual(recorded);
    });
});

function toTree(e: ElementXml): unknown {
  return { tag: e.tag, attrib: [...e.attrib], text: e.text, tail: e.tail, children: e.children.map(toTree) };
}

describe("XML parser (documents read)", () => {
  it(`${V.xml.length} documents`, () => {
    for (const x of V.xml) {
      const bytes = Buffer.from(x.b64, "base64");
      let r: unknown;
      try {
        r = { arbre: toTree(analyserTout(bytes)) };
      } catch (e) {
        if ((e as Error).name !== "ParseError") throw e;
        r = { erreur: true };
      }
      expect(r, JSON.stringify(bytes.toString("latin1"))).toEqual(
        x.erreur ? { erreur: true } : { arbre: x.arbre },
      );
    }
  });
});
