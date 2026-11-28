// SPDX-License-Identifier: MIT
/** packages/security/src/outils.ts — strict UTF-8 both ways and the ASCII test, for key texts, tokens and passwords. */
const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** A text holding a lone surrogate has no UTF-8 form. */
export class Utf8EncodeError extends Error {
  constructor() {
    super("'utf-8' codec can't encode character: surrogates not allowed");
    this.name = "Utf8EncodeError";
  }
}

/** UTF-8 bytes of `text`; a lone surrogate is refused instead of becoming U+FFFD, so two texts never give the same key bytes. */
export function encodeUtf8Strict(text: string): Buffer {
  if (!text.isWellFormed()) throw new Utf8EncodeError();
  return Buffer.from(text, "utf8");
}

/** Text of UTF-8 bytes, a leading byte-order mark kept as U+FEFF; `undefined` when the bytes are not UTF-8. */
export function decodeUtf8Strict(bytes: Uint8Array): string | undefined {
  try {
    return STRICT_UTF8.decode(bytes);
  } catch (e) {
    if (e instanceof TypeError) return undefined;
    throw e;
  }
}

export function estAscii(s: string): boolean {
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 0x7f) return false;
  return true;
}
