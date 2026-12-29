// SPDX-License-Identifier: MIT
/** packages/common/src/utf8-strict.ts — the UTF-8 encoders (the strict one with the error a text with no UTF-8 form raises, the lossy one of hashed ids) and the shared decoders of whole texts. */
import { isErrno } from "./errors";

/** Decoders of whole texts, never of a stream: a strict one throws on invalid bytes, `lenient` gives U+FFFD; only `strictNoBom` drops a leading BOM. */
export const UTF8 = {
  strict: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }),
  strictNoBom: new TextDecoder("utf-8", { fatal: true }),
  lenient: new TextDecoder("utf-8", { ignoreBOM: true }),
} as const;

/** Refusal of a strict decoder: the bytes are not UTF-8. */
export function isDecodeError(e: unknown): boolean {
  return isErrno(e, "ERR_ENCODING_INVALID_ENCODED_DATA");
}

/** A text holding a lone surrogate has no UTF-8 form; `message` carries the position when the caller knows it. */
export class Utf8EncodeError extends Error {
  constructor(message = "lone surrogate, not encodable as UTF-8") {
    super(message);
    this.name = "Utf8EncodeError";
  }
}

/** UTF-8 bytes of `text`; a lone surrogate is refused instead of becoming U+FFFD, so two texts never give the same bytes. */
export function encodeUtf8Strict(text: string): Buffer {
  if (!text.isWellFormed()) throw new Utf8EncodeError();
  return Buffer.from(text, "utf8");
}

/** UTF-8 bytes of `text` with each lone surrogate written `?`: the bytes hashed into stored ids and signatures. */
export function utf8Lossy(text: string): Buffer {
  return Buffer.from(text.replace(/\p{Cs}/gu, "?"), "utf8");
}
