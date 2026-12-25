// SPDX-License-Identifier: MIT
/** apps/toolhost/src/office/previews/sheets.ts — the sheets of a cached workbook, built when they are read: the head first, the rest in the background. */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { journalDe, warnThrottled } from "@elpis/common";

import { redactedCause } from "../../redacted-cause";
import { changeManifest, isRegularFile, keyDir, readManifest, touch } from "./cache";
import { openZip } from "./checks";
import { buildXlsxSheet, CHUNK_ROWS, HEAD_ROWS, settled } from "./grid";
import { inTurn, isHeld } from "./turns";

const log = journalDe("office");
export const XLSX_SRC = "src.xlsx";

const builds = new Map<string, Promise<void>>();

/** Waits for the builds under way in the background. */
export async function drainSheetBuilds(): Promise<void> {
  while (builds.size) await Promise.all(builds.values());
}

/** Builds a sheet in the background, one build at a time per sheet of a file. */
export function scheduleSheetBuild(userDir: string, key: string, sheet: number): void {
  const name = `${key}-${sheet}`;
  if (builds.has(name)) return;
  const build = ensureSheetBuilt(keyDir(userDir, key), sheet)
    .catch((e: unknown) => warnThrottled("office: building a sheet in the background", redactedCause(e)))
    .finally(() => builds.delete(name));
  builds.set(name, build);
}

/** Builds a sheet that is not built yet, or its head; `file`: enough for the caller, whatever is still being built. */
async function ensureSheetBuilt(d: string, sheet: number, isHead = false, file?: string): Promise<void> {
  const name = `grid-${path.basename(d)}-${sheet}`;
  while (file !== undefined && isHeld(name)) {
    if (isRegularFile(file)) return;
    await sleep(50);
  }
  await inTurn(name, () => buildSheet(d, sheet, isHead));
}

async function buildSheet(d: string, sheet: number, isHead: boolean): Promise<void> {
  const m = await readManifest(d);
  const known = m?.grid?.sheets[sheet];
  const source = m?.grid_src?.[sheet];
  const workbook = path.join(d, XLSX_SRC);
  if (!known || known.complete || !source || !isRegularFile(workbook)) return;
  const start = performance.now();
  const zf = openZip(await readFile(workbook));
  const stats = await buildXlsxSheet(zf, path.join(d, "grid"), source, sheet, {
    maxRows: isHead ? HEAD_ROWS : null,
  });
  log.info(
    `[office] sheet ${sheet}: ${stats.rows} rows in ${Math.round(performance.now() - start)} ms (${isHead ? "head" : "whole"}) key=${path.basename(d).slice(0, 8)}`,
  );
  await changeManifest(d, (now) => {
    const entry = now?.grid?.sheets[sheet];
    if (!now || !entry) return null;
    Object.assign(entry, settled(stats, entry.rows));
    return now;
  });
}

/** The file of a chunk, built when it is missing, and the size of its sheet as known then; `null` when there is no such chunk. */
export async function sheetChunk(
  userDir: string,
  key: string,
  sheet: number,
  chunk: number,
): Promise<{ file: string; rows: number; cols: number; complete: boolean } | null> {
  const d = keyDir(userDir, key);
  const known = (await readManifest(d))?.grid?.sheets[sheet];
  if (!known) return null;
  const file = path.join(d, "grid", `s${sheet}`, `c${chunk}.json`);
  if (!known.complete) {
    if (!isRegularFile(file) && known.chunks === 0 && chunk * CHUNK_ROWS < HEAD_ROWS)
      await ensureSheetBuilt(d, sheet, true, file);
    scheduleSheetBuild(userDir, key, sheet);
    if (!isRegularFile(file)) await ensureSheetBuilt(d, sheet, false, file);
  }
  if (!isRegularFile(file)) return null;
  touch(d);
  const { rows, cols, complete } = (await readManifest(d))?.grid?.sheets[sheet] ?? known;
  return { file, rows, cols, complete };
}
