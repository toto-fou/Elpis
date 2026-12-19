// SPDX-License-Identifier: MIT
/** services/browser/src/reglages.ts — réglages lus au démarrage : mutex des sessions, dossiers de données du service (son dossier courant). */
import fs from "fs";
import path from "path";

// ── Mutex par session (AUDIT 2026-06) ───────────────────────────────
// Sérialise les requêtes qui opèrent sur la même page Playwright (non
// réentrante). Kill switch PW_SESSION_MUTEX=0 → comportement historique
// exact (aucune sérialisation). Sessions différentes : toujours parallèles.
export const PW_MUTEX = process.env.PW_SESSION_MUTEX !== "0";
export const LOCK_WAIT_MS = parseInt(process.env.PW_LOCK_WAIT_MS || "90000", 10); // > goto 60 s
export const LOCK_MAX_W = parseInt(process.env.PW_LOCK_MAX_WAITERS || "8", 10);

// Data of the service: its current folder (a volume of the container, closed to the agent's account).
export const SCREENSHOT_DIR = path.resolve("screenshots");
/** HAR, videos and traces until they are given to the account. */
export const RECORDINGS_DIR = path.resolve("recordings");

/** Folders of the service; what a former run was recording is dropped. */
export function creerDossiers(): void {
  fs.rmSync(RECORDINGS_DIR, { recursive: true, force: true });
  for (const dir of [SCREENSHOT_DIR, RECORDINGS_DIR]) fs.mkdirSync(dir, { recursive: true });
}
