// SPDX-License-Identifier: MIT
/** packages/common/src/fichiers.ts — strict UTF-8 decoding, the reading of a text file and the texts of file errors (`Permission denied: '/path'`, a tree that cannot be removed). */
import { readFile } from "node:fs/promises";

import { UnresolvablePathError } from "./paths";
import { UTF8, Utf8EncodeError } from "./utf8-strict";

const code = (e: unknown): string => String((e as { code?: unknown } | null)?.code ?? "");

const RAISONS_OS: Readonly<Record<string, string>> = {
  EACCES: "Permission denied",
  EISDIR: "Is a directory",
  ELOOP: "Too many levels of symbolic links",
  EIO: "Input/output error",
  ENAMETOOLONG: "File name too long",
  EPERM: "Operation not permitted",
  ENOENT: "No such file or directory",
  ENOTDIR: "Not a directory",
  EEXIST: "File exists",
  ENOTEMPTY: "Directory not empty",
  EBUSY: "Device or resource busy",
  ENOSPC: "No space left on device",
  EROFS: "Read-only file system",
};

/** A text file: strict UTF-8, BOM kept, CR LF and CR read as LF. */
export async function readTextLf(filePath: string): Promise<string> {
  return UTF8.strict.decode(await readFile(filePath)).replace(/\r\n?/g, "\n");
}

/** Error text for a file: « Permission denied: '/path' ». */
export function messageErreurOs(e: unknown, chemin: string): string {
  const code = String((e as { code?: unknown }).code ?? "");
  const texte = RAISONS_OS[code] ?? code;
  return `${texte}: '${chemin}'`;
}

/** Expected length of a UTF-8 sequence and bounds of its second byte, as a strict decoder. */
function sequenceUtf8(premier: number): [number, number, number] | null {
  if (premier >= 0xc2 && premier <= 0xdf) return [2, 0x80, 0xbf];
  if (premier === 0xe0) return [3, 0xa0, 0xbf];
  if (premier === 0xed) return [3, 0x80, 0x9f];
  if (premier >= 0xe1 && premier <= 0xef) return [3, 0x80, 0xbf];
  if (premier === 0xf0) return [4, 0x90, 0xbf];
  if (premier >= 0xf1 && premier <= 0xf3) return [4, 0x80, 0xbf];
  if (premier === 0xf4) return [4, 0x80, 0x8f];
  return null;
}

/** Why bytes are not strict UTF-8, in the words the logs and clients read (`invalid UTF-8: byte 0xff at position 0, invalid start byte`). */
export function utf8DecodeMessage(octets: Buffer): string {
  const debut = "invalid UTF-8";
  for (let i = 0; i < octets.length; i++) {
    const b = octets[i] ?? 0;
    if (b < 0x80) continue;
    const seq = sequenceUtf8(b);
    if (!seq)
      return `${debut}: byte 0x${b.toString(16).padStart(2, "0")} at position ${i}, invalid start byte`;
    let k = 1;
    while (k < seq[0] && i + k < octets.length) {
      const c = octets[i + k] ?? 0;
      if (k === 1 ? c < seq[1] || c > seq[2] : c < 0x80 || c > 0xbf) break;
      k++;
    }
    if (k === seq[0]) {
      i += k - 1;
      continue;
    }
    const fin = i + k >= octets.length ? "unexpected end of data" : "invalid continuation byte";
    return k === 1
      ? `${debut}: byte 0x${b.toString(16).padStart(2, "0")} at position ${i}, ${fin}`
      : `${debut}: bytes at positions ${i}-${i + k - 1}, ${fin}`;
  }
  return debut;
}

/** An UTF-8 decoding refusal (invalid byte or truncated sequence). */
export class ErreurDecodage extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ErreurDecodage";
  }
}

/** Strict UTF-8 decode of bytes, with the decoder's error message. */
export function decoderUtf8(octets: Buffer): string {
  try {
    return UTF8.strict.decode(octets);
  } catch {
    throw new ErreurDecodage(utf8DecodeMessage(octets));
  }
}

const UTF8_NAMES = new Set(["utf8", "u8", "utf", "cp65001"]);
const LATIN1 = new Set(["latin1", "iso88591", "iso885911987", "l1", "cp819", "8859", "latin"]);
const ASCII = new Set(["ascii", "usascii", "646", "us"]);

/** Text of a body in its declared encoding, invalid bytes replaced; an unknown encoding is read as UTF-8. */
export function decodeReplacing(body: Uint8Array, encoding: string): string {
  const n = encoding.toLowerCase().replace(/[-_ ]/g, "");
  if (LATIN1.has(n)) return Buffer.from(body).toString("latin1");
  if (ASCII.has(n)) {
    let s = "";
    for (const o of body) s += o < 0x80 ? String.fromCharCode(o) : String.fromCharCode(0xfffd);
    return s;
  }
  if (n === "utf8sig") return new TextDecoder("utf-8").decode(body);
  if (!UTF8_NAMES.has(n)) {
    try {
      return new TextDecoder(encoding).decode(body);
    } catch (e) {
      if (!(e instanceof RangeError)) throw e;
    }
  }
  return UTF8.lenient.decode(body);
}

/** An unreadable value (bytes that are not UTF-8, a text UTF-8 cannot encode, a path that does not resolve), as opposed to a failure of the disk. */
export function estErreurValeur(e: unknown): boolean {
  return e instanceof UnresolvablePathError || e instanceof ErreurDecodage || e instanceof Utf8EncodeError;
}

/** Text of a system error with the path it names (`messageErreurOs`), any other error as its message. */
function osErrorText(e: unknown, chemin: string): string {
  const c = code(e);
  const enCause = (e as { path?: unknown } | null)?.path;
  if (c && !c.startsWith("ERR_")) return messageErreurOs(e, typeof enCause === "string" ? enCause : chemin);
  return e instanceof Error ? e.message : String(e);
}

/** Text of a failed tree removal: a refused symbolic link root is named as such. */
export function messageRmtree(e: unknown, racine: string): string {
  const enCause = (e as { path?: unknown } | null)?.path;
  if (typeof enCause === "string" && enCause !== racine) return osErrorText(e, enCause);
  if (code(e) === "ELOOP" && e instanceof Error && e.message === "Cannot call rmtree on a symbolic link")
    return `refusing to remove a symbolic link: '${racine}'`;
  return osErrorText(e, racine);
}
