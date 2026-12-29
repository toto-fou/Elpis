// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/composer/attached.ts — what a message holds of a file attached to it: its text, or its place in the sandbox when the assistant has to open it. */

/** Longest text written in a message, in bytes; the assistant reads a longer one in the sandbox, by parts. */
export const TEXT_MAX = 100 * 1024;
/** Longest file whose text the page looks for. */
const READ_MAX = 5 * 1024 * 1024;

const PLACE = /^In your sandbox: \/work\/(.+) \((\d+) bytes\)\./;
const isControl = (byte: number): boolean => byte < 9 || (byte > 13 && byte < 32 && byte !== 27);

/** Text of a file: UTF-16 when it is marked so, UTF-8, else Windows-1252; `null` for anything else than text. */
export function textOf(bytes: Uint8Array): string | null {
  const [first, second] = bytes;
  if (first === 0xff && second === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (first === 0xfe && second === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  if (bytes.some(isControl)) return null;
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch (err) {
    if (!(err instanceof TypeError)) throw err;
    text = new TextDecoder("windows-1252").decode(bytes);
  }
  return /^(?:%PDF-|\{\\rtf)/.test(text) ? null : text;
}

/** How a message carries a file: `content`, its text, or nothing when the assistant opens it (`letOpen` turns its tools on); `null`: neither is possible. */
export async function readAttached(
  name: string,
  file: Blob,
  letOpen: (name: string) => boolean,
): Promise<{ content?: string } | null> {
  const long = file.size > TEXT_MAX;
  // A long file the assistant can open is not read by the page.
  if (long && letOpen(name)) return {};
  const text = file.size <= READ_MAX ? textOf(new Uint8Array(await file.arrayBuffer())) : null;
  if (text !== null) return { content: text };
  return !long && letOpen(name) ? {} : null;
}

/** A file as the message carries it; `body`: its text, or `placeOf`. */
export const fileBlock = (name: string, body: string): string =>
  `--- FILE: ${name} ---\n${body}\n--- END FILE ---`;

/** Where the assistant finds a file of the sandbox. */
export const placeOf = (path: string, size: number): string =>
  `In your sandbox: /work/${path} (${size} bytes). Open it with your tools before you answer about it.`;

/** The file of the sandbox a block points to; `null` for a text. */
export function readPlace(body: string): { path: string; size: number } | null {
  const [, path, size] = PLACE.exec(body) ?? [];
  return path === undefined ? null : { path, size: Number(size) };
}
