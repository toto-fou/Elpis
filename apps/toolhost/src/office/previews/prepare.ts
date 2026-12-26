// SPDX-License-Identifier: MIT
/** apps/toolhost/src/office/previews/prepare.ts — a file made ready to be shown: its pages as a PDF, or the grid of a workbook, once per version of the file. */
import { mkdirSync, renameSync, rmSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { DRAWN_BY } from "@elpis/office";

import type { AgentClient } from "../../files";
import { engine } from "../engine/pool";
import {
  cacheKey,
  changeManifest,
  isRegularFile,
  keyDir,
  newJobDir,
  publish,
  readManifest,
  touch,
} from "./cache";
import { checkPdf, openOoxml } from "./checks";
import { buildXlsxSheet, HEAD_ROWS, settled, xlsxSkeleton } from "./grid";
import type { GridSheet, Manifest, SheetSource } from "./manifest-schema";
import { drawPages } from "./pages";
import { maybePruneUser } from "./prune";
import { scheduleSheetBuild, XLSX_SRC } from "./sheets";
import { openSource, snapshotTo } from "./source";
import type { Source } from "./source";
import { inTurn } from "./turns";

const PDF_NAME = "doc.pdf";
type View = "pages" | "grid";

/** What the front receives of a manifest for a view. */
export function payload(m: Manifest, view: View) {
  const { kind, key, rel, size, mtime, pages, grid } = m;
  const name = encodeURIComponent(`${path.posix.parse(rel).name || "document"}.pdf`);
  return {
    kind,
    key,
    rel,
    size,
    mtime,
    view,
    pages: view === "pages" && pages ? { url: `/api/sandbox/office/pdf/${key}/${name}`, ...pages } : null,
    grid: view === "grid" && grid ? grid : null,
    has: { pages: pages !== undefined, grid: grid !== undefined },
  };
}

/** The PDF of a preview, `null` when it is gone. */
export function pdfFile(userDir: string, key: string): string | null {
  const file = path.join(keyDir(userDir, key), PDF_NAME);
  return isRegularFile(file) ? file : null;
}

/** The preview asked for, made if the cache does not hold it; the same file is made once, however many ask. */
export async function prepare(o: {
  uid: number;
  userDir: string;
  root: string;
  path: string;
  view: string | null;
  agent: AgentClient;
}): Promise<ReturnType<typeof payload>> {
  const src = await openSource(o.agent, o.root, o.path);
  const key = cacheKey(o.uid, src.rel, src.st, src.kind === "pdf" ? "pdf" : DRAWN_BY);
  const view = src.kind === "xlsx" && o.view !== "pages" ? "grid" : "pages";
  const d = keyDir(o.userDir, key);
  const cached = await readManifest(d);
  if (cached?.[view]) {
    touch(d);
    return payload(cached, view);
  }
  return inTurn(`key-${key}`, async () => {
    const m = await readManifest(d);
    return payload(m?.[view] ? m : await build(o.uid, o.userDir, src, key, view), view);
  });
}

async function build(uid: number, userDir: string, src: Source, key: string, view: View): Promise<Manifest> {
  if (view === "pages" && src.kind !== "pdf") engine.warm();
  const job = newJobDir(userDir, key);
  try {
    const input = path.join(job, "input");
    await snapshotTo(src, input);
    const made =
      src.kind === "pdf"
        ? await keepPdf(job, input)
        : view === "grid"
          ? await openGrid(job, input)
          : await inTurn(`pages-${uid}`, () => makePages(job, input, src.kind, userDir));
    const d = keyDir(userDir, key);
    publish(job, d, made.files);
    const { rel, kind, st } = src;
    const { size, mtime } = st;
    const manifest = await changeManifest(d, (known): Manifest => ({
      ...(known ?? { v: 1, key, rel, kind, size, mtime, created: Date.now() / 1000 }),
      ...made.manifest,
    }));
    await maybePruneUser(userDir);
    if (made.unfinished !== undefined) scheduleSheetBuild(userDir, key, made.unfinished);
    return manifest;
  } finally {
    rmSync(job, { recursive: true, force: true });
  }
}

/** What a preview adds to the manifest, its files in the work folder, and the sheet still to be built. */
interface Made {
  readonly manifest: Pick<Manifest, "pages" | "grid" | "grid_src">;
  readonly files: readonly string[];
  readonly unfinished?: number;
}

async function keepPdf(job: string, input: string): Promise<Made> {
  await checkPdf(input);
  renameSync(input, path.join(job, PDF_NAME));
  return { manifest: { pages: { count: null, truncated: false } }, files: [PDF_NAME] };
}

async function makePages(job: string, input: string, kind: string, account: string): Promise<Made> {
  const file = await readFile(input);
  await openOoxml(file, kind);
  const { pdf, count, truncated } = await drawPages(file, account);
  await writeFile(path.join(job, PDF_NAME), pdf);
  return { manifest: { pages: { count, truncated } }, files: [PDF_NAME] };
}

/** The sheets of a workbook, with the head of the first one that shows. */
async function openGrid(job: string, input: string): Promise<Made> {
  const zf = await openOoxml(await readFile(input), "xlsx");
  const [grid, sources] = await xlsxSkeleton(zf);
  const folder = path.join(job, "grid");
  mkdirSync(folder);
  const first = Math.max(
    0,
    grid.sheets.findIndex((s) => !s.hidden),
  );
  const source = sources[first] as SheetSource;
  const sheet = grid.sheets[first] as GridSheet;
  const stats = await buildXlsxSheet(zf, folder, source, first, {
    maxRows: source.no_dim ? null : HEAD_ROWS,
  });
  Object.assign(sheet, settled(stats, sheet.rows), { cols: Math.max(stats.cols, sheet.cols) });
  renameSync(input, path.join(job, XLSX_SRC));
  return {
    manifest: { grid, grid_src: sources },
    files: [XLSX_SRC, "grid"],
    ...(sheet.complete ? {} : { unfinished: first }),
  };
}
