// SPDX-License-Identifier: MIT
/** packages/office/src/pdf/convert.ts — the pages of an Office file as a PDF. */
import { warnThrottled } from "@elpis/common";

import { OfficeError } from "../input/error";
import { OfficePackage } from "../ooxml/package";
import { machineFonts } from "./fonts";
import ream from "reamkit/package.json" with { type: "json" };

/** What draws the pages, with the number of the corrections of tools/patch-reamkit.mts: a page drawn by another is drawn again. */
export const DRAWN_BY = `reamkit ${ream.version}+3`;

/** Cells a workbook may have on paper: more would take the memory of the machine. */
const CELLS_MOST = 100_000;
/** What the pages lack that is told apart, or that Office does not print either. */
const QUIET = /^grid clipped|text budget|cell note/u;
/** What reamkit opens. */
const BYTES_MOST = 128 * 2 ** 20;

export interface Pages {
  readonly pdf: Uint8Array;
  readonly pages: number;
  /** Some of the cells were not drawn. */
  readonly isCut: boolean;
  /** What they lack, or show otherwise than Office. */
  readonly lacks: readonly string[];
}

const tooLarge = (why: string): OfficeError =>
  new OfficeError(`${why} is too large for a PDF`, {
    code: "too_large",
    fix: "make a smaller file of what is to be printed, and export that one",
  });

/** Drops the rows of a workbook past this many cells; says whether there were any. */
function cutRows(file: OfficePackage, most: number): boolean {
  let left = most;
  let isCut = false;
  const sheets = file.relations(file.first("", "officeDocument")).filter((r) => r.kind === "worksheet");
  for (const name of new Set(sheets.map((r) => r.target))) {
    if (!file.has(name)) continue;
    const text = file.text(name);
    let row = 0;
    for (const { 0: tag, index } of text.matchAll(/<(?:[^\s<>/:]+:)?(?:c|row)(?=[\s/>])/gu)) {
      const isRow = tag.endsWith("row");
      if (isRow) row = index;
      else left -= 1;
      if (left > 0 || (left === 0 && !isRow)) continue;
      const end = text.search(/<\/(?:[^\s<>/:]+:)?sheetData\s*>/u);
      file.set(name, Buffer.from(text.slice(0, row) + text.slice(end)), file.contentType(name));
      left = 0;
      isCut = true;
      break;
    }
  }
  return isCut;
}

/** A loss of the drawing, in words. */
function lackOf({ detail, where }: { detail: string; where?: string }): string {
  const signs = /has a glyph for (.*);/u.exec(detail)?.[1];
  if (signs === undefined) return `in the pages, ${detail}${where ? ` (${where})` : ""}`;
  const shown = signs.replace(/U\+([0-9A-F]+),?/gu, (_, code: string) =>
    String.fromCodePoint(parseInt(code, 16)),
  );
  return `no font of this server draws ${shown}: empty boxes are in their place in the pages`;
}

/** Draws a file; `cells`: past them a workbook is cut, where it is refused otherwise. */
export async function toPdf(bytes: Uint8Array, now: Date, cells?: number): Promise<Pages> {
  const file = OfficePackage.open(bytes);
  file.makePlain();
  const isShort = cutRows(file, cells ?? CELLS_MOST);
  if (isShort && cells === undefined) throw tooLarge(`a workbook of over ${CELLS_MOST} cells`);
  const { Ream } = await import("reamkit");
  // Written anew, its parts are what was checked when it was opened.
  const drawn = await file.write();
  if (drawn.length > BYTES_MOST) throw tooLarge(`a file of over ${BYTES_MOST / 2 ** 20} MB`);
  try {
    const { bytes: pdf, losses } = await Ream.parse(drawn).convertWithReport("pdf", {
      now,
      fontProviders: [machineFonts],
      fontFetch: () => Promise.reject(new Error("no font comes from the network")),
    });
    const lost = losses.find(({ detail }) => /^grid clipped|text budget/u.test(detail));
    if (lost && cells === undefined) throw tooLarge(`${lost.where ?? "a sheet"} of this workbook`);
    const lacks = losses.filter(({ severity, detail }) => severity !== "substituted" && !QUIET.test(detail));
    const pages = Buffer.from(pdf.buffer, pdf.byteOffset, pdf.length).toString("latin1");
    const count = pages.match(/\/Type\s*\/Page(?![a-zA-Z])/gu)?.length ?? 0;
    return { pdf, pages: count, isCut: isShort || lost !== undefined, lacks: lacks.map(lackOf) };
  } catch (error) {
    if (error instanceof OfficeError) throw error;
    warnThrottled("office: drawing the pages of a file", error);
    throw new OfficeError("the pages of this file cannot be drawn", {
      code: "conversion_failed",
      fix: "read the file, to check that it opens",
    });
  }
}
