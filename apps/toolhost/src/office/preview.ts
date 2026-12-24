// SPDX-License-Identifier: MIT
/** apps/toolhost/src/office/preview.ts — Office and PDF previews of the editor: source read by the agent, cache outside /work (same format as the Python services), streamed xlsx grid, PDF by LibreOffice. */
import { createHash, randomBytes } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
  chmodSync,
} from "node:fs";
import { copyFile, open, unlink } from "node:fs/promises";
import path from "node:path";

import { RESTART_SANDBOX, estErreurAgent } from "@elpis/sandbox";
import { estDict, journalDe, Utf8EncodeError, warnThrottled } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { config } from "@elpis/config";
import type { AgentClient, StatEntry } from "../files";
import { SandboxPathError, lexicalRel } from "@elpis/security";

import { OFFICE_KINDS } from "../files/types";
import { ArchiveOffice } from "./archive";
import {
  acquireFirst,
  buildArgv,
  childEnv,
  countPdfPages,
  ensureProfile,
  ErreurOffice,
  intCfg,
  isolationMode,
  loVersionToken,
  monotone,
  officePreview,
  PDF_EXPORT_FILTERS,
  readLogTail,
  releaseLock,
  runSoffice,
  sofficeBin,
  tryLock,
} from "./conversion";
import { parseManifest } from "./manifest-schema";
import type { Manifest, SheetSource } from "./manifest-schema";
import { compileFormats, countRows, dimension, iterRows, numberFormats, sharedStrings, sheets } from "./xlsx";
import { redactedCause, warnUnlessAbsent } from "../redacted-cause";
import { parseUtf8Json } from "../utf8-json";

const log = journalDe("office");

export const KEY_RE = /^[0-9a-f]{40}$/u;
const MANIFEST = "manifest.json";
const PDF_NAME = "doc.pdf";
const CHUNK_ROWS = 200;
const DEFAULT_MAX_MB: Readonly<Record<string, number>> = { docx: 100, pptx: 150, xlsx: 100, pdf: 200 };
const GRID_MAX_ROWS = 200_000;
const GRID_MAX_COLS = 512;
const GRID_CELL_CHARS = 1000;
const GRID_MAX_BYTES = 64 * 1024 * 1024;
const GRID_MAX_SHEETS = 64;
const WIDTH_SAMPLE_ROWS = 200;
const XLSX_SRC = "src.xlsx";
const XLSX_PREFETCH_CHUNKS = 5;
const ZIP_MAX_MEMBERS = 5000;
const ZIP_MAX_TOTAL = 1024 * 1024 * 1024;
const ZIP_MAX_RATIO = 200;
const ZIP_RATIO_FROM = 10 * 1024 * 1024;
const XML_PART_MAX = 2 * 1024 * 1024;
const MAIN_TYPES: Readonly<Record<string, readonly string[]>> = {
  docx: ["wordprocessingml.document.main+xml", "wordprocessingml.template.main+xml"],
  pptx: [
    "presentationml.presentation.main+xml",
    "presentationml.slideshow.main+xml",
    "presentationml.template.main+xml",
  ],
  xlsx: ["spreadsheetml.sheet.main+xml", "spreadsheetml.template.main+xml"],
};
const CFB_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const UNAVAILABLE_CODES = new Set(["agent_unavailable", "container_down", "transport", "timeout"]);

/** `max_bytes`: size cap of a format (`office_preview.max_mb`, at least 1 MB). */
export function maxBytes(kind: string): number {
  const mb = officePreview().max_mb[kind] ?? (DEFAULT_MAX_MB[kind] as number);
  return Math.trunc((mb > 1 ? mb : 1) * 1024 * 1024);
}

/** Root of the cache (a relative setting starts from the data folder), created 0700, brought back to 0700 when this account owns it, refused otherwise: only the tool host reads and writes it. */
export function cacheRoot(): string {
  const raw =
    (process.env["APP_OFFICE_CACHE_DIR"] ?? "").trim() ||
    officePreview().cache_dir.trim() ||
    path.join(config.SANDBOX_DIR, ".office-cache");
  const root = raw.startsWith("/") ? raw : path.join(config.DATA_DIR, raw);
  let st;
  try {
    mkdirSync(root, { recursive: true, mode: 0o700 });
    st = lstatSync(root);
  } catch (e) {
    log.warn(`[office] cache ${root} inutilisable : ${(e as Error).message}`);
    throw new ErreurOffice("failed", 500, "Cache d'aperçu indisponible");
  }
  const isMine = st.isDirectory() && st.uid === process.geteuid?.();
  if (isMine && st.mode & 0o7077) {
    try {
      chmodSync(root, 0o700);
      st = lstatSync(root);
    } catch {
      throw new ErreurOffice("failed", 500, "Cache d'aperçu non sûr");
    }
  }
  if (!isMine || st.mode & 0o077) {
    log.warn(
      `[office] cache ${root} refusé : il doit être un dossier de ce compte, fermé aux autres comptes`,
    );
    throw new ErreurOffice("failed", 500, "Cache d'aperçu non sûr");
  }
  return root;
}

function createDir(d: string): void {
  try {
    mkdirSync(d, { mode: 0o700 });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
  }
}

/** `user_cache_dir`: `<root>/u/<account folder>`. */
function userCacheDir(userDir: string): string {
  if (!userDir || userDir.includes("/") || userDir === "." || userDir === "..")
    throw new ErreurOffice("failed", 500, "Utilisateur invalide");
  const users = path.join(cacheRoot(), "u");
  createDir(users);
  const d = path.join(users, userDir);
  createDir(d);
  return d;
}

/** `key_dir`: folder of a key (forged key: 400). */
function keyDir(userDir: string, key: string): string {
  if (!KEY_RE.test(key || "")) throw new ErreurOffice("invalid", 400, "Clé d'aperçu invalide");
  return path.join(userCacheDir(userDir), key);
}

/** State of the source as the agent sees it (`_Etat`). */
interface SourceState {
  readonly size: number;
  /** Decimal text, as the agent sends it. */
  readonly mtimeNs: string;
  readonly mtime: number;
  readonly dev: number;
  /** Decimal text, as the agent sends it. */
  readonly ino: string;
}

