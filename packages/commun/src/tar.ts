// SPDX-License-Identifier: MIT
/** packages/commun/src/tar.ts — shared pieces of the tar writers (ustar and pax): block size, padding, pax record, checksum, end of archive. */

export const TAR_BLOCK_SIZE = 512;
const RECORD_SIZE = 20 * TAR_BLOCK_SIZE;

/** Zero bytes that complete a content to a whole number of blocks. */
export function tarPadding(size: number): Buffer {
  return Buffer.alloc((TAR_BLOCK_SIZE - (size % TAR_BLOCK_SIZE)) % TAR_BLOCK_SIZE);
}

/** Pax record `<length> key=value\n`, the length counting itself. */
export function paxRecord(key: string, value: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(` ${key}=`, "utf8"), value, Buffer.from("\n")]);
  let length = body.length + 1;
  while (String(length).length + body.length !== length) length = String(length).length + body.length;
  return Buffer.concat([Buffer.from(String(length)), body]);
}

/** Writes the checksum of a ustar header whose checksum field is already filled with spaces. */
export function signTarHeader(b: Buffer): void {
  let sum = 0;
  for (const byte of b) sum += byte;
  b.write(sum.toString(8).padStart(6, "0") + "\0 ", 148, 8, "latin1");
}

/** Two empty blocks, then padding to the 10 KiB record like `tarfile`. */
export function finishTarArchive(parts: Buffer[]): Buffer {
  const archive = Buffer.concat([...parts, Buffer.alloc(2 * TAR_BLOCK_SIZE)]);
  return Buffer.concat([archive, Buffer.alloc((RECORD_SIZE - (archive.length % RECORD_SIZE)) % RECORD_SIZE)]);
}
