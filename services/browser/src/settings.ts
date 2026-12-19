// SPDX-License-Identifier: MIT
/** services/browser/src/settings.ts — settings read at start: session lock, data folders of the service (its current folder). */
import fs from "fs";
import path from "path";

// Kill switch PW_SESSION_MUTEX=0: no serialization. Requests on the same Playwright page (not reentrant) queue behind one lock; other sessions stay parallel.
export const PW_MUTEX = process.env.PW_SESSION_MUTEX !== "0";
export const LOCK_WAIT_MS = parseInt(process.env.PW_LOCK_WAIT_MS || "90000", 10); // > goto 60 s
export const LOCK_MAX_W = parseInt(process.env.PW_LOCK_MAX_WAITERS || "8", 10);

// Data of the service: its current folder (a volume of the container, closed to the agent's account).
export const SCREENSHOT_DIR = path.resolve("screenshots");
/** HAR, videos and traces until they are given to the account. */
export const RECORDINGS_DIR = path.resolve("recordings");

/** Creates the folders of the service and drops what a former run was recording. */
export function createFolders(): void {
  fs.rmSync(RECORDINGS_DIR, { recursive: true, force: true });
  for (const dir of [SCREENSHOT_DIR, RECORDINGS_DIR]) fs.mkdirSync(dir, { recursive: true });
}