export interface Source {
  readonly agent: AgentClient;
  readonly rel: string;
  readonly kind: string;
  readonly ext: string;
  readonly st: SourceState;
}

/** `PurePosixPath(p).suffix`. */
export function suffix(p: string): string {
  const parts = p.split("/").filter((x) => x !== "" && x !== ".");
  const name = parts[parts.length - 1] ?? "";
  const i = name.lastIndexOf(".");
  return i > 0 && i < name.length - 1 ? name.slice(i) : "";
}

/** `PurePosixPath(p).stem`. */
function stem(p: string): string {
  const parts = p.split("/").filter((x) => x !== "" && x !== ".");
  const name = parts[parts.length - 1] ?? "";
  const i = name.lastIndexOf(".");
  return i > 0 && i < name.length - 1 ? name.slice(0, i) : name;
}

/** `kind_of`. */
export function kindOf(p: string): string | null {
  return OFFICE_KINDS[suffix(p).toLowerCase()] ?? null;
}

export function refusAgent(e: { code: string }): ErreurOffice {
  if (UNAVAILABLE_CODES.has(e.code))
    return new ErreurOffice(
      "unavailable",
      503,
      "Environnement sandbox arrêté — nouvelle tentative dans quelques instants.",
    );
  if (e.code === "bad_response")
    return new ErreurOffice("unavailable", 502, "Réponse invalide de l'environnement sandbox");
  if (e.code === "agent_outdated") return new ErreurOffice("unavailable", 503, RESTART_SANDBOX);
  if (e.code === "changed")
    return new ErreurOffice("changed", 409, "Fichier en cours de modification, réessayez");
  return new ErreurOffice("not_found", 404, "Fichier introuvable");
}

/** `open_source`: the file as the agent sees it (link followed under /work only), supported format, bounded size. */
export async function openSource(agent: AgentClient, root: string, userPath: string): Promise<Source> {
  let rel: string;
  try {
    rel = lexicalRel(root, userPath, { allowRoot: false, tilde: false });
  } catch (e) {
    if (e instanceof SandboxPathError) throw new ErreurOffice("not_found", 404, "Fichier introuvable");
    throw e;
  }
  const ext = suffix(rel).toLowerCase();
  const kind = OFFICE_KINDS[ext];
  if (!kind) throw new ErreurOffice("unsupported", 415, "Format non pris en charge");
  let entries: StatEntry[];
  try {
    entries = await agent.stat([rel]);
  } catch (ex) {
    if (estErreurAgent(ex)) throw refusAgent(ex);
    throw ex;
  }
  if (entries.length !== 1)
    throw new Error(`not enough values to unpack (expected 1, got ${entries.length})`);
  const e = entries[0];
  if (e?.kind !== "file") throw new ErreurOffice("not_found", 404, "Fichier introuvable");
  const st: SourceState = {
    size: Number(e.size),
    mtimeNs: e.mtime_ns,
    mtime: Number(e.mtime_ns) / 1e9,
    dev: e.dev,
    ino: e.ino,
  };
  if (st.size > maxBytes(kind))
    throw new ErreurOffice(
      "too_large",
      413,
      `Fichier trop lourd (max ${Math.floor(maxBytes(kind) / (1024 * 1024))} Mo)`,
    );
  return { agent, rel, kind, ext, st };
}

/** `encode("utf-8", "surrogateescape")`. */
function encodeSurrogateEscape(s: string): Buffer {
  if (s.isWellFormed()) return Buffer.from(s, "utf8");
  const chunks: Buffer[] = [];
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) {
        i++;
        continue;
      }
    }
    if (c < 0xd800 || c > 0xdfff) continue;
    if (c < 0xdc80 || c > 0xdcff) throw new Utf8EncodeError();
    chunks.push(Buffer.from(s.slice(start, i), "utf8"), Buffer.from([c - 0xdc00]));
    start = i + 1;
  }
  chunks.push(Buffer.from(s.slice(start), "utf8"));
  return Buffer.concat(chunks);
}

/** `cache_key`: fingerprint of the account, path, file version and LibreOffice version. */
export function cacheKey(uid: number, rel: string, st: SourceState, version: string): string {
  const raw = `v1|${Math.trunc(uid)}|${rel}|${st.dev}|${st.ino}|${st.mtimeNs}|${st.size}|${version}`;
  return createHash("sha256").update(encodeSurrogateEscape(raw)).digest("hex").slice(0, 40);
}

/** `snapshot_to`: block copy of the version seen at opening (file changed: 409). */
async function snapshotTo(src: Source, dest: string): Promise<void> {
  const size = src.st.size;
  let pos = 0;
  const out = await open(dest, "w");
  try {
    while (pos < size) {
      const n = Math.min(1 << 20, size - pos);
      let data: Buffer;
      try {
        data = (
          await src.agent.read(src.rel, {
            offset: pos,
            length: n,
            maxBytes: n,
            expectSize: String(size),
            expectMtimeNs: src.st.mtimeNs,
            ...(src.st.ino !== "0" ? { expectIno: src.st.ino } : {}),
          })
        ).data;
      } catch (ex) {
        if (estErreurAgent(ex)) throw refusAgent(ex);
        throw ex;
      }
      if (!data.length) throw new ErreurOffice("changed", 409, "Fichier en cours de modification, réessayez");
      await out.write(data);
      pos += data.length;
    }
  } finally {
    await out.close();
  }
}

const unreadable = (): ErreurOffice => new ErreurOffice("invalid", 422, "Fichier illisible");
const abnormal = (): ErreurOffice => new ErreurOffice("invalid", 422, "Archive anormale");

/** `zipfile.ZipFile(path)`: unreadable archive (BadZipFile, OSError, ValueError) → 422. */
async function openZip(filePath: string): Promise<ArchiveOffice> {
  try {
    return await ArchiveOffice.ouvrir(filePath);
  } catch (e) {
    const type = (e as { type?: unknown }).type;
    if (type === "NotImplementedError") throw e;
    if (
      type === "BadZipFile" ||
      type === "UnicodeDecodeError" ||
      e instanceof RangeError ||
      (e as NodeJS.ErrnoException).code !== undefined
    )
      throw unreadable();
    throw e;
  }
}

