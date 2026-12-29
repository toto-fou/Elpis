// SPDX-License-Identifier: MIT
/** packages/common/src/tar.ts — tar archives of skill folders: ustar headers, what they cannot hold in a pax header, end padded like `tarfile`. */
import { isAscii } from "./code-points";

export const TAR_BLOCK_SIZE = 512;
/** Largest number of an account field and of a date field. */
const MAX_ID = 0o7777777;
const MAX_DATE = 0o77777777777;

/** Zero bytes that complete a content to a whole number of blocks. */
function padding(size: number, block = TAR_BLOCK_SIZE): Buffer {
  return Buffer.alloc((block - (size % block)) % block);
}

/** Pax record `<length> key=value\n`, the length counting itself. */
function paxRecord(key: string, value: string | number): string {
  const body = ` ${key}=${value}\n`;
  const size = Buffer.byteLength(body);
  let length = size + 1;
  while (String(length).length + size !== length) length = String(length).length + size;
  return `${length}${body}`;
}

/** Sum of the bytes of a ustar header, its checksum field counted as spaces. */
export function tarChecksum(header: Buffer): number {
  return header.reduce((sum, byte, i) => sum + (i >= 148 && i < 156 ? 0x20 : byte), 0);
}

/** Ordinary file (`0`), hard link (`1`), link (`2`), folder (`5`) or pipe (`6`); `mtime` in seconds. */
export interface TarMember {
  readonly name: string;
  readonly type: "0" | "1" | "2" | "5" | "6";
  readonly mode: number;
  readonly mtime: number;
  readonly uid?: number;
  readonly gid?: number;
  readonly link?: string;
  readonly content?: Buffer;
}

function header(m: Omit<TarMember, "type">, type: string, size: number): Buffer {
  const b = Buffer.alloc(TAR_BLOCK_SIZE);
  const octal = (at: number, width: number, value: number): void => {
    b.write(
      Math.trunc(value)
        .toString(8)
        .padStart(width - 1, "0"),
      at,
      "latin1",
    );
  };
  Buffer.from(m.name).copy(b, 0, 0, 100);
  octal(100, 8, m.mode);
  octal(108, 8, m.uid ?? 0);
  octal(116, 8, m.gid ?? 0);
  octal(124, 12, size);
  octal(136, 12, m.mtime);
  b.write(type, 156, "latin1");
  Buffer.from(m.link ?? "").copy(b, 157, 0, 100);
  b.write("ustar\u000000", 257, "latin1");
  b.write(`${tarChecksum(b).toString(8).padStart(6, "0")}\0 `, 148, "latin1");
  return b;
}

/** Header and content of a member, after a pax header for what a ustar field cannot hold: a text over 100 bytes or not ASCII, a number with a fraction or out of its field (then 0 there). */
export function tarMember(m: TarMember): Buffer[] {
  const { name, link = "", content = Buffer.alloc(0) } = m;
  const fields = { uid: m.uid ?? 0, gid: m.gid ?? 0, mtime: m.mtime };
  let records = "";
  for (const [key, text] of Object.entries({ path: name, linkpath: link }))
    if (text.length > 100 || !isAscii(text)) records += paxRecord(key, text);
  for (const key of ["uid", "gid", "mtime"] as const) {
    const value = fields[key];
    const fits = value >= 0 && value <= (key === "mtime" ? MAX_DATE : MAX_ID);
    if (!fits || !Number.isInteger(value)) records += paxRecord(key, value);
    if (!fits) fields[key] = 0;
  }
  const pax = Buffer.from(records);
  const extended = header({ name: "././@PaxHeader", mode: 0o644, mtime: fields.mtime }, "x", pax.length);
  return [
    ...(pax.length ? [extended, pax, padding(pax.length)] : []),
    header({ ...m, ...fields }, m.type, content.length),
    content,
    padding(content.length),
  ];
}

/** Two empty blocks, then padding to the 10 KiB record like `tarfile`. */
export function finishTarArchive(parts: Buffer[]): Buffer {
  const archive = Buffer.concat([...parts, Buffer.alloc(2 * TAR_BLOCK_SIZE)]);
  return Buffer.concat([archive, padding(archive.length, 20 * TAR_BLOCK_SIZE)]);
}
