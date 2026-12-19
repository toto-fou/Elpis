// SPDX-License-Identifier: MIT
/** apps/core/src/images/magasin.ts — the account's image store: files per account and `generated_images` rows (originals, saved versions, pending AI variants), retention by original, gallery, versions, deletions, maintenance. */
import { randomUUID } from "node:crypto";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

import { bestEffort, isErrno, realpathLenient, safeSlice, fixedText } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { config } from "@elpis/config";
import type { ImageSource, ImageVersionsResponse, StoredImage as ImageItem } from "@elpis/contracts";
import type { Base, Executeur } from "@elpis/db";
import { vignette } from "@elpis/images";

import { journal } from "../journal";
import { rmtree } from "../skills/chemins";
import { ImageError } from "./base";
import type { ImageResult } from "./base";
import { getImageConfig } from "./config";
import {
  accountsOverCap,
  expiredPending,
  orphanVersions,
  overCap,
  retentionRows,
  STALE_COLUMNS,
  withVersions,
} from "./retention";
import {
  readCount,
  readCursor,
  readGalleryRows,
  readIdRows,
  readImageRows,
  readKnownPaths,
  readParams,
  readStaleRows,
  readTimingRows,
} from "./rows-schema";
import type { StaleRow, StoredImage } from "./rows-schema";

export { THUMB_SIDE } from "@elpis/images";

const log = journal("image");

const EXTENSIONS: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "video/webm": "webm",
};
const ID_RE = /^[0-9a-f]{32}$/;
/** Image of a conversation unknown to the database: collected after this delay (the question of a new chat may follow the image). */
export const ORPHAN_GRACE_S = 2 * 3600.0;
const MISSING_GRACE_S = 24 * 3600.0;
const MODEL_MAX = 191;
const DELETE_CHUNK = 500;
const FILE_GRACE_S = 3600.0;
const COLUMNS =
  "id, user_id, chat_id, prompt, params_json, model, mime, width, height, " +
  "bytes, rel_path, thumb_rel_path, steps, megapixels, duration_s, created_at, parent_id, source, pending";
/** `COLUMNS` of the row `g` of a query that joins or counts other rows. */
const ROW_COLUMNS = COLUMNS.split(", ")
  .map((c) => `g.${c}`)
  .join(", ");

/** Reference carried by a message: never an arbitrary URL. */
export type RefImage = {
  id: string;
  url: string;
  thumb_url: string;
  width: number;
  height: number;
  mime: string;
  seed?: number;
};

/** A row of `generated_images` with the absolute `path` and `thumb_path` of `getImage`, and the seed its `params_json` holds. */
export type FoundImage = StoredImage & { path: string; thumb_path: string | null; seed: number | null };

export function validId(imageId: unknown): imageId is string {
  return typeof imageId === "string" && ID_RE.test(imageId);
}

/** Extension of a stored or downloaded file. */
export function extensionOf(mime: string): string {
  return EXTENSIONS[mime] ?? "png";
}

/** A video is stored among the images; the browser shows its first image itself, so it has no thumbnail. */
export function isVideo(mime: string): boolean {
  return mime.startsWith("video/");
}

export function urlFor(imageId: string, options: { thumb?: boolean } = {}): string {
  return `/api/images/${imageId}` + (options.thumb ? "?thumb=1" : "");
}

/** `<folder of the base>/generated_images`, read at each call; a `..` of DB_PATH is kept, as the restore and older versions write there. */
export function root(): string {
  const folder = path.posix.dirname(config.DB_PATH);
  return folder === "." ? "generated_images" : `${folder}/generated_images`;
}

/** Physical path of a stored path while it stays under the store; the stored path is read as written (an absolute one stands alone, a `..` applies after the links before it). */
export function storedFile(rel: string): string | null {
  if (!rel) return null;
  const storeRoot = realpathLenient(root());
  const stored = rel.startsWith("/") ? rel : `${storeRoot}/${rel}`;
  const file = bestEffort("[images] path resolution", () => realpathLenient(stored), isMissing);
  if (file === undefined) return null;
  const prefix = storeRoot.endsWith("/") ? storeRoot : `${storeRoot}/`;
  return file === storeRoot || file.startsWith(prefix) ? file : null;
}

