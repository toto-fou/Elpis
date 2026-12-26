// SPDX-License-Identifier: MIT
/** packages/office/src/pdf/contents.ts — the pages of a table of contents, counted on the pages drawn: Word counts them again when it opens the file. */
import { hasPagesToWrite, writePages } from "../documents/content/contents";
import { WordFile } from "../documents/document";
import { OfficeError } from "../input/error";
import type { Notes } from "../input/fields";
import { OfficePackage } from "../ooxml/package";
import { toPdf } from "./convert";

/** The page of each place a link of the file leads to, from 1. */
function placesIn(pdf: Uint8Array): Map<string, number> {
  const text = Buffer.from(pdf.buffer, pdf.byteOffset, pdf.length).toString("latin1");
  const [, kids = ""] = /\/Kids \[([\d R]+)\]/u.exec(text) ?? [];
  const pages = [...kids.matchAll(/(\d+) 0 R/gu)].map(([, id]) => id);
  return new Map(
    [...text.matchAll(/\((_Toc\w+)\) \[(\d+) 0 R/gu)].map(([, name = "", id]) => [
      name,
      pages.indexOf(id) + 1,
    ]),
  );
}

/** The document with the pages of its table of contents, when it has some to write. */
export async function numberContents(bytes: Uint8Array, now: Date, notes: Notes): Promise<Uint8Array> {
  const file = OfficePackage.open(bytes);
  // A table of contents is a field in several runs: most documents have none, and are not read again.
  if (!file.text(file.first("", "officeDocument") ?? "").includes("instrText")) return bytes;
  const document = WordFile.open(bytes);
  if (!hasPagesToWrite(document)) return bytes;
  try {
    const { pdf } = await toPdf(bytes, now);
    return writePages(document, placesIn(pdf)) ? await document.save() : bytes;
  } catch (error) {
    if (!(error instanceof OfficeError)) throw error;
    notes.warn(`the table of contents has its page numbers once opened in Word: ${error.message}`);
    return bytes;
  }
}
