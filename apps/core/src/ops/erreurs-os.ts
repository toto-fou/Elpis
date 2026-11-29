// SPDX-License-Identifier: MIT
/** apps/core/src/ops/erreurs-os.ts — system errors of Node in the backup, restore and CLI messages: how they are recognized and the text an administrator reads. */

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