/** Outside the store or impossible: logged; a file already missing does not count. */
function erase(rels: Iterable<string>): void {
  for (const rel of rels) {
    if (!rel) continue;
    const file = storedFile(rel);
    if (file === null) {
      log.warn(`path outside the store ignored: ${rel}`);
      continue;
    }
    try {
      unlinkSync(file);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT")
        log.warn(`${file} not deleted: ${(e as Error).message}`);
    }
  }
}

function writeWhole(file: string, data: Uint8Array): void {
  const tmp = file + ".tmp";
  writeFileSync(tmp, data);
  renameSync(tmp, file);
}

/** The reference a message carries for a stored image: never an arbitrary URL. */
export function refFor(row: Pick<StoredImage, "id" | "width" | "height" | "mime" | "params_json">): RefImage {
  const ref: RefImage = {
    id: row.id,
    url: urlFor(row.id),
    thumb_url: urlFor(row.id, { thumb: true }),
    width: Math.trunc(row.width),
    height: Math.trunc(row.height),
    mime: row.mime,
  };
  const { seed } = readParams(row.params_json);
  if (seed !== null) ref.seed = seed;
  return ref;
}

/** The rows without duplicates, in a stable lock order, one `DELETE … IN` per slice; returns them for `eraseFiles` once the transaction is over. */
export async function deleteRows(tx: Executeur, rows: readonly StaleRow[]): Promise<StaleRow[]> {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const ids = [...byId.keys()].sort();
  for (let k = 0; k < ids.length; k += DELETE_CHUNK) {
    const slice = ids.slice(k, k + DELETE_CHUNK);
    await tx.run(`DELETE FROM generated_images WHERE id IN (${slice.map(() => "?").join(",")})`, slice);
  }
  return [...byId.values()];
}

const eraseFiles = (rows: readonly StaleRow[]): void =>
  erase(rows.flatMap((r) => [r.rel_path, r.thumb_rel_path]));

/** Where a batch belongs: the original it is a version of (`null`: the batch holds originals), its origin, and whether it waits to be kept. */
export type ImageLineage = { parentId: string | null; source: ImageSource; pending: boolean };

const GENERATED: ImageLineage = { parentId: null, source: "generated", pending: false };

type ImageBatch = {
  model: string;
  params: Dict;
  results: readonly ImageResult[];
  keep: number;
  steps?: number;
  durationS?: number | null;
  lineage?: ImageLineage;
};

