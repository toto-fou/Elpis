// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/reading.ts — faithful reading of sandbox files: strict UTF-8 decoding (BOM remembered, line endings noted, loss reported), binary detection on the first block, stream head and hex dump. */
import { log } from "../../platform/log";
import { SNIFF_BYTES, looksBinary } from "../../utils/office-model.ts";

type LineEnding = "lf" | "crlf" | "cr" | "mixed" | null;

interface DecodedText {
  text: string;
  bom: boolean;
  lossy: boolean;
  eol: LineEnding;
}

export interface HexLine {
  offset: string;
  hex: string;
  ascii: string;
}

/** Offset / hex / ASCII lines, 16 bytes per line, at most `max` bytes. */
export function hexDump(bytes: Uint8Array, max?: number): HexLine[] {
  const lines: HexLine[] = [];
  const limit = Math.min(bytes.length, max || 65536);
  for (let i = 0; i < limit; i += 16) {
    const chunk = Array.from(bytes.slice(i, i + 16));
    lines.push({
      offset: i.toString(16).padStart(8, "0"),
      hex: chunk
        .map((b) => b.toString(16).padStart(2, "0"))
        .join(" ")
        .padEnd(48, " "),
      ascii: chunk.map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : ".")).join(""),
    });
  }
  return lines;
}

/** Concatenates stream chunks into `n` bytes at most. */
function concat(parts: readonly Uint8Array[], n: number): Uint8Array {
  const out = new Uint8Array(n);
  let off = 0;
  for (const p of parts) {
    if (off >= n) break;
    const taken = Math.min(p.length, n - off);
    out.set(p.subarray(0, taken), off);
    off += taken;
  }
  return out;
}

/** Reads at most `n` bytes then cuts the stream (a multi-GB binary is never downloaded for 4 KB). */
export async function readHead(res: Response, n: number): Promise<Uint8Array> {
  const body = res.body;
  if (!body || typeof body.getReader !== "function") {
    return new Uint8Array(await res.arrayBuffer()).slice(0, n);
  }
  const reader = body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    while (size < n) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      size += value.length;
    }
  } finally {
    reader.cancel().catch((err: unknown) => log.debug("[editor] stream cancel failed:", err));
  }
  return concat(parts, Math.min(size, n));
}

export function lineEnding(text: string): LineEnding {
  let crlf = 0;
  let lf = 0;
  let cr = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 13) {
      if (text.charCodeAt(i + 1) === 10) {
        crlf++;
        i++;
      } else cr++;
    } else if (c === 10) lf++;
  }
  const kinds = Number(crlf > 0) + Number(lf > 0) + Number(cr > 0);
  if (!kinds) return null;
  if (kinds > 1) return "mixed";
  return crlf ? "crlf" : lf ? "lf" : "cr";
}

/** Strict UTF-8, BOM removed but remembered; non-UTF-8 content is decoded with replacement and marked `lossy`. */
export function decodeText(bytes: Uint8Array): DecodedText {
  const bom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const body = bom ? bytes.subarray(3) : bytes;
  let text: string;
  let lossy = false;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(body);
  } catch {
    text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(body);
    lossy = true;
  }
  return { text, bom, lossy, eol: lineEnding(text) };
}

/** Decoded text, or `{ binary: true }` as soon as the first block reveals a binary (stream cut at once). */
export async function readTextOrBinary(res: Response): Promise<DecodedText | { binary: true }> {
  const body = res.body;
  if (!body || typeof body.getReader !== "function") {
    const all = new Uint8Array(await res.arrayBuffer());
    if (looksBinary(all.subarray(0, SNIFF_BYTES))) return { binary: true };
    return decodeText(all);
  }
  const reader = body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  let probed = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    size += value.length;
    if (!probed && size >= SNIFF_BYTES) {
      probed = true;
      if (looksBinary(concat(parts, SNIFF_BYTES))) {
        reader.cancel().catch((err: unknown) => log.debug("[editor] stream cancel failed:", err));
        return { binary: true };
      }
    }
  }
  const all = concat(parts, size);
  if (!probed && looksBinary(all)) return { binary: true };
  return decodeText(all);
}
