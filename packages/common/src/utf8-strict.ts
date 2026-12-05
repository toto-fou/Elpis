// SPDX-License-Identifier: MIT
/** packages/common/src/utf8-strict.ts — the UTF-8 encoders: the strict one with the error a text with no UTF-8 form raises, and the lossy one of hashed ids. */

/** A text holding a lone surrogate has no UTF-8 form; `message` carries the position when the caller knows it. */
export class Utf8EncodeError extends Error {
  constructor(message = "'utf-8' codec can't encode character: surrogates not allowed") {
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