async function readMember(zf: ArchiveOffice, name: string): Promise<Buffer> {
  const info = zf.info(name);
  if (info === undefined || info.taille > XML_PART_MAX) throw unreadable();
  const f = zf.ouvrirMembre(info);
  let data: Buffer;
  try {
    data = await f.lire(XML_PART_MAX + 1);
  } finally {
    await f.fermer();
  }
  const text = data.toString("latin1");
  if (data.length > XML_PART_MAX || text.includes("<!DOCTYPE") || text.includes("<!ENTITY"))
    throw unreadable();
  return data;
}

/** `check_ooxml`: sound archive of the family its extension announces. */
export async function checkOoxml(filePath: string, kind: string): Promise<void> {
  let head: Buffer;
  try {
    const fh = await open(filePath, "r");
    try {
      const b = Buffer.alloc(8);
      const { bytesRead } = await fh.read(b, 0, 8, 0);
      head = b.subarray(0, bytesRead);
    } finally {
      await fh.close();
    }
  } catch {
    throw unreadable();
  }
  if (head.length >= 8 && head.equals(CFB_MAGIC))
    throw new ErreurOffice("encrypted", 422, "Fichier protégé par mot de passe ou ancien format");
  if (head.subarray(0, 2).toString("latin1") !== "PK") throw unreadable();
  const zf = await openZip(filePath);
  const infos = zf.zip.membres;
  if (infos.length > ZIP_MAX_MEMBERS) throw abnormal();
  let total = 0;
  for (const info of infos) {
    const name = info.nom;
    const parts = name.split("/").filter((p) => p !== "" && p !== ".");
    if (name.includes("\0") || name.includes("\\") || name.startsWith("/") || parts.includes(".."))
      throw abnormal();
    total += info.taille;
    if (info.taille > ZIP_RATIO_FROM && info.taille > ZIP_MAX_RATIO * Math.max(1, info.tailleCompressee))
      throw abnormal();
  }
  if (total > ZIP_MAX_TOTAL) throw abnormal();
  const types = (await readMember(zf, "[Content_Types].xml")).toString("utf8");
  if (!(MAIN_TYPES[kind] ?? []).some((t) => types.includes(t)))
    throw new ErreurOffice("invalid", 422, "Contenu incohérent avec l'extension");
}

/** `check_pdf`: `%PDF-` signature in the first KiB. */
export async function checkPdf(filePath: string): Promise<void> {
  let head: Buffer;
  try {
    const f = await open(filePath, "r");
    try {
      const { bytesRead, buffer } = await f.read(Buffer.alloc(1024), 0, 1024, 0);
      head = buffer.subarray(0, bytesRead);
    } finally {
      await f.close();
    }
  } catch {
    throw unreadable();
  }
  if (!head.toString("latin1").includes("%PDF-")) throw unreadable();
}

function maxRowsLimit(): number {
  return Math.max(CHUNK_ROWS, Math.min(1_048_576, officePreview().xlsx_max_rows));
}

interface GridSheet {
  name: string;
  hidden: boolean;
  rows: number;
  cols: number;
  chunks: number;
  complete: boolean;
  truncated: boolean;
  widths: number[];
}

/** `xlsx_skeleton`: sheet sizes from `<dimension>` (else counted), without reading the rows. */
export async function xlsxSkeleton(
  filePath: string,
): Promise<[{ chunk: number; sheets: GridSheet[]; truncated: boolean }, SheetSource[]]> {
  const zf = await openZip(filePath);
  let metas = await sheets(zf);
  const truncatedSheets = metas.length > GRID_MAX_SHEETS;
  metas = metas.slice(0, GRID_MAX_SHEETS);
  const gridSheets: GridSheet[] = [];
  const sources: SheetSource[] = [];
  for (const m of metas) {
    let dim = await dimension(zf, m.member);
    if (dim === null) {
      const counted = await countRows(zf, m.member, maxRowsLimit());
      dim = counted ? [counted, 0] : null;
    }
    const rows = dim ? Math.min(dim[0], maxRowsLimit()) : 0;
    const cols = dim ? Math.min(dim[1], GRID_MAX_COLS) : 0;
    gridSheets.push({
      name: m.name,
      hidden: m.hidden,
      rows: rows || CHUNK_ROWS,
      cols: cols || 1,
      chunks: 0,
      complete: false,
      truncated: false,
      widths: [],
    });
    sources.push({ member: m.member, date1904: m.date1904, no_dim: rows === 0 });
  }
  if (!gridSheets.length) throw new ErreurOffice("invalid", 422, "Classeur sans feuille lisible");
  return [{ chunk: CHUNK_ROWS, sheets: gridSheets, truncated: truncatedSheets }, sources];
}

interface SheetStats {
  rows: number;
  cols: number;
  chunks: number;
  complete: boolean;
  truncated: boolean;
  widths: number[];
}

const yieldLoop = (): Promise<void> => new Promise((r) => setImmediate(r));

function codePoints(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0xdc00 || c > 0xdfff || i === 0 || s.charCodeAt(i - 1) < 0xd800 || s.charCodeAt(i - 1) > 0xdbff)
      n++;
  }
  return n;
}