/** Writes and records a batch, then the account's retention, which never removes the batch nor its original; returns the message references. */
export async function saveImages(
  base: Base,
  userId: number,
  chatId: string | null,
  prompt: string,
  batch: ImageBatch,
): Promise<RefImage[]> {
  const uid = Math.trunc(userId);
  const storeRoot = realpathLenient(root());
  mkdirSync(path.posix.join(storeRoot, String(uid)), { recursive: true });
  const now = Date.now() / 1000;
  const batchMp = Number(
    fixedText(batch.results.reduce((s, r) => s + Math.trunc(r.width) * Math.trunc(r.height), 0) / 1e6, 4),
  );
  const lineage = batch.lineage ?? GENERATED;
  const rows: (string | number | null)[][] = [];
  const refs: RefImage[] = [];
  const written: string[] = [];
  let stale: StaleRow[];
  try {
    for (const [i, res] of batch.results.entries()) {
      const imageId = randomUUID().replaceAll("-", "");
      const rel = `${uid}/${imageId}.${extensionOf(res.mime)}`;
      writeWhole(path.posix.join(storeRoot, rel), res.data);
      written.push(rel);
      let thumbRel = "";
      const v = isVideo(res.mime) ? null : await vignette(res.data);
      if (v) {
        thumbRel = `${uid}/${imageId}.thumb.webp`;
        writeWhole(path.posix.join(storeRoot, thumbRel), v);
        written.push(thumbRel);
      }
      const p: Dict = { ...batch.params, ...res.extra };
      if (res.seed !== null) p["seed"] = res.seed;
      if (res.revisedPrompt) p["revised_prompt"] = res.revisedPrompt;
      const paramsJson = JSON.stringify(p);
      refs.push(
        refFor({
          id: imageId,
          width: res.width,
          height: res.height,
          mime: res.mime,
          params_json: paramsJson,
        }),
      );
      rows.push([
        imageId,
        uid,
        chatId,
        prompt || "",
        paramsJson,
        safeSlice(batch.model || "", 0, MODEL_MAX),
        res.mime,
        Math.trunc(res.width),
        Math.trunc(res.height),
        res.data.length,
        rel,
        thumbRel,
        Math.trunc(batch.steps || 0),
        batchMp,
        i === 0 ? (batch.durationS ?? null) : null,
        now + i * 1e-6,
        lineage.parentId,
        lineage.source,
        lineage.pending ? 1 : 0,
      ]);
    }
    stale = await base.transaction(async (tx) => {
      if (lineage.parentId !== null && (await rowOf(tx, uid, lineage.parentId)) === null)
        throw new ImageError("The original image no longer exists.", { code: "gone", status: 404 });
      for (const row of rows)
        await tx.run(
          `INSERT INTO generated_images (${COLUMNS}) VALUES (${row.map(() => "?").join(",")})`,
          row,
        );
      const added = new Set(refs.map((r) => r.id));
      const groups = new Set(lineage.parentId === null ? added : [lineage.parentId]);
      const old = await retentionRows(tx, uid, Math.trunc(batch.keep), groups, now);
      const orphans = (
        await withVersions(
          tx,
          readStaleRows(
            await tx.all(
              `SELECT ${STALE_COLUMNS} FROM generated_images g ` +
                "WHERE user_id=? AND chat_id IS NOT NULL AND created_at < ? AND NOT EXISTS " +
                "(SELECT 1 FROM chats c WHERE c.id=g.chat_id AND c.user_id=g.user_id)",
              [uid, now - ORPHAN_GRACE_S],
            ),
          ),
        )
      ).filter((r) => !groups.has(r.id) && !groups.has(r.parent_id ?? ""));
      return deleteRows(
        tx,
        [...old, ...orphans].filter((r) => !added.has(r.id)),
      );
    });
  } catch (e) {
    erase(written);
    throw e;
  }
  eraseFiles(stale);
  return refs;
}

async function rowOf(base: Executeur, userId: number, imageId: unknown): Promise<StoredImage | null> {
  if (!validId(imageId)) return null;
  const row = await base.get(`SELECT ${COLUMNS} FROM generated_images WHERE id=? AND user_id=?`, [
    imageId,
    Math.trunc(userId),
  ]);
  return row === undefined ? null : (readImageRows([row])[0] ?? null);
}

function isMissing(e: unknown): boolean {
  return isErrno(e, "ENOENT") || isErrno(e, "ENOTDIR");
}

function isFile(file: string): boolean {
  return bestEffort("[images] stat", () => statSync(file), isMissing)?.isFile() ?? false;
}

function isFolder(file: string): boolean {
  return bestEffort("[images] stat", () => statSync(file), isMissing)?.isDirectory() ?? false;
}

/** The row if it belongs to the account AND its file exists, with absolute `path` and `thumb_path` (`null` without a thumbnail). */
export async function getImage(
  base: Executeur,
  userId: number,
  imageId: unknown,
): Promise<FoundImage | null> {
  const row = await rowOf(base, userId, imageId);
  if (!row) return null;
  const p = storedFile(row.rel_path);
  if (p === null || !isFile(p)) return null;
  const t = storedFile(row.thumb_rel_path);
  return {
    ...row,
    path: p,
    thumb_path: t !== null && isFile(t) ? t : null,
    seed: readParams(row.params_json).seed,
  };
}

/** Id of the latest image of a conversation made from `since` on, saved versions included; `null` without one (a video is not one). */
export async function lastImageId(
  base: Executeur,
  userId: number,
  chatId: string | null,
  since: number,
): Promise<string | null> {
  const row = await base.get(
    `SELECT ${COLUMNS} FROM generated_images WHERE user_id=? AND chat_id=? AND pending=0 ` +
      "AND mime LIKE 'image/%' AND created_at>=? ORDER BY created_at DESC LIMIT 1",
    [Math.trunc(userId), chatId, since],
  );
  return row === undefined ? null : (readImageRows([row])[0]?.id ?? null);
}

