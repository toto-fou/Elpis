// SPDX-License-Identifier: MIT
/** apps/toolhost/src/office/previews/checks.ts — what a copied file is before it is opened: a sound archive of the family its extension announces, or a PDF. */
import { open } from "node:fs/promises";

import { ArchiveOffice } from "../archive";
import { PreviewError } from "./error";

const ZIP_MAX_MEMBERS = 5000;
const ZIP_MAX_TOTAL = 1024 * 1024 * 1024;
const ZIP_MAX_RATIO = 200;
const ZIP_RATIO_FROM = 10 * 1024 * 1024;
const XML_PART_MAX = 2 * 1024 * 1024;

const MAIN_TYPES: Readonly<Record<string, readonly string[]>> = {
  docx: ["wordprocessingml.document.main+xml", "wordprocessingml.template.main+xml"],
  pptx: [
    "presentationml.presentation.main+xml",
    "presentationml.slideshow.main+xml",
    "presentationml.template.main+xml",
  ],
  xlsx: ["spreadsheetml.sheet.main+xml", "spreadsheetml.template.main+xml"],
};

const CFB_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const unreadable = (): PreviewError => new PreviewError("invalid", 422, "Fichier illisible");
const abnormal = (): PreviewError => new PreviewError("invalid", 422, "Archive anormale");

/** Opens an archive; one that cannot be read is refused. */
export function openZip(file: Buffer): ArchiveOffice {
  try {
    return new ArchiveOffice(file);
  } catch (e) {
    const type = (e as { type?: unknown }).type;
    if (type === "BadZipFile" || type === "UnicodeDecodeError" || e instanceof RangeError) throw unreadable();
    throw e;
  }
}

async function readMember(zf: ArchiveOffice, name: string): Promise<string> {
  const info = zf.info(name);
  if (info === undefined || info.taille > XML_PART_MAX) throw unreadable();
  const text = (await zf.lireMembre(info)).toString("utf8");
  if (text.includes("<!DOCTYPE") || text.includes("<!ENTITY")) throw unreadable();
  return text;
}

/** Opens a file as a sound archive of the family its extension announces. */
export async function openOoxml(file: Buffer, kind: string): Promise<ArchiveOffice> {
  if (file.subarray(0, 8).equals(CFB_MAGIC))
    throw new PreviewError("encrypted", 422, "Fichier protégé par mot de passe ou ancien format");
  if (file.subarray(0, 2).toString("latin1") !== "PK") throw unreadable();
  const zf = openZip(file);
  const infos = zf.zip.membres;
  if (infos.length > ZIP_MAX_MEMBERS) throw abnormal();
  let total = 0;
  for (const info of infos) {
    const name = info.nom;
    const parts = name.split("/").filter((p) => p !== "" && p !== ".");
    if (name.includes("\0") || name.includes("\\") || name.startsWith("/") || parts.includes(".."))
      throw abnormal();
    total += info.taille;
    if (info.taille > ZIP_RATIO_FROM && info.taille > ZIP_MAX_RATIO * Math.max(1, info.tailleCompressee))
      throw abnormal();
  }
  if (total > ZIP_MAX_TOTAL) throw abnormal();
  const types = await readMember(zf, "[Content_Types].xml");
  if (!(MAIN_TYPES[kind] ?? []).some((t) => types.includes(t)))
    throw new PreviewError("invalid", 422, "Contenu incohérent avec l'extension");
  return zf;
}

/** Refuses a file without the `%PDF-` signature in the first KiB. */
export async function checkPdf(filePath: string): Promise<void> {
  let head: Buffer;
  try {
    const f = await open(filePath, "r");
    try {
      const { bytesRead, buffer } = await f.read(Buffer.alloc(1024), 0, 1024, 0);
      head = buffer.subarray(0, bytesRead);
    } finally {
      await f.close();
    }
  } catch {
    throw unreadable();
  }
  if (!head.toString("latin1").includes("%PDF-")) throw unreadable();
}