/** `build_xlsx_sheet`: JSON chunks of a sheet read as a stream (document row numbers), statistics. */
export async function buildXlsxSheet(
  xlsx: string,
  gridDir: string,
  source: Pick<SheetSource, "member" | "date1904">,
  sheetIdx: number,
  o: { maxRows?: number | null; budget?: number } = {},
): Promise<SheetStats> {
  const maxRows = o.maxRows ?? maxRowsLimit();
  const sdir = path.join(gridDir, `s${sheetIdx}`);
  mkdirSync(sdir, { recursive: true });
  const zf = await openZip(xlsx);
  let nChunk = 0;
  let maxCols = 0;
  let lastRow = 0;
  let truncated = false;
  const widths: number[] = [];
  let buf: string[][] = [];
  let budgetLeft = o.budget ?? GRID_MAX_BYTES;
  const flush = (index: number, rows: string[][], pad = false): void => {
    if (pad) while (rows.length < CHUNK_ROWS) rows.push([]);
    const data = Buffer.from(JSON.stringify(rows), "utf8");
    writeFileSync(path.join(sdir, `c${index}.json`), data);
    budgetLeft -= data.length;
  };
  const sst = await sharedStrings(zf);
  const formats = compileFormats(await numberFormats(zf));
  let pause = performance.now();
  const rowIterator = iterRows(zf, { member: source.member, date1904: source.date1904 }, sst, formats, {
    maxCols: GRID_MAX_COLS,
    cellChars: GRID_CELL_CHARS,
  });
  for await (const [r, cells, cut] of rowIterator) {
    if (performance.now() - pause > 10) {
      await yieldLoop();
      pause = performance.now();
    }
    if (r <= 0) continue;
    if (r > maxRows || budgetLeft <= 0) {
      truncated = true;
      break;
    }
    truncated = truncated || cut;
    budgetLeft -= cells.reduce((n, c) => n + codePoints(c), 0) + 3 * cells.length + 3;
    const idx = r - 1;
    const chunkNo = Math.floor(idx / CHUNK_ROWS);
    while (nChunk < chunkNo) {
      flush(nChunk, buf, true);
      nChunk++;
      buf = [];
    }
    while (buf.length < idx % CHUNK_ROWS) buf.push([]);
    buf.push(cells);
    lastRow = r;
    maxCols = Math.max(maxCols, cells.length);
    if (r <= WIDTH_SAMPLE_ROWS)
      cells.forEach((c, i) => {
        const w = Math.min(40, Math.max(6, codePoints(c)));
        if (i >= widths.length) widths.push(w);
        else if (w > (widths[i] as number)) widths[i] = w;
      });
  }
  flush(nChunk, buf);
  nChunk++;
  while (widths.length < maxCols) widths.push(6);
  return {
    rows: lastRow,
    cols: maxCols,
    chunks: nChunk,
    complete: !truncated,
    truncated,
    widths: widths.slice(0, maxCols),
  };
}

const running = new Set<string>();
const tasks = new Set<Promise<void>>();
let shutdown = new AbortController();

/** Tests and shutdown: waits for the running background builds and conversions. */
export async function drainOfficeTasks(): Promise<void> {
  while (tasks.size) await Promise.allSettled([...tasks]);
}

/** Host shutdown: running LibreOffice conversions killed (group included), background tasks awaited. */
export async function stopOffice(): Promise<void> {
  shutdown.abort(new ErreurOffice("cancelled", 503, "Hôte d'outils en cours d'arrêt"));
  try {
    await drainOfficeTasks();
  } finally {
    shutdown = new AbortController();
  }
}

function spawnOnce(tag: string, f: () => Promise<void>): void {
  if (running.has(tag)) return;
  running.add(tag);
  const t = f().finally(() => {
    running.delete(tag);
    tasks.delete(t);
  });
  tasks.add(t);
}

/** `_schedule_sheet_build`: background build of a sheet, one at a time per (key, sheet). */
function scheduleSheetBuild(userDir: string, key: string, sheet: number): void {
  spawnOnce(`${key}|${sheet}`, async () => {
    try {
      await ensureSheetBuilt(userDir, key, sheet, { wait: false });
    } catch (e) {
      log.debug(`[office] construction de fond échouée (clé=${key.slice(0, 8)}) : ${(e as Error).message}`);
    }
  });
}

/** `want_sheet`: the sheet is about to be read, its build starts in the background (no error surfaces). */
export function wantSheet(userDir: string, key: string, sheet: number): void {
  try {
    const d = keyDir(userDir, key);
    void readManifest(d)
      .then((m) => {
        if (!m || m.sheets === null || sheetIsBuilt(m, sheet)) return;
        if (sheet >= 0 && sheet < m.sheets.length) scheduleSheetBuild(userDir, key, sheet);
      })
      .catch((e: unknown) => warnThrottled("office: scheduling a sheet build", redactedCause(e)));
  } catch (e) {
    warnThrottled("office: preparing a sheet build", redactedCause(e));
  }
}

/** `_sheet_is_built`. */
export function sheetIsBuilt(m: Manifest, sheet: number): boolean {
  return m.sheets?.[sheet]?.complete === true;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function isRegularFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch (e) {
    warnUnlessAbsent("office: checking a preview file", e);
    return false;
  }
}

/** `ensure_sheet_built`: builds the sheet if it is not (one pass, under lock), returns the current manifest. */
async function ensureSheetBuilt(
  userDir: string,
  key: string,
  sheet: number,
  o: { expectedFile?: string; maxRows?: number; wait?: boolean } = {},
): Promise<Manifest | null> {
  const d = keyDir(userDir, key);
  let m = await readManifest(d);
  if (!m || m.sheets === null) return null;
  if (!(sheet >= 0 && sheet < m.sheets.length) || m.sheets[sheet]?.complete === true) return m;
  const src = path.join(d, XLSX_SRC);
  const source: SheetSource | null = m.sources[sheet] ?? null;
  if (!isRegularFile(src) || source === null) return m;
  let fd = await tryLock(`grid-${key}-${sheet}`);
  if (fd === null) {
    if (!(o.wait ?? true)) return m;
    const deadline = monotone() + intCfg("timeout_s", 5, 600);
    while (monotone() < deadline) {
      await sleep(100);
      if (o.expectedFile !== undefined && isRegularFile(o.expectedFile)) return (await readManifest(d)) ?? m;
      m = (await readManifest(d)) ?? m;
      if (sheetIsBuilt(m, sheet)) return m;
      fd = await tryLock(`grid-${key}-${sheet}`);
      if (fd !== null) break;
    }
    if (fd === null) return m;
  }
  try {
    m = (await readManifest(d)) ?? m;
    const sheetRead = m.sheets?.[sheet];
    if (sheetRead === undefined || sheetRead === null || sheetRead.complete) return m;
    const t0 = monotone();
    const stats = await buildXlsxSheet(src, path.join(d, "grid"), source, sheet, {
      ...(o.maxRows !== undefined ? { maxRows: o.maxRows } : {}),
    });
    const partial = o.maxRows !== undefined && stats.rows >= o.maxRows;
    log.info(
      `[office] feuille ${sheet} : ${stats.rows} lignes en ${(monotone() - t0).toFixed(2)} s (${partial ? "tête" : "complète"}) clé=${key.slice(0, 8)}`,
    );
    const sh = sheetRead.raw;
    for (const [k, v] of Object.entries(stats)) sh[k] = v;
    if (partial) {
      sh["complete"] = false;
      sh["truncated"] = false;
      sh["rows"] = Math.max(sheetRead.rows, stats.rows);
    } else sh["rows"] = Math.max(stats.rows, 0);
    writeManifest(d, m.raw);
    return parseManifest(m.raw) ?? m;
  } finally {
    releaseLock(fd);
  }
}

