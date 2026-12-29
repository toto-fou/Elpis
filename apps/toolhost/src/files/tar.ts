// SPDX-License-Identifier: MIT
/** apps/toolhost/src/files/tar.ts — extraction of a tar archive, gzip or not, under a folder and within bounds (skills mirror pushed by main): ustar headers, long names of GNU and pax. */
import { isUtf8 } from "node:buffer";
import { mkdirSync, realpathSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { createGunzip } from "node:zlib";

import { errorMessage, TAR_BLOCK_SIZE, tarChecksum } from "@elpis/common";

/** Unreadable archive. */
export class ErreurTar extends Error {}

/** Bounds exceeded. */
export class ArchiveTropGrosse extends Error {}

/** Bytes read at once, and longest extended header (it is held in memory). */
const CHUNK = 1 << 20;

type Read = (n: number) => Promise<Buffer>;

/** Reads a stream by counts of bytes, fewer at its end only. */
function reader(source: AsyncIterable<Buffer>): Read {
  const it = source[Symbol.asyncIterator]();
  let held: Buffer = Buffer.alloc(0);
  return async (n) => {
    while (held.length < n) {
      const r = await it.next().catch((e: unknown) => {
        throw new ErreurTar(errorMessage(e), { cause: e });
      });
      if (r.done) break;
      held = held.length ? Buffer.concat([held, r.value]) : r.value;
    }
    const out = held.subarray(0, n);
    held = held.subarray(n);
    return out;
  };
}

/** Content of a member by chunks, its padding read and dropped. */
async function* content(read: Read, size: number): AsyncGenerator<Buffer> {
  for (let left = size; left > 0; left -= CHUNK) {
    const wanted = Math.min(Math.ceil(left / TAR_BLOCK_SIZE) * TAR_BLOCK_SIZE, CHUNK);
    const chunk = await read(wanted);
    if (chunk.length < wanted) throw new ErreurTar("unexpected end of data");
    yield chunk.subarray(0, left);
  }
}

/** Bytes up to the first NUL. */
const cut = (b: Buffer): Buffer => (b.includes(0) ? b.subarray(0, b.indexOf(0)) : b);

/** Text of a field; `null` when it is not UTF-8. */
const text = (b: Buffer): string | null => (isUtf8(cut(b)) ? cut(b).toString() : null);

/** Number of a field: octal, or base 256 after a first byte 0x80 (0xff when negative). */
function numberOf(b: Buffer): number {
  const below = b[0] === 0xff ? 1n << BigInt(8 * b.length - 8) : 0n;
  if (b[0] === 0x80 || below) return Number(BigInt(`0x${b.toString("hex", 1)}`) - below);
  const digits = cut(b).toString("latin1").trim() || "0";
  return /^[0-7]+$/u.test(digits) ? parseInt(digits, 8) : NaN;
}

/** A whole header block with the right checksum, its bytes taken as unsigned or signed. */
function isHeader(b: Buffer): boolean {
  const signs = b.filter((byte, i) => byte > 127 && (i < 148 || i >= 156)).length * 256;
  return b.length === TAR_BLOCK_SIZE && [0, signs].includes(tarChecksum(b) - numberOf(b.subarray(148, 156)));
}

/** Name in a header (cut at 100 bytes when an extended header gives it whole); `null` when it is not UTF-8. */
function nameOf(b: Buffer): string | null {
  const [name, prefix] = [text(b.subarray(0, 100)), text(b.subarray(345, 500))];
  return name === null || prefix === null ? null : (prefix && `${prefix}/`) + name;
}

/** What an extended header says of the member that follows. */
interface Extended {
  path?: string | null;
  size?: number;
}

/** `path` and `size` among the pax records `<length> key=value\n`. */
function paxFields(b: Buffer): Extended {
  const fields: Extended = {};
  for (let at = 0; at < b.length && b[at] !== 0;) {
    const space = b.indexOf(0x20, at);
    const end = at + Number(b.toString("latin1", at, Math.max(at, space)));
    const equal = b.indexOf(0x3d, space);
    if (space < 0 || !Number.isInteger(end) || end <= space || equal < 0 || equal > end - 2)
      throw new ErreurTar("invalid header");
    const key = b.toString("utf8", space + 1, equal);
    const value = b.subarray(equal + 1, end - 1);
    if (key === "path") fields.path = text(value);
    if (key === "size") {
      fields.size = Number(value.toString("latin1"));
      if (!Number.isSafeInteger(fields.size) || fields.size < 0) throw new ErreurTar("invalid header");
    }
    at = end;
  }
  return fields;
}

/** Files and folders written under `dossier`, except those whose path is absolute, has `..` or is not UTF-8; links and special files are skipped. A bad header ends the archive, unless it is the first one or follows an extended one. Returns the number of files. */
export async function extraireTarBorne(
  donnees: Buffer,
  dossier: string,
  o: { maxTotal: number; maxMembres: number },
): Promise<number> {
  const root = realpathSync(dossier);
  const gzip = donnees[0] === 0x1f && donnees[1] === 0x8b;
  const source = gzip ? Readable.from([donnees]).pipe(createGunzip()) : Readable.from([donnees]);
  const read = reader(source);
  let extended: Extended = {};
  let previous: string | null = null;
  let files = 0;
  let total = 0;
  let seen = 0;
  try {
    for (;;) {
      const block = await read(TAR_BLOCK_SIZE);
      const last = block.length === TAR_BLOCK_SIZE && block.every((byte) => byte === 0);
      if (last || !isHeader(block)) {
        if (previous === null ? !last : "xgLK".includes(previous)) throw new ErreurTar("bad header");
        return files;
      }
      const type = block.toString("latin1", 156, 157);
      previous = type;
      const length = numberOf(block.subarray(124, 136));
      if (Number.isNaN(length)) throw new ErreurTar("invalid header");
      if ("xgLK".includes(type)) {
        if (length < 0 || length > CHUNK) throw new ErreurTar("extended header too large");
        const data = (await read(Math.ceil(length / TAR_BLOCK_SIZE) * TAR_BLOCK_SIZE)).subarray(0, length);
        if (data.length < length) throw new ErreurTar("unexpected end of data");
        if (type === "x") extended = { ...extended, ...paxFields(data) };
        else if (type === "L") extended = { ...extended, path: text(data) };
        continue;
      }
      if (++seen > o.maxMembres) throw new ArchiveTropGrosse();
      const name = ("path" in extended ? extended.path : nameOf(block)) ?? "";
      const size = extended.size ?? length;
      extended = {};
      const parts = name.split("/").filter((p) => p !== "" && p !== ".");
      const inside = parts.length > 0 && !name.startsWith("/") && !parts.includes("..");
      const dest = path.join(root, ...parts);
      const isFolder = type === "5" || (type === "\0" && text(block.subarray(0, 100))?.endsWith("/"));
      const body = content(read, isFolder ? 0 : size);
      if (inside && isFolder) mkdirSync(dest, { recursive: true });
      else if (inside && "0\u00007".includes(type)) {
        total += Math.max(0, size);
        if (total > o.maxTotal) throw new ArchiveTropGrosse();
        mkdirSync(path.dirname(dest), { recursive: true });
        await writeFile(dest, body);
        files += 1;
      }
      while (!(await body.next()).done);
    }
  } finally {
    source.destroy();
  }
}
