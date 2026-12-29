// SPDX-License-Identifier: MIT
/** packages/sandbox/src/cycle.ts — per-account lifecycle lock: process queue, then `<SANDBOX_DIR>/.lifecycle_locks/u<uid>.lock` shared between processes. */
import { mkdirSync } from "node:fs";
import path from "node:path";

import { inTurn, journalDe } from "@elpis/common";
import type { Places } from "@elpis/common";
import { config } from "@elpis/config";
import { VerrouFichier, VerrouOccupe } from "@elpis/locks";

/** `_LIFECYCLE_VERROU_DELAI_S` et `_LIFECYCLE_PEREMPTION_S` (ms), réglables par les tests. */
export const reglagesCycle = { delaiMs: 120_000, peremptionMs: 120_000 };

const filesParCompte = new Map<number, Places>();

/** System error from Node (`errno` and `syscall`), not a programming `ERR_*` error. */
function estErreurSysteme(e: unknown): boolean {
  const err = e as { errno?: unknown; syscall?: unknown } | null;
  return typeof err?.errno === "number" && typeof err.syscall === "string";
}

/** `_lifecycle_verrou` : elpis.verrou.v1.1 avec battement ; délai dépassé ou erreur système : on continue sans (`null`). */
export async function verrouDeCycle(uid: number, signal?: AbortSignal): Promise<VerrouFichier | null> {
  try {
    const d = path.posix.join(config.SANDBOX_DIR, ".lifecycle_locks");
    mkdirSync(config.SANDBOX_DIR, { recursive: true });
    try {
      mkdirSync(d, { mode: 0o700 });
    } catch (e) {
      if ((e as { code?: unknown }).code !== "EEXIST") throw e;
    }
    const verrou = new VerrouFichier(path.posix.join(d, `u${uid}.lock`), {
      delaiMs: reglagesCycle.delaiMs,
      peremptionMs: reglagesCycle.peremptionMs,
      battement: true,
    });
    await verrou.acquerir(signal ? { signal } : {});
    return verrou;
  } catch (e) {
    if (e instanceof VerrouOccupe) {
      journalDe("sandbox").warn(
        `[sandbox] inter-process lifecycle lock not obtained (user_id=${uid}): going on`,
      );
      return null;
    }
    if (estErreurSysteme(e)) return null;
    throw e;
  }
}

/** `_lifecycle_lock(uid)` : file du process par compte, puis verrou de fichier partagé ; `signal` interrompt les deux attentes. */
export function sousVerrouDeCycle<T>(uid: number, f: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  return inTurn(
    filesParCompte,
    uid,
    async () => {
      const verrou = await verrouDeCycle(uid, signal);
      try {
        return await f();
      } finally {
        await verrou?.rendre();
      }
    },
    { signal },
  );
}
