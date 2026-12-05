// SPDX-License-Identifier: MIT
/** packages/common/src/legacy/fichiers.ts — file existence and strict UTF-8 text as the frozen zones read them. */
import { statSync } from "node:fs";

import { utf8DecodeMessage } from "../fichiers";

/** Strict UTF-8 decoding whose refusal is a plain `Error` carrying `utf8DecodeMessage`, the error the frozen zones catch. */
export function decoderUtf8Py(octets: Buffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(octets);
  } catch {
    throw new Error(utf8DecodeMessage(octets));
  }
}

const ERRNO_IGNORES: ReadonlySet<string> = new Set(["ENOENT", "ENOTDIR", "EBADF", "ELOOP"]);

/** `Path.stat()` de Python 3.13 vu par `is_file`/`is_dir` : `null` si absent, lien mort ou non encodable ; EACCES, EIO… lèvent. */
function statPy(p: string): ReturnType<typeof statSync> | null {
  if (!p.isWellFormed() || p.includes("\0")) return null;
  try {
    return statSync(p);
  } catch (e) {
    if (ERRNO_IGNORES.has(String((e as { code?: unknown }).code))) return null;
    throw e;
  }
}

export function estFichierPy(p: string): boolean {
  return statPy(p)?.isFile() ?? false;
}