/** `read_manifest`: the v1 manifest (its first MiB read as UTF-8 JSON), `null` otherwise. */
export async function readManifest(d: string): Promise<Manifest | null> {
  let data: unknown;
  try {
    const fh = await open(path.join(d, MANIFEST), "r");
    let raw: Buffer;
    try {
      const b = Buffer.alloc(1024 * 1024);
      const { bytesRead } = await fh.read(b, 0, b.length, 0);
      raw = b.subarray(0, bytesRead);
    } finally {
      await fh.close();
    }
    data = parseUtf8Json(raw);
  } catch (e) {
    // an absent manifest is normal; a corrupt one is rebuilt and traced
    warnUnlessAbsent("office: reading a preview manifest", e);
    return null;
  }
  return estDict(data) && data["v"] === 1 ? parseManifest(data) : null;
}

/** `write_manifest`: writes aside then replaces (never a half-written manifest). */
export function writeManifest(d: string, manifest: Dict): void {
  const tmp = path.join(d, `.${MANIFEST}.${randomBytes(4).toString("hex")}`);
  writeFileSync(tmp, JSON.stringify(manifest), "utf8");
  renameSync(tmp, path.join(d, MANIFEST));
}

/** `_touch`: usage stamp of the manifest, at most once an hour. */
function touch(d: string): void {
  try {
    const p = path.join(d, MANIFEST);
    if (Date.now() / 1000 - statSync(p).mtimeMs / 1000 > 3600) {
      const t = Date.now() / 1000;
      utimesSync(p, t, t);
    }
  } catch (e) {
    warnUnlessAbsent("office: touching a preview manifest", e);
  }
}

/** The manifest as the front receives it for a view; the page count, kind, size, date and grid go out as the manifest holds them. */
export function payload(m: Manifest, view: string): Dict {
  const name = stem(m.rel) || "document";
  let pages: Dict | null = null;
  if (m.pages !== null) {
    const url = `/api/sandbox/office/pdf/${m.key}/${encodeURIComponent(name + ".pdf")}`;
    pages = {
      url: url + (m.pages.rev ? `?r=${m.pages.rev}` : ""),
      count: m.pages.raw["count"] ?? null,
      truncated: m.pages.truncated,
      partial: m.pages.partial,
    };
  }
  return {
    kind: m.raw["kind"],
    key: m.key,
    rel: m.rel,
    size: m.raw["size"],
    mtime: m.raw["mtime"],
    view: view,
    pages: view === "pages" ? pages : null,
    grid: view === "grid" ? (m.raw["grid"] ?? null) : null,
    has: { pages: m.pages !== null, grid: m.sheets !== null },
  };
}

/** `pdf_file`: cached PDF, `null` when it is gone. */
export async function pdfFile(userDir: string, key: string): Promise<string | null> {
  const d = keyDir(userDir, key);
  const m = await readManifest(d);
  if (!m || m.pages === null) return null;
  const p = path.join(d, PDF_NAME);
  return isRegularFile(p) ? p : null;
}

/** `sheet_chunk`: (chunk file, real size of the sheet). */
export async function sheetChunk(
  userDir: string,
  key: string,
  sheet: number,
  chunk: number,
): Promise<[string | null, { rows: number; cols: number; complete: boolean } | null]> {
  const p = await sheetChunkFile(userDir, key, sheet, chunk);
  let size = null;
  if (p !== null) {
    const sh = (await readManifest(keyDir(userDir, key)))?.sheets?.[sheet];
    if (sh) size = { rows: sh.rows, cols: sh.cols, complete: sh.complete };
  }
  return [p, size];
}

/** `sheet_chunk_file`: grid chunk, built on demand when missing (only the head for the top of a blank sheet). */
async function sheetChunkFile(
  userDir: string,
  key: string,
  sheet: number,
  chunk: number,
): Promise<string | null> {
  if (!(sheet >= 0 && sheet < GRID_MAX_SHEETS) || !(chunk >= 0 && chunk <= GRID_MAX_ROWS / CHUNK_ROWS))
    return null;
  const d = keyDir(userDir, key);
  const m = await readManifest(d);
  if (!m || m.sheets === null) return null;
  const p = path.join(d, "grid", `s${sheet}`, `c${chunk}.json`);
  if (isRegularFile(p)) {
    touch(d);
    return p;
  }
  if (sheetIsBuilt(m, sheet)) return null;
  const blank = m.sheets[sheet]?.chunks === 0;
  if (blank && chunk < XLSX_PREFETCH_CHUNKS) {
    if (
      (await ensureSheetBuilt(userDir, key, sheet, {
        expectedFile: p,
        maxRows: XLSX_PREFETCH_CHUNKS * CHUNK_ROWS,
      })) === null
    )
      return null;
    if (isRegularFile(p)) {
      touch(d);
      return p;
    }
  }
  if ((await ensureSheetBuilt(userDir, key, sheet, { expectedFile: p })) === null) return null;
  touch(d);
  return isRegularFile(p) ? p : null;
}

function normalizeView(kind: string, view: string | null): string {
  if (kind === "xlsx") return view === "pages" ? "pages" : "grid";
  return "pages";
}

/** The manifest holds the view asked for (`pages` or `grid`); a grid with a sheet or a source that cannot be read is not held, so the preview is rebuilt. */
function holdsView(m: Manifest, view: string): boolean {
  return view === "pages"
    ? m.pages !== null
    : m.sheets !== null && m.sheets.every((s) => s !== null) && m.sources.every((s) => s !== null);
}

