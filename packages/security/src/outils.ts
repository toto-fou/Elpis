// SPDX-License-Identifier: MIT
/** packages/security/src/outils.ts — strict UTF-8 decoding, for key texts, tokens and passwords. */
import { UTF8 } from "@elpis/common";

/** Text of UTF-8 bytes, a leading byte-order mark kept as U+FEFF; `undefined` when the bytes are not UTF-8. */
export function decodeUtf8Strict(bytes: Uint8Array): string | undefined {
  try {
    return UTF8.strict.decode(bytes);
  } catch (e) {
    if (e instanceof TypeError) return undefined;
    throw e;
  }
}
