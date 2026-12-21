// SPDX-License-Identifier: MIT
/** services/browser/src/settings.ts — settings read at start: session lock, data folders of the service (its current folder). */
import fs from "fs";
import path from "path";

// Requests on the same Playwright page (not reentrant) queue behind one lock; other sessions stay parallel.
export const LOCK_WAIT_MS = 90_000; // > goto 60 s
export const LOCK_MAX_W = 8;

// Data of the service: its current folder (a volume of the container, closed to the agent's account).
export const SCREENSHOT_DIR = path.resolve("screenshots");
/** HAR, videos and traces until they are given to the account. */
export const RECORDINGS_DIR = path.resolve("recordings");

/** Creates the folders of the service, without what a former run left there. */
export function createFolders(): void {
  for (const dir of [SCREENSHOT_DIR, RECORDINGS_DIR]) {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
  }
}
