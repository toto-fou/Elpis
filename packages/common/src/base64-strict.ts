// SPDX-License-Identifier: MIT
/** packages/common/src/base64-strict.ts — strict reading of standard Base64: alphabet and padding exact. */
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u;

/** Bytes of a standard Base64 text, `null` when malformed. */
export function base64Strict(text: string): Buffer | null {
  return BASE64.test(text) ? Buffer.from(text, "base64") : null;
}