/** `prepare`: manifest of the requested preview, converted if needed (one conversion per key at a time). */
export async function prepare(o: {
  uid: number;
  userDir: string;
  root: string;
  path: string;
  view: string | null;
  agent: AgentClient;
}): Promise<Dict> {
  const src = await openSource(o.agent, o.root, o.path);
  const version = src.kind === "pdf" ? "pdf" : loVersionToken(sofficeBin());
  const key = cacheKey(o.uid, src.rel, src.st, version);
  const v = normalizeView(src.kind, o.view);
  const d = path.join(userCacheDir(o.userDir), key);
  const cached = await readManifest(d);
  if (cached && holdsView(cached, v)) {
    touch(d);
    return payload(cached, v);
  }
  const waitS = intCfg("wait_s", 1, 120);
  const deadline = monotone() + waitS;
  let keyFd: number | null = null;
  try {
    [keyFd] = await acquireFirst([`key-${key}`], deadline + intCfg("timeout_s", 5, 600));
    const m = await readManifest(d);
    if (m && holdsView(m, v)) return payload(m, v);
    return await build(o.uid, o.userDir, src, key, v, d, m?.raw ?? null, monotone() + waitS);
  } finally {
    releaseLock(keyFd);
  }
}

function newJobDir(userDir: string, key: string): string {
  const job = path.join(userCacheDir(userDir), `.tmp-${key}-${randomBytes(4).toString("hex")}`);
  mkdirSync(job);
  mkdirSync(path.join(job, "out"), { mode: 0o700 });
  return job;
}

/** A manifest built here, read as a later request reads it. */
function readBack(raw: Dict): Manifest {
  const m = parseManifest(raw);
  if (m === null) throw new Error("preview manifest without its document");
  return m;
}

function baseManifest(src: Source, key: string, previous: Dict | null): Dict {
  if (previous) return { ...previous };
  return {
    v: 1,
    key: key,
    rel: src.rel,
    kind: src.kind,
    size: src.st.size,
    mtime: src.st.mtime,
    created: Date.now() / 1000,
  };
}

/** `_publish`: artifacts moved into the key folder, then the manifest (last step). */
function publish(job: string, d: string, manifest: Dict, artifacts: readonly string[]): void {
  createDir(d);
  for (const name of artifacts) {
    const dst = path.join(d, name);
    try {
      if (lstatSync(dst).isDirectory()) rmSync(dst, { recursive: true, force: true });
    } catch (e) {
      warnUnlessAbsent("office: replacing a preview artefact", e);
    }
    renameSync(path.join(job, name), dst);
  }
  writeManifest(d, manifest);
}

async function build(
  uid: number,
  userDir: string,
  src: Source,
  key: string,
  v: string,
  d: string,
  previous: Dict | null,
  deadline: number,
): Promise<Dict> {
  const job = newJobDir(userDir, key);
  try {
    const inName = `in${src.ext}`;
    const input = path.join(job, inName);
    await snapshotTo(src, input);
    const manifest = baseManifest(src, key, previous);
    if (src.kind === "pdf") {
      await checkPdf(input);
      renameSync(input, path.join(job, PDF_NAME));
      manifest["pages"] = { count: null, truncated: false };
      publish(job, d, manifest, [PDF_NAME]);
      return payload(readBack(manifest), v);
    }
    if (src.kind === "xlsx" && v === "grid") {
      await checkOoxml(input, src.kind);
      const [grid, sources] = await xlsxSkeleton(input);
      mkdirSync(path.join(job, "grid"));
      const view = grid.sheets.findIndex((s) => !s.hidden);
      const first = view < 0 ? 0 : view;
      const head = (sources[first] as SheetSource).no_dim ? null : XLSX_PREFETCH_CHUNKS * CHUNK_ROWS;
      const stats = await buildXlsxSheet(
        input,
        path.join(job, "grid"),
        sources[first] as SheetSource,
        first,
        {
          maxRows: head,
        },
      );
      const partial = head !== null && stats.rows >= head;
      const f = grid.sheets[first] as GridSheet;
      f.cols = Math.max(stats.cols, f.cols);
      f.chunks = stats.chunks;
      f.widths = stats.widths;
      f.complete = !partial && !stats.truncated;
      f.truncated = stats.truncated && !partial;
      if (!partial) f.rows = stats.rows;
      else if (stats.rows > f.rows) f.rows = stats.rows;
      manifest["grid"] = grid;
      manifest["grid_src"] = sources;
      renameSync(input, path.join(job, XLSX_SRC));
      publish(job, d, manifest, [XLSX_SRC, "grid"]);
      await maybePruneUser(userDir);
      if (!f.complete) scheduleSheetBuild(userDir, key, first);
      return payload(readBack(manifest), v);
    }
    const soffice = sofficeBin();
    if (!soffice) throw new ErreurOffice("soffice_missing", 503, "LibreOffice absent du serveur");
    const isolation = await isolationMode();
    await checkOoxml(input, src.kind);
    const settings = officePreview();
    const pageCap = src.kind === "xlsx" ? settings.xlsx_max_pages : settings.max_pages;
    const head = Math.max(1, Math.min(pageCap, settings.first_pages));
    const requested = src.kind === "docx" || src.kind === "pptx" ? head : pageCap;
    const outPdf = await convertToPdf({
      uid,
      job,
      kind: src.kind,
      inName,
      isolation,
      soffice,
      pages: requested,
      deadline,
      timeoutS: intCfg("timeout_s", 5, 600),
      label: v,
    });
    await checkPdf(outPdf);
    const cap = intCfg("max_pdf_mb", 1, 4096) * 1024 * 1024;
    if (statSync(outPdf).size > cap) throw new ErreurOffice("too_large", 413, "Aperçu trop lourd");
    const count = await countPdfPages(outPdf);
    renameSync(outPdf, path.join(job, PDF_NAME));
    const partial = requested < pageCap && count >= requested;
    manifest["pages"] = { count: count, truncated: count >= pageCap, partial: partial, rev: 0 };
    const artifacts = [PDF_NAME];
    if (partial) {
      renameSync(input, path.join(job, `src${src.ext}`));
      artifacts.push(`src${src.ext}`);
    }
    publish(job, d, manifest, artifacts);
    await maybePruneUser(userDir);
    if (partial) scheduleFullPdf(uid, userDir, key, src.kind, src.ext);
    return payload(readBack(manifest), v);
  } finally {
    rmSync(job, { recursive: true, force: true });
  }
}

