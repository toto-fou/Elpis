// SPDX-License-Identifier: MIT
/** packages/common/src/legacy/fichiers.ts — strict UTF-8 text as the frozen zones read it. */
import { utf8DecodeMessage } from "../fichiers";

/** Strict UTF-8 decoding whose refusal is a plain `Error` carrying `utf8DecodeMessage`, the error the frozen zones catch. */
export function decoderUtf8Py(octets: Buffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(octets);
  } catch {
    throw new Error(utf8DecodeMessage(octets));
  }
}
