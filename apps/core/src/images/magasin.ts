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

const EXT: Readonly<Record<string, string>> = {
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
const COLONNES =
  "id, user_id, chat_id, prompt, params_json, model, mime, width, height, " +
  "bytes, rel_path, thumb_rel_path, steps, megapixels, duration_s, created_at, parent_id, source, pending";
/** `COLONNES` of the row `g` of a query that joins or counts other rows. */
const ROW_COLUMNS = COLONNES.split(", ")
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
export type ImageTrouvee = StoredImage & { path: string; thumb_path: string | null; seed: number | null };

export function validId(imageId: unknown): imageId is string {
  return typeof imageId === "string" && ID_RE.test(imageId);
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
export function absolu(rel: string): string | null {
  if (!rel) return null;
  const racine = realpathLenient(root());
  const stored = rel.startsWith("/") ? rel : `${racine}/${rel}`;
  const chemin = bestEffort("[images] path resolution", () => realpathLenient(stored), estAbsent);
  if (chemin === undefined) return null;
  const prefixe = racine.endsWith("/") ? racine : `${racine}/`;
  return chemin === racine || chemin.startsWith(prefixe) ? chemin : null;
}

/** Outside the store or impossible: logged; a file already missing does not count. */
export function effacer(rels: Iterable<string>): void {
  for (const rel of rels) {
    if (!rel) continue;
    const chemin = absolu(rel);
    if (chemin === null) {
      log.warn(`chemin hors magasin ignoré : ${rel}`);
      continue;
    }
    try {
      unlinkSync(chemin);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT")
        log.warn(`effacement de ${chemin} impossible : ${(e as Error).message}`);
    }
  }
}

function ecrire(chemin: string, data: Uint8Array): void {
  const tmp = chemin + ".tmp";
  writeFileSync(tmp, data);
  renameSync(tmp, chemin);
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

/** Without duplicates and sorted (stable lock order), one `DELETE … IN` per slice. */
export async function supprimerIds(tx: Executeur, ids: Iterable<string>): Promise<void> {
  const uniques = [...new Set([...ids].filter((i) => i !== ""))].sort();
  for (let k = 0; k < uniques.length; k += DELETE_CHUNK) {
    const tranche = uniques.slice(k, k + DELETE_CHUNK);
    await tx.run(`DELETE FROM generated_images WHERE id IN (${tranche.map(() => "?").join(",")})`, tranche);
  }
}

/** Where a batch belongs: the original it is a version of (`null`: the batch holds originals), its origin, and whether it waits to be kept. */
export type ImageLineage = { parentId: string | null; source: ImageSource; pending: boolean };

const GENERATED: ImageLineage = { parentId: null, source: "generated", pending: false };

type LotImages = {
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
  lot: LotImages,
): Promise<RefImage[]> {
  const uid = Math.trunc(userId);
  const storeRoot = realpathLenient(root());
  mkdirSync(path.posix.join(storeRoot, String(uid)), { recursive: true });
  const maintenant = Date.now() / 1000;
  const lotMp = Number(
    fixedText(lot.results.reduce((s, r) => s + Math.trunc(r.width) * Math.trunc(r.height), 0) / 1e6, 4),
  );
  const lineage = lot.lineage ?? GENERATED;
  const lignes: (string | number | null)[][] = [];
  const refs: RefImage[] = [];
  const ecrits: string[] = [];
  let vieilles: StaleRow[];
  try {
    for (const [i, res] of lot.results.entries()) {
      const imageId = randomUUID().replaceAll("-", "");
      const rel = `${uid}/${imageId}.${EXT[res.mime] ?? "png"}`;
      ecrire(path.posix.join(storeRoot, rel), res.data);
      ecrits.push(rel);
      let relVignette = "";
      const v = isVideo(res.mime) ? null : await vignette(res.data);
      if (v) {
        relVignette = `${uid}/${imageId}.thumb.webp`;
        ecrire(path.posix.join(storeRoot, relVignette), v);
        ecrits.push(relVignette);
      }
      const p: Dict = { ...lot.params, ...res.extra };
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
      lignes.push([
        imageId,
        uid,
        chatId,
        prompt || "",
        paramsJson,
        safeSlice(lot.model || "", 0, MODEL_MAX),
        res.mime,
        Math.trunc(res.width),
        Math.trunc(res.height),
        res.data.length,
        rel,
        relVignette,
        Math.trunc(lot.steps || 0),
        lotMp,
        i === 0 ? (lot.durationS ?? null) : null,
        maintenant + i * 1e-6,
        lineage.parentId,
        lineage.source,
        lineage.pending ? 1 : 0,
      ]);
    }
    vieilles = await base.transaction(async (tx) => {
      for (const l of lignes)
        await tx.run(`INSERT INTO generated_images (${COLONNES}) VALUES (${l.map(() => "?").join(",")})`, l);
      const duLot = new Set(lignes.map((l) => String(l[0])));
      const groups = new Set(lineage.parentId === null ? duLot : [lineage.parentId]);
      const anciennes = await retentionRows(tx, uid, Math.trunc(lot.keep), groups, maintenant);
      const orphelines = (
        await withVersions(
          tx,
          readStaleRows(
            await tx.all(
              `SELECT ${STALE_COLUMNS} FROM generated_images g ` +
                "WHERE user_id=? AND chat_id IS NOT NULL AND created_at < ? AND NOT EXISTS " +
                "(SELECT 1 FROM chats c WHERE c.id=g.chat_id AND c.user_id=g.user_id)",
              [uid, maintenant - ORPHAN_GRACE_S],
            ),
          ),
        )
      ).filter((r) => !groups.has(r.id) && !groups.has(r.parent_id ?? ""));
      const parId = new Map<string, StaleRow>();
      for (const r of [...anciennes, ...orphelines]) if (!duLot.has(r.id)) parId.set(r.id, r);
      const retenues = [...parId.values()];
      if (retenues.length > 0)
        await supprimerIds(
          tx,
          retenues.map((r) => r.id),
        );
      return retenues;
    });
  } catch (e) {
    effacer(ecrits);
    throw e;
  }
  effacer(vieilles.flatMap((r) => [r.rel_path, r.thumb_rel_path]));
  return refs;
}

async function ligne(base: Executeur, userId: number, imageId: unknown): Promise<StoredImage | null> {
  if (!validId(imageId)) return null;
  const row = await base.get(`SELECT ${COLONNES} FROM generated_images WHERE id=? AND user_id=?`, [
    imageId,
    Math.trunc(userId),
  ]);
  return row === undefined ? null : (readImageRows([row])[0] ?? null);
}

function estAbsent(e: unknown): boolean {
  return isErrno(e, "ENOENT") || isErrno(e, "ENOTDIR");
}

function estFichier(chemin: string): boolean {
  return bestEffort("[images] stat", () => statSync(chemin), estAbsent)?.isFile() ?? false;
}

function estDossier(chemin: string): boolean {
  return bestEffort("[images] stat", () => statSync(chemin), estAbsent)?.isDirectory() ?? false;
}

/** The row if it belongs to the account AND its file exists, with absolute `path` and `thumb_path` (`null` without a thumbnail). */
export async function getImage(
  base: Executeur,
  userId: number,
  imageId: unknown,
): Promise<ImageTrouvee | null> {
  const row = await ligne(base, userId, imageId);
  if (!row) return null;
  const p = absolu(row.rel_path);
  if (p === null || !estFichier(p)) return null;
  const t = absolu(row.thumb_rel_path);
  return {
    ...row,
    path: p,
    thumb_path: t !== null && estFichier(t) ? t : null,
    seed: readParams(row.params_json).seed,
  };
}

/** What an image without a request of its own is called in front of the main model. */
export const UNDESCRIBED = "An image provided by the user, not described.";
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
  const row = await ligne(base, userId, imageId);
  if (!row) return false;
  const rows = await base.transaction(async (tx) => {
    const all = await withVersions(tx, [row]);
    await supprimerIds(
      tx,
      all.map((r) => r.id),
    );
    return all;
  });
  effacer(rows.flatMap((r) => [r.rel_path, r.thumb_rel_path]));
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
    const all = await withVersions(tx, found);
    await supprimerIds(
      tx,
      all.map((r) => r.id),
    );
    return all;
  });
  effacer(rows.flatMap((r) => [r.rel_path, r.thumb_rel_path]));
  return rows.length;
}

