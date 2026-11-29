// SPDX-License-Identifier: MIT
/** apps/core/src/memory/write-trace.ts — a journal or audit append that fails after a successful write is logged at error level. */
import { estErreurAnnulation, journalDe } from "@elpis/common";

/** Runs the append; a failure is reported (label and error name only) and never reaches the caller, except a cancellation. */
export async function appendOrReport(label: string, append: () => Promise<unknown>): Promise<void> {
  try {
    await append();
  } catch (e) {
    if (estErreurAnnulation(e)) throw e;
    journalDe("memory").error(
      `${label} failed after a successful write (${e instanceof Error ? e.name : "non-error"})`,
    );
  }
}