/** `_convert_to_pdf`: LibreOffice on `job/inName` under the account then global slots; returns the produced PDF. */
async function convertToPdf(o: {
  uid: number;
  job: string;
  kind: string;
  inName: string;
  isolation: string;
  soffice: string;
  pages: number;
  deadline: number;
  timeoutS: number;
  label: string;
}): Promise<string> {
  const slots = intCfg("slots", 1, 16);
  const perAccount = intCfg("slots_per_user", 1, 16);
  let userFd: number | null = null;
  let slotFd: number | null = null;
  try {
    [userFd] = await acquireFirst(
      Array.from({ length: perAccount }, (_, j) => `user-u${Math.trunc(o.uid)}-${j}`),
      o.deadline,
    );
    let slotName: string;
    [slotFd, slotName] = await acquireFirst(
      Array.from({ length: slots }, (_, i) => `slot-${i}`),
      o.deadline,
    );
    const profile = path.join(cacheRoot(), "profiles", slotName);
    ensureProfile(profile);
    const opts = {
      PageRange: { type: "string", value: `1-${Math.max(1, o.pages)}` },
      ReduceImageResolution: { type: "boolean", value: "true" },
      MaxImageResolution: { type: "long", value: "150" },
    };
    const convertTo = `pdf:${PDF_EXPORT_FILTERS[o.kind] ?? ""}:${JSON.stringify(opts)}`;
    const argv = buildArgv({
      isolation: o.isolation,
      soffice: o.soffice,
      profil: profile,
      job: o.job,
      kind: o.kind,
      inName: o.inName,
      convertTo,
      timeoutS: o.timeoutS,
    });
    const env = childEnv(o.isolation, profile, o.job);
    const t0 = monotone();
    const rc = await runSoffice(argv, env, {
      cwd: o.job,
      logPath: path.join(o.job, "lo.log"),
      timeoutS: o.timeoutS,
      signal: shutdown.signal,
    });
    log.info(
      `[office] ${o.kind} → ${o.label} (1-${o.pages}) en ${(monotone() - t0).toFixed(2)} s (rc=${rc}, ${o.isolation})`,
    );
  } finally {
    releaseLock(slotFd);
    releaseLock(userFd);
  }
  const outPdf = path.join(o.job, "out", "in.pdf");
  if (!isRegularFile(outPdf)) throw conversionFailed(o.job);
  return outPdf;
}

function conversionFailed(job: string): ErreurOffice {
  const tail = readLogTail(path.join(job, "lo.log"));
  if (tail) log.warn(`[office] conversion échouée : ${tail}`);
  return new ErreurOffice("failed", 500, "Conversion échouée");
}

const CONVERSION_NAME = /^[A-Za-z0-9_-]{1,40}\.[a-z0-9]{2,5}$/u;

/** `convert_bytes`: bytes to bytes conversion for the Office tools (PDF export, chart PNG), same jail, slots, profiles and checks as the preview; `{input name: bytes}`, an unconverted file is absent, no output at all: "failed". */
export async function convertBytes(o: {
  uid: number;
  kind: string;
  files: Readonly<Record<string, Uint8Array>>;
  convertTo: string;
  outExt: string;
  timeoutS?: number;
  signal?: AbortSignal;
}): Promise<Record<string, Buffer>> {
  const soffice = sofficeBin();
  if (!soffice) throw new ErreurOffice("unavailable", 503, "LibreOffice n'est pas installé sur le serveur");
  const entries = Object.entries(o.files);
  if (entries.length === 0) return {};
  const isolation = await isolationMode();
  const timeoutS = o.timeoutS || intCfg("timeout_s", 5, 600);
  const deadline = monotone() + intCfg("wait_s", 1, 300);
  const jobs = path.join(cacheRoot(), "jobs");
  mkdirSync(jobs, { recursive: true, mode: 0o700 });
  const job = mkdtempSync(path.join(jobs, "tool-"));
  try {
    const names: string[] = [];
    for (const [name, data] of entries) {
      if (!CONVERSION_NAME.test(name))
        throw new ErreurOffice("failed", 400, "Nom de fichier de conversion invalide");
      writeFileSync(path.join(job, name), data);
      if (MAIN_TYPES[o.kind] !== undefined) await checkOoxml(path.join(job, name), o.kind);
      names.push(name);
    }
    mkdirSync(path.join(job, "out"), { mode: 0o700 });
    const slots = intCfg("slots", 1, 16);
    const perAccount = intCfg("slots_per_user", 1, 16);
    let userFd: number | null = null;
    let slotFd: number | null = null;
    try {
      [userFd] = await acquireFirst(
        Array.from({ length: perAccount }, (_, j) => `user-u${Math.trunc(o.uid)}-${j}`),
        deadline,
      );
      let slotName: string;
      [slotFd, slotName] = await acquireFirst(
        Array.from({ length: slots }, (_, i) => `slot-${i}`),
        deadline,
      );
      const profile = path.join(cacheRoot(), "profiles", slotName);
      ensureProfile(profile);
      const argv = buildArgv({
        isolation,
        soffice,
        profil: profile,
        job,
        kind: o.kind,
        inName: names[0] as string,
        convertTo: o.convertTo,
        timeoutS,
        autres: names.slice(1),
      });
      const env = childEnv(isolation, profile, job);
      const t0 = monotone();
      const rc = await runSoffice(argv, env, {
        cwd: job,
        logPath: path.join(job, "lo.log"),
        timeoutS,
        signal: o.signal ? AbortSignal.any([o.signal, shutdown.signal]) : shutdown.signal,
      });
      log.info(
        `[office] outils : ${names.length} ${o.kind} → ${o.outExt} en ${(monotone() - t0).toFixed(2)} s (rc=${rc}, ${isolation})`,
      );
    } finally {
      releaseLock(slotFd);
      releaseLock(userFd);
    }
    const outputs: Record<string, Buffer> = {};
    const pageCap = intCfg("max_pdf_mb", 1, 4096) * 1024 * 1024;
    for (const name of names) {
      const p = path.join(job, "out", name.slice(0, name.lastIndexOf(".")) + o.outExt);
      if (!isRegularFile(p)) continue;
      if (o.outExt === ".pdf") {
        await checkPdf(p);
        if (statSync(p).size > pageCap) throw new ErreurOffice("too_large", 413, "PDF trop volumineux");
      }
      outputs[name] = readFileSync(p);
    }
    if (Object.keys(outputs).length === 0) throw conversionFailed(job);
    return outputs;
  } finally {
    rmSync(job, { recursive: true, force: true });
  }
}

