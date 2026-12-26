// SPDX-License-Identifier: MIT
/** apps/toolhost/src/office/previews/grid.ts — the grid of a workbook: its sheets measured, then written as JSON chunks from their rows read as a stream. */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setImmediate as yieldLoop } from "node:timers/promises";

import { configFile } from "@elpis/config";

import type { ArchiveOffice } from "../archive";
import {
  compileFormats,
  countRows,
  dimension,
  iterRows,
  numberFormats,
  sharedStrings,
  sheets,
} from "../xlsx";
import { PreviewError } from "./error";
import type { GridSheet, Manifest, SheetSource } from "./manifest-schema";

export const CHUNK_ROWS = 200;
const GRID_MAX_COLS = 512;
const GRID_CELL_CHARS = 1000;
const GRID_MAX_BYTES = 64 * 1024 * 1024;
export const GRID_MAX_SHEETS = 64;
const WIDTH_SAMPLE_ROWS = 200;

function maxRowsLimit(): number {
  return Math.max(CHUNK_ROWS, Math.min(1_048_576, configFile().office_preview.xlsx_max_rows));
}

/** Sheet sizes from `<dimension>` (else counted), without reading the rows. */
export async function xlsxSkeleton(
  zf: ArchiveOffice,
): Promise<[NonNullable<Manifest["grid"]>, SheetSource[]]> {
  let metas = await sheets(zf);
  const truncatedSheets = metas.length > GRID_MAX_SHEETS;
  metas = metas.slice(0, GRID_MAX_SHEETS);
  const gridSheets: GridSheet[] = [];
  const sources: SheetSource[] = [];
  for (const m of metas) {
    let dim = await dimension(zf, m.member);
    if (dim === null) {
      const counted = await countRows(zf, m.member, maxRowsLimit());
      dim = counted ? [counted, 0] : null;
    }
    const rows = dim ? Math.min(dim[0], maxRowsLimit()) : 0;
    const cols = dim ? Math.min(dim[1], GRID_MAX_COLS) : 0;
    gridSheets.push({
      name: m.name,
      hidden: m.hidden,
      rows: rows || CHUNK_ROWS,
      cols: cols || 1,
      chunks: 0,
      complete: false,
      truncated: false,
      widths: [],
    });
    sources.push({ member: m.member, date1904: m.date1904, no_dim: rows === 0 });
  }
  if (!gridSheets.length) throw new PreviewError("invalid", 422, "Workbook without a readable sheet");
  return [{ chunk: CHUNK_ROWS, sheets: gridSheets, truncated: truncatedSheets }, sources];
}

type SheetStats = Omit<GridSheet, "name" | "hidden">;

function codePoints(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0xdc00 || c > 0xdfff || i === 0 || s.charCodeAt(i - 1) < 0xd800 || s.charCodeAt(i - 1) > 0xdbff)
      n++;
  }
  return n;
}

/** Rows built at once when a sheet is opened. */
export const HEAD_ROWS = 5 * CHUNK_ROWS;

/** What a build says of a sheet: one that is not finished keeps the size already known. */
export const settled = (stats: SheetStats, known: number): SheetStats =>
  stats.complete ? stats : { ...stats, truncated: false, rows: Math.max(stats.rows, known) };

/** JSON chunks of a sheet read as a stream (document row numbers), statistics. */
export async function buildXlsxSheet(
  zf: ArchiveOffice,
  gridDir: string,
  source: Pick<SheetSource, "member" | "date1904">,
  sheetIdx: number,
  o: { maxRows?: number | null; budget?: number } = {},
): Promise<SheetStats> {
  const maxRows = o.maxRows ?? maxRowsLimit();
  const sdir = path.join(gridDir, `s${sheetIdx}`);
  mkdirSync(sdir, { recursive: true });
  let nChunk = 0;
  let maxCols = 0;
  let lastRow = 0;
  let truncated = false;
  let complete = true;
  const widths: number[] = [];
  let buf: string[][] = [];
  let budgetLeft = o.budget ?? GRID_MAX_BYTES;
  const flush = (index: number, rows: string[][], pad = false): void => {
    if (pad) while (rows.length < CHUNK_ROWS) rows.push([]);
    const data = Buffer.from(JSON.stringify(rows), "utf8");
    writeFileSync(path.join(sdir, `c${index}.json`), data);
    budgetLeft -= data.length;
  };
  const sst = await sharedStrings(zf);
  const formats = compileFormats(await numberFormats(zf));
  let pause = performance.now();
  const rowIterator = iterRows(zf, source, sst, formats, {
    maxCols: GRID_MAX_COLS,
    cellChars: GRID_CELL_CHARS,
  });
  for await (const [r, cells, cut] of rowIterator) {
    if (performance.now() - pause > 10) {
      await yieldLoop();
      pause = performance.now();
    }
    if (r <= 0) continue;
    if (r > maxRows || budgetLeft <= 0) {
      truncated = true;
      complete = r <= maxRows || maxRows >= maxRowsLimit();
      break;
    }
    truncated = truncated || cut;
    budgetLeft -= cells.reduce((n, c) => n + codePoints(c), 0) + 3 * cells.length + 3;
    const idx = r - 1;
    const chunkNo = Math.floor(idx / CHUNK_ROWS);
    while (nChunk < chunkNo) {
      flush(nChunk, buf, true);
      nChunk++;
      buf = [];
    }
    while (buf.length < idx % CHUNK_ROWS) buf.push([]);
    buf.push(cells);
    lastRow = r;
    maxCols = Math.max(maxCols, cells.length);
    if (r <= WIDTH_SAMPLE_ROWS)
      cells.forEach((c, i) => {
        const w = Math.min(40, Math.max(6, codePoints(c)));
        if (i >= widths.length) widths.push(w);
        else if (w > (widths[i] as number)) widths[i] = w;
      });
  }
  flush(nChunk, buf);
  nChunk++;
  while (widths.length < maxCols) widths.push(6);
  return {
    rows: lastRow,
    cols: maxCols,
    chunks: nChunk,
    complete,
    truncated,
    widths,
  };
}