/** What an image without a request of its own is called in front of the main model. */
const UNDESCRIBED = "An image provided by the user, not described.";
const REQUESTS_MAX = 6;
const REQUEST_CHARS = 1500;

/** What an image was asked to be, oldest request first. */
export function requestsOf(row: Pick<StoredImage, "prompt" | "params_json">): string[] {
  const { requests, revisedPrompt } = readParams(row.params_json);
  return requests.length ? requests : [revisedPrompt || row.prompt || UNDESCRIBED];
}

/** The requests of an image edited from another: the first one always kept, then the latest. */
export function requestsAfter(earlier: readonly string[], request: string): string[] {
  const all = [...earlier, request].map((r) => safeSlice(r, 0, REQUEST_CHARS));
  return all.length <= REQUESTS_MAX ? all : [...all.slice(0, 1), ...all.slice(1 - REQUESTS_MAX)];
}

/** An image of the account to edit: its bytes and size, and what it was asked to be so far. */
export async function readSource(
  base: Executeur,
  userId: number,
  imageId: unknown,
): Promise<{ bytes: Buffer; width: number; height: number; requests: string[] } | null> {
  const row = await getImage(base, userId, imageId);
  if (row === null) return null;
  return {
    bytes: readFileSync(row.path),
    width: row.width,
    height: row.height,
    requests: requestsOf(row),
  };
}

/** Deletes an image of the account; an original goes with its versions and pending variants, files and thumbnails included. */
export async function deleteImage(base: Base, userId: number, imageId: unknown): Promise<boolean> {
  const row = await rowOf(base, userId, imageId);
  if (!row) return false;
  eraseFiles(await base.transaction(async (tx) => deleteRows(tx, await withVersions(tx, [row]))));
  return true;
}

/** Rows and files (thumbnails included) of deleted conversations, with the versions of their originals; returns the number of rows removed. */
export async function deleteForChats(base: Base, uid: number, chatIds: Iterable<string>): Promise<number> {
  const ids = [...chatIds].filter((c) => c !== "");
  if (ids.length === 0) return 0;
  const rows = await base.transaction(async (tx) => {
    const found: StaleRow[] = [];
    for (let i = 0; i < ids.length; i += DELETE_CHUNK) {
      const slice = ids.slice(i, i + DELETE_CHUNK);
      found.push(
        ...readStaleRows(
          await tx.all(
            `SELECT ${STALE_COLUMNS} FROM generated_images WHERE user_id=? AND chat_id IN (${slice.map(() => "?").join(",")})`,
            [uid, ...slice],
          ),
        ),
      );
    }
    return deleteRows(tx, await withVersions(tx, found));
  });
  eraseFiles(rows);
  return rows.length;
}

/** Folder of a deleted account (the rows go with the account). */
export async function deleteUserDir(userId: number): Promise<void> {
  const p = storedFile(String(Math.trunc(userId)));
  if (p !== null && isFolder(p)) await rmtree(p, true);
}

/** A row as the REST contract gives it: the message reference, its conversation, prompt, model, date, revised prompt, origin and saved versions. */
function toItem(row: StoredImage, versions: number): ImageItem {
  const { revisedPrompt, seconds, startImage } = readParams(row.params_json);
  return {
    ...refFor(row),
    ...(seconds === null ? {} : { seconds }),
    ...(startImage === null ? {} : { start_image: startImage }),
    chat_id: row.chat_id,
    prompt: row.prompt,
    model: row.model,
    created_at: row.created_at,
    ...(revisedPrompt === "" ? {} : { revised_prompt: revisedPrompt }),
    source: row.source,
    parent_id: row.parent_id,
    versions,
  };
}

/** Saved versions of an original, counted in the query of row `g`. */
const VERSIONS_COUNT =
  "(SELECT COUNT(*) FROM generated_images v WHERE v.user_id=g.user_id AND v.parent_id=g.id AND v.pending=0) AS versions";

type GalleryOptions = { before?: number | null; limit?: number; chatId?: string | null };
export type GalleryPage = [items: ImageItem[], next: number | null, total: number];