/** `_schedule_full_pdf`: the whole document converted in the background after the head preview (one pass per document). */
function scheduleFullPdf(uid: number, userDir: string, key: string, kind: string, ext: string): void {
  spawnOnce(`${key}|-1`, async () => {
    try {
      await buildFullPdf(uid, userDir, key, kind, ext);
    } catch (e) {
      if (e instanceof ErreurOffice)
        log.info(`[office] passe complète abandonnée (${e.code}) clé=${key.slice(0, 8)}`);
      else log.warn(`[office] passe complète échouée clé=${key.slice(0, 8)} : ${(e as Error).message}`);
    }
  });
}

async function buildFullPdf(
  uid: number,
  userDir: string,
  key: string,
  kind: string,
  ext: string,
): Promise<void> {
  const d = keyDir(userDir, key);
  let m = await readManifest(d);
  if (!m?.pages?.partial) return;
  const source = path.join(d, `src${ext}`);
  if (!isRegularFile(source)) return;
  const soffice = sofficeBin();
  if (!soffice) return;
  const fd = await tryLock(`full-${key}`);
  if (fd === null) return;
  let job: string | null = null;
  try {
    job = newJobDir(userDir, key);
    const isolation = await isolationMode();
    const inName = `in${ext}`;
    await copyFile(source, path.join(job, inName));
    const settings = officePreview();
    const pageCap = kind === "xlsx" ? settings.xlsx_max_pages : settings.max_pages;
    const timeoutS = settings.full_timeout_s;
    const outPdf = await convertToPdf({
      uid,
      job,
      kind,
      inName,
      isolation,
      soffice,
      pages: pageCap,
      deadline: monotone() + timeoutS,
      timeoutS,
      label: "pages (complet)",
    });
    await checkPdf(outPdf);
    const cap = intCfg("max_pdf_mb", 1, 4096) * 1024 * 1024;
    if (statSync(outPdf).size > cap) {
      log.info("[office] passe complète : PDF trop lourd, on garde la tête");
      return;
    }
    const count = await countPdfPages(outPdf);
    renameSync(outPdf, path.join(job, PDF_NAME));
    m = (await readManifest(d)) ?? m;
    const rev = (m.pages?.rev ?? 0) + 1;
    m.raw["pages"] = { count: count, truncated: count >= pageCap, partial: false, rev };
    publish(job, d, m.raw, [PDF_NAME]);
    await unlink(source).catch((e: unknown) => warnUnlessAbsent("office: removing the converted source", e));
    await maybePruneUser(userDir);
  } finally {
    if (job !== null) rmSync(job, { recursive: true, force: true });
    releaseLock(fd);
  }
}

const lastPrune = new Map<string, number>();
const PRUNE_INTERVAL_S = 300;

/** `_maybe_prune_user`: prunes the account cache, at most every 5 minutes (under the lock of the published key). */
async function maybePruneUser(userDir: string): Promise<void> {
  const t = monotone();
  if (t - (lastPrune.get(userDir) ?? -Infinity) < PRUNE_INTERVAL_S) return;
  lastPrune.set(userDir, t);
  try {
    await pruneUser(
      userCacheDir(userDir),
      officePreview().cache_user_mb * 1024 * 1024,
      officePreview().cache_ttl_days * 86400,
    );
  } catch (e) {
    log.debug(`[office] élagage utilisateur échoué : ${(e as Error).message}`);
  }
}

/** Tests: the per-account prune can run again at once. */
export function resetPruneTimes(): void {
  lastPrune.clear();
}

function dirSize(d: string): number {
  let total = 0;
  let entries;
  try {
    entries = readdirSync(d, { withFileTypes: true });
  } catch (e) {
    warnUnlessAbsent("office: measuring a preview folder", e);
    return 0;
  }
  for (const e of entries) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) total += dirSize(p);
    else
      try {
        total += lstatSync(p).size;
      } catch (e) {
        warnUnlessAbsent("office: measuring a preview file", e);
      }
  }
  return total;
}

function children(d: string): string[] {
  try {
    return readdirSync(d);
  } catch (e) {
    warnUnlessAbsent("office: listing a preview folder", e);
    return [];
  }
}

/** `prune_user`: temporary folders older than an hour, then expired or over-cap key folders (never a key being converted). */
async function pruneUser(
  dir: string,
  capBytes: number,
  ttlS: number,
  now = Date.now() / 1000,
): Promise<number> {
  let removed = 0;
  for (const name of children(dir)) {
    if (!name.startsWith(".tmp-")) continue;
    try {
      if (now - statSync(path.join(dir, name)).mtimeMs / 1000 > 3600) {
        rmSync(path.join(dir, name), { recursive: true, force: true });
        removed++;
      }
    } catch (e) {
      warnUnlessAbsent("office: removing a temporary preview folder", e);
    }
  }
  const entries: [number, number, string, string][] = [];
  for (const name of children(dir)) {
    if (!KEY_RE.test(name)) continue;
    const p = path.join(dir, name);
    let usedAt: number;
    try {
      usedAt = statSync(path.join(p, MANIFEST)).mtimeMs / 1000;
    } catch (e) {
      warnUnlessAbsent("office: reading a preview manifest date", e);
      try {
        usedAt = statSync(p).mtimeMs / 1000;
      } catch (e2) {
        warnUnlessAbsent("office: reading a preview folder date", e2);
        continue;
      }
    }
    entries.push([usedAt, dirSize(p), p, name]);
  }
  entries.sort((a, b) => a[0] - b[0] || a[1] - b[1] || (a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : 0));
  let total = entries.reduce((n, e) => n + e[1], 0);
  for (const [usedAt, size, p, key] of entries) {
    if (now - usedAt > ttlS || total > capBytes) {
      const fd = await tryLock(`key-${key}`);
      if (fd === null) continue;
      try {
        rmSync(p, { recursive: true, force: true });
      } finally {
        releaseLock(fd);
      }
      total -= size;
      removed++;
    }
  }
  return removed;
}