/** Folder of a deleted account (the rows go with the account). */
export async function deleteUserDir(userId: number): Promise<void> {
  const p = absolu(String(Math.trunc(userId)));
  if (p !== null && estDossier(p)) await rmtree(p, true);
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

type OptionsGalerie = { before?: number | null; limit?: number; chatId?: string | null };
export type Galerie = [items: ImageItem[], suivant: number | null, total: number];

/** Gallery: the account's originals (newest first) with their saved versions, the next cursor (`created_at` of the last one returned) and the count of saved images, versions included. */
export async function listImages(base: Executeur, userId: number, o: OptionsGalerie = {}): Promise<Galerie> {
  const limite = Math.max(1, Math.min(Math.trunc(o.limit ?? 50), 100));
  const ou = ["g.user_id=?", "g.parent_id IS NULL", "g.pending=0"];
  const params: (string | number)[] = [Math.trunc(userId)];
  if (o.chatId) {
    ou.push("g.chat_id=?");
    params.push(o.chatId);
  }
  if (o.before !== undefined && o.before !== null) {
    ou.push("g.created_at < ?");
    params.push(o.before);
  }
  const fetched = await base.all(
    `SELECT ${ROW_COLUMNS}, ${VERSIONS_COUNT} FROM generated_images g WHERE ${ou.join(" AND ")} ` +
      "ORDER BY g.created_at DESC LIMIT ?",
    [...params, limite + 1],
  );
  const total = await countForUser(base, userId);
  const encore = fetched.length > limite;
  const page = fetched.slice(0, limite);
  const items = readGalleryRows(page).map((r) => toItem(r, r.versions));
  const derniere = page[page.length - 1];
  const cursor = encore && derniere !== undefined ? readCursor(derniere) : null;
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

/** The original of an image of the account (itself for an original), or `null`. */
export async function rootOf(base: Executeur, userId: number, imageId: unknown): Promise<StoredImage | null> {
  const row = await ligne(base, userId, imageId);
  return row === null || row.parent_id === null ? row : ligne(base, userId, row.parent_id);
}

/** The original of an image of the account (resolved from a version or a variant) and its saved versions, oldest first; `null` when the account has no such image. */
export async function listVersions(
  base: Executeur,
  userId: number,
  imageId: unknown,
): Promise<ImageVersionsResponse | null> {
  const root = await rootOf(base, userId, imageId);
  if (root === null) return null;
  const versions = readImageRows(
    await base.all(
      `SELECT ${COLONNES} FROM generated_images WHERE user_id=? AND parent_id=? AND pending=0 ORDER BY created_at ASC`,
      [Math.trunc(userId), root.id],
    ),
  );
  return { original: toItem(root, versions.length), versions: versions.map((v) => toItem(v, 0)) };
}

/** The account's images with these ids, as the REST contract gives them, in the order of `ids`. */
export async function itemsByIds(
  base: Executeur,
  userId: number,
  ids: readonly string[],
): Promise<ImageItem[]> {
  const out: ImageItem[] = [];
  for (const id of ids) {
    const row = await ligne(base, userId, id);
    if (row === null) continue;
    const versions =
      row.parent_id === null
        ? readCount(
            await base.get(
              "SELECT COUNT(*) AS n FROM generated_images WHERE user_id=? AND parent_id=? AND pending=0",
              [Math.trunc(userId), row.id],
            ),
          )
        : 0;
    out.push(toItem(row, versions));
  }
  return out;
}

/** A pending AI variant of the account becomes a saved version dated now, then the account's retention; a saved version is returned as it is; `null` for anything else. */
export async function keepVariant(
  base: Base,
  userId: number,
  imageId: unknown,
  keep: number,
): Promise<ImageItem | null> {
  const uid = Math.trunc(userId);
  const row = await ligne(base, uid, imageId);
  const parent = row?.parent_id ?? null;
  if (row === null || parent === null) return null;
  if (!row.pending) return toItem(row, 0);
  const now = Date.now() / 1000;
  const stale = await base.transaction(async (tx) => {
    await tx.run("UPDATE generated_images SET pending=0, created_at=? WHERE id=? AND user_id=?", [
      now,
      row.id,
      uid,
    ]);
    const gone = await retentionRows(tx, uid, keep, new Set([parent]), now);
    await supprimerIds(
      tx,
      gone.map((r) => r.id),
    );
    return gone;
  });
  effacer(stale.flatMap((r) => [r.rel_path, r.thumb_rel_path]));
  return toItem({ ...row, pending: false, created_at: now }, 0);
}

/** Pending variants of the account older than their hour: rows and files removed; returns how many. */
export async function purgePending(base: Base, userId: number): Promise<number> {
  const stale = await base.transaction(async (tx) => {
    const rows = await expiredPending(tx, Math.trunc(userId), Date.now() / 1000);
    await supprimerIds(
      tx,
      rows.map((r) => r.id),
    );
    return rows;
  });
  effacer(stale.flatMap((r) => [r.rel_path, r.thumb_rel_path]));
  return stale.length;
}

/** `[(seconds of computation, megapixels of the batch)]` of the last batches of the same model at this number of steps, all accounts together. */
export async function recentTimings(
  base: Executeur,
  model: string,
  steps: number,
  limit = 20,
): Promise<[number, number][]> {
  const lignes = await base.all(
    "SELECT duration_s, megapixels FROM generated_images " +
      "WHERE model=? AND steps=? AND duration_s IS NOT NULL AND megapixels > 0 " +
      "ORDER BY created_at DESC LIMIT ?",
    [model || "", Math.trunc(steps || 0), Math.trunc(limit)],
  );
  return readTimingRows(lignes)
    .filter((r) => r.duration_s > 0)
    .map((r) => [r.duration_s, r.megapixels]);
}

/** Maintenance: vanished conversations, rows without a file, pending variants after their hour, versions without an original, each account's retention (an original always with its versions), files without a row, folders of deleted accounts; returns the number of items removed. */
export async function sweepOrphans(
  base: Base,
  options: { now?: number | null; keep?: number | null } = {},
): Promise<number> {
  const maintenant = options.now ?? Date.now() / 1000;
  const keep = options.keep ?? getImageConfig().keep_per_user;
  let n = 0;
  const [vieilles, connus, comptes] = await base.transaction(async (tx) => {
    const found = readStaleRows(
      await tx.all(
        `SELECT ${STALE_COLUMNS} FROM generated_images g ` +
          "WHERE chat_id IS NOT NULL AND created_at < ? AND NOT EXISTS " +
          "(SELECT 1 FROM chats c WHERE c.id=g.chat_id AND c.user_id=g.user_id)",
        [maintenant - ORPHAN_GRACE_S],
      ),
    );
    for (const r of readStaleRows(
      await tx.all(`SELECT ${STALE_COLUMNS} FROM generated_images WHERE created_at < ?`, [
        maintenant - MISSING_GRACE_S,
      ]),
    )) {
      const p = absolu(r.rel_path);
      if (!(p !== null && estFichier(p))) found.push(r);
    }
    found.push(...(await expiredPending(tx, null, maintenant)), ...(await orphanVersions(tx)));
    const old = await withVersions(tx, found);
    const cap = Math.max(1, Math.trunc(keep));
    for (const uid of await accountsOverCap(tx, cap)) old.push(...(await overCap(tx, uid, cap, new Set())));
    if (old.length > 0)
      await supprimerIds(
        tx,
        old.map((r) => r.id),
      );
    const known = new Set(
      readKnownPaths(await tx.all("SELECT rel_path, thumb_rel_path FROM generated_images")),
    );
    const users = new Set(readIdRows(await tx.all("SELECT id FROM users")));
    return [old, known, users] as const;
  });
  const uniques = new Map<string, StaleRow>();
  for (const r of vieilles) uniques.set(r.id, r);
  effacer([...uniques.values()].flatMap((r) => [r.rel_path, r.thumb_rel_path]));
  n += uniques.size;
  const racine = realpathLenient(root());
  if (!estDossier(racine)) return n;
  for (const nom of readdirSync(racine)) {
    const d = path.posix.join(racine, nom);
    if (!estDossier(d) || !/^[0-9]+$/.test(nom)) continue;
    if (!comptes.has(Number(nom))) {
      await rmtree(d, true);
      n += 1;
      continue;
    }
    let contenu: string[];
    try {
      contenu = readdirSync(d);
    } catch {
      continue;
    }
    for (const f of contenu) {
      const rel = `${nom}/${f}`;
      const chemin = path.posix.join(d, f);
      try {
        if (!connus.has(rel)) {
          const s = statSync(chemin);
          if (s.isFile() && maintenant - s.mtimeMs / 1000 > FILE_GRACE_S) {
            unlinkSync(chemin);
            n += 1;
          }
        }
      } catch {
        continue;
      }
    }
  }
  return n;
}
