// SPDX-License-Identifier: MIT
/** apps/core/src/ops/erreurs-os.ts — system errors of Node in the backup, restore and CLI code: how they are recognized, which ones mean that nothing is there, and the text an administrator reads. */
import { statSync } from "node:fs";
import type { BigIntStats } from "node:fs";

import { isErrno } from "@elpis/common";

interface ErreurSysteme {
  code: string;
}

/** An I/O error of Node: an `Error` whose `code` is an errno name (`EACCES`, `ENOENT`…). */
export function estErreurOs(e: unknown): e is Error & ErreurSysteme {
  return (
    e instanceof Error &&
    typeof (e as { code?: unknown }).code === "string" &&
    /^E[A-Z0-9]+$/u.test((e as unknown as { code: string }).code)
  );
}

/** What an administrator reads for an error: a system error's own Node message (its code when that is empty), otherwise the message. */
export function errorText(e: unknown): string {
  if (estErreurOs(e)) return e.message || e.code;
  return e instanceof Error ? e.message : String(e);
}

/** The last line of a command that fails: a system error's Node message, `Name: message` for any other error. */
export function errorLine(e: unknown): string {
  return e instanceof Error && !estErreurOs(e) ? `${e.name}: ${e.message}` : errorText(e);
}

/** Entry at `p` with links followed, `undefined` when there is none: no entry, a dead link or a link loop; any other failure throws. */
export function statIfPresent(p: string): BigIntStats | undefined {
  try {
    return statSync(p, { bigint: true, throwIfNoEntry: false });
  } catch (e) {
    if (isErrno(e, "ELOOP")) return undefined;
    throw e;
  }
}