/** Gallery: the account's originals (newest first) with their saved versions, the next cursor (`created_at` of the last one returned) and the count of saved images, versions included. */
export async function listImages(
  base: Executeur,
  userId: number,
  o: GalleryOptions = {},
): Promise<GalleryPage> {
  const limit = Math.max(1, Math.min(Math.trunc(o.limit ?? 50), 100));
  const where = ["g.user_id=?", "g.parent_id IS NULL", "g.pending=0"];
  const params: (string | number)[] = [Math.trunc(userId)];
  if (o.chatId) {
    where.push("g.chat_id=?");
    params.push(o.chatId);
  }
  if (o.before !== undefined && o.before !== null) {
    where.push("g.created_at < ?");
    params.push(o.before);
  }
  const fetched = await base.all(
    `SELECT ${ROW_COLUMNS}, ${VERSIONS_COUNT} FROM generated_images g WHERE ${where.join(" AND ")} ` +
      "ORDER BY g.created_at DESC LIMIT ?",
    [...params, limit + 1],
  );
  const total = await countForUser(base, userId);
  const more = fetched.length > limit;
  const page = fetched.slice(0, limit);
  const items = readGalleryRows(page).map((r) => toItem(r, r.versions));
  const last = page[page.length - 1];
  const cursor = more && last !== undefined ? readCursor(last) : null;
  return [items, cursor, total];
}

/** Saved images of the account, versions included; pending variants do not count. */
export async function countForUser(base: Executeur, userId: number): Promise<number> {
  return readCount(
    await base.get("SELECT COUNT(*) AS n FROM generated_images WHERE user_id=? AND pending=0", [
      Math.trunc(userId),
    ]),
  );
}

/** The original of a row of the account: itself, or the row it is a version of; `null` when that one is gone. */
export async function originalOf(
  base: Executeur,
  userId: number,
  row: StoredImage,
): Promise<StoredImage | null> {
  return row.parent_id === null ? row : rowOf(base, userId, row.parent_id);
}

/** The original of an image of the account (resolved from a version or a variant) and its saved versions, oldest first; `null` when the account has no such image. */
export async function listVersions(
  base: Executeur,
  userId: number,
  imageId: unknown,
): Promise<ImageVersionsResponse | null> {
  const row = await rowOf(base, userId, imageId);
  const original = row === null ? null : await originalOf(base, userId, row);
  if (original === null) return null;
  const versions = readImageRows(
    await base.all(
      `SELECT ${COLUMNS} FROM generated_images WHERE user_id=? AND parent_id=? AND pending=0 ORDER BY created_at ASC`,
      [Math.trunc(userId), original.id],
    ),
  );
  return { original: toItem(original, versions.length), versions: versions.map((v) => toItem(v, 0)) };
}

