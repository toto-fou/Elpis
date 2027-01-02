// SPDX-License-Identifier: MIT
/** apps/core/src/runtime-files.ts — files the processes of an install share while they run: where they are, and the date one moves forward for the others to read again. */
import { closeSync, openSync, renameSync, statSync, utimesSync } from "node:fs";
import { join } from "node:path";

/** Path of a runtime file: the one `variable` names, else `ELPIS_RUNTIME_DIR/<name>`, else `fallback`. */
export function runtimePath(name: string, variable: string, fallback: string): string {
  const own = (process.env[variable] ?? "").trim();
  if (own) return own;
  const root = (process.env["ELPIS_RUNTIME_DIR"] ?? "").trim();
  return root ? join(root, name) : fallback;
}

/** Moves the date of a file at least 1 µs forward, creating it; a file of another user, whose date is refused, is replaced by a new one. */
export function advanceStamp(path: string, mode = 0o666): void {
  closeSync(openSync(path, "a", mode));
  const before = statSync(path, { bigint: true }).mtimeNs;
  const now = BigInt(Date.now()) * 1_000_000n;
  const date = Number(now > before + 1_000n ? now : before + 1_000n) / 1e9;
  try {
    utimesSync(path, date, date);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EPERM") throw e;
    const fresh = `${path}.${process.pid}.tmp`;
    closeSync(openSync(fresh, "w", mode));
    utimesSync(fresh, date, date);
    renameSync(fresh, path);
  }
}