/** The account's images with these ids, as the REST contract gives them, in the order of `ids`. */
export async function itemsByIds(
  base: Executeur,
  userId: number,
  ids: readonly string[],
): Promise<ImageItem[]> {
  if (ids.length === 0) return [];
  const rows = await base.all(
    `SELECT ${ROW_COLUMNS}, ${VERSIONS_COUNT} FROM generated_images g ` +
      `WHERE g.user_id=? AND g.id IN (${ids.map(() => "?").join(",")})`,
    [Math.trunc(userId), ...ids],
  );
  const byId = new Map(readGalleryRows(rows).map((r) => [r.id, toItem(r, r.versions)]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

/** A pending AI variant of the account becomes a saved version dated now, then the account's retention; a saved version is returned as it is; `null` for anything else, a variant whose original is gone included. */
export async function keepVariant(
  base: Base,
  userId: number,
  imageId: unknown,
  keep: number,
): Promise<ImageItem | null> {
  const uid = Math.trunc(userId);
  const row = await rowOf(base, uid, imageId);
  const parent = row?.parent_id ?? null;
  if (row === null || parent === null) return null;
  if (!row.pending) return toItem(row, 0);
  const now = Date.now() / 1000;
  const stale = await base.transaction(async (tx) => {
    const { changes } = await tx.run(
      "UPDATE generated_images SET pending=0, created_at=? WHERE id=? AND user_id=? " +
        "AND EXISTS (SELECT 1 FROM generated_images g WHERE g.id=? AND g.user_id=?)",
      [now, row.id, uid, parent, uid],
    );
    return changes === 0 ? null : deleteRows(tx, await retentionRows(tx, uid, keep, new Set([parent]), now));
  });
  if (stale === null) return null;
  eraseFiles(stale);
  return toItem({ ...row, pending: false, created_at: now }, 0);
}

/** Pending variants of the account older than their hour: rows and files removed; returns how many. */
export async function purgePending(base: Base, userId: number): Promise<number> {
  const stale = await base.transaction(async (tx) =>
    deleteRows(tx, await expiredPending(tx, Math.trunc(userId), Date.now() / 1000)),
  );
  eraseFiles(stale);
  return stale.length;
}

/** `[(seconds of computation, megapixels of the batch)]` of the last batches of the same model at this number of steps, all accounts together. */
export async function recentTimings(
  base: Executeur,
  model: string,
  steps: number,
  limit = 20,
): Promise<[number, number][]> {
  const rows = await base.all(
    "SELECT duration_s, megapixels FROM generated_images " +
      "WHERE model=? AND steps=? AND duration_s IS NOT NULL AND megapixels > 0 " +
      "ORDER BY created_at DESC LIMIT ?",
    [model || "", Math.trunc(steps || 0), Math.trunc(limit)],
  );
  return readTimingRows(rows)
    .filter((r) => r.duration_s > 0)
    .map((r) => [r.duration_s, r.megapixels]);
}

/** Maintenance: vanished conversations, rows without a file, pending variants after their hour, versions without an original, each account's retention (an original always with its versions), files without a row, folders of deleted accounts; returns the number of items removed. */
export async function sweepOrphans(
  base: Base,
  options: { now?: number | null; keep?: number | null } = {},
): Promise<number> {
  const now = options.now ?? Date.now() / 1000;
  const keep = options.keep ?? getImageConfig().keep_per_user;
  const [stale, known, users] = await base.transaction(async (tx) => {
    const found = readStaleRows(
      await tx.all(
        `SELECT ${STALE_COLUMNS} FROM generated_images g ` +
          "WHERE chat_id IS NOT NULL AND created_at < ? AND NOT EXISTS " +
          "(SELECT 1 FROM chats c WHERE c.id=g.chat_id AND c.user_id=g.user_id)",
        [now - ORPHAN_GRACE_S],
      ),
    );
    for (const r of readStaleRows(
      await tx.all(`SELECT ${STALE_COLUMNS} FROM generated_images WHERE created_at < ?`, [
        now - MISSING_GRACE_S,
      ]),
    )) {
      const p = storedFile(r.rel_path);
      if (!(p !== null && isFile(p))) found.push(r);
    }
    found.push(...(await expiredPending(tx, null, now)), ...(await orphanVersions(tx)));
    const old = await withVersions(tx, found);
    const cap = Math.max(1, Math.trunc(keep));
    for (const uid of await accountsOverCap(tx, cap)) old.push(...(await overCap(tx, uid, cap, new Set())));
    const deleted = await deleteRows(tx, old);
    const known = new Set(
      readKnownPaths(await tx.all("SELECT rel_path, thumb_rel_path FROM generated_images")),
    );
    const users = new Set(readIdRows(await tx.all("SELECT id FROM users")));
    return [deleted, known, users] as const;
  });
  eraseFiles(stale);
  let n = stale.length;
  const storeRoot = realpathLenient(root());
  if (!isFolder(storeRoot)) return n;
  for (const name of readdirSync(storeRoot)) {
    const d = path.posix.join(storeRoot, name);
    if (!isFolder(d) || !/^[0-9]+$/.test(name)) continue;
    if (!users.has(Number(name))) {
      await rmtree(d, true);
      n += 1;
      continue;
    }
    let files: string[];
    try {
      files = readdirSync(d);
    } catch {
      continue;
    }
    for (const f of files) {
      const rel = `${name}/${f}`;
      const file = path.posix.join(d, f);
      if (known.has(rel)) continue;
      try {
        const s = statSync(file);
        if (s.isFile() && now - s.mtimeMs / 1000 > FILE_GRACE_S) {
          unlinkSync(file);
          n += 1;
        }
      } catch {
        continue;
      }
    }
  }
  return n;
}
