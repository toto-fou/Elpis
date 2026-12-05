// SPDX-License-Identifier: MIT
/** apps/core/src/images/magasin.ts — magasin des images générées : fichiers par compte + `generated_images`, rétention, galerie, suppressions, entretien (shared_infra/image/store.py). */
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

import {
  comparePointsDeCode,
  bestEffort,
  isErrno,
  realpathLenient,
  safeSlice,
  fixedText,
} from "@elpis/common";
import type { Dict } from "@elpis/common";
import { config } from "@elpis/config";
import { noLimit } from "@elpis/db";
import type { Base, Executeur } from "@elpis/db";
import { vignette } from "@elpis/images";

import { journal } from "../journal";
import { rmtree } from "../skills/chemins";
import type { ImageResult } from "./base";
import { getImageConfig } from "./config";
import {
  readCount,
  readCursor,
  readIdRows,
  readImageRows,
  readKnownPaths,
  readParams,
  readStaleRows,
  readTimingRows,
  readUserIdRows,
} from "./rows-schema";
import type { StaleRow, StoredImage } from "./rows-schema";

export { THUMB_SIDE } from "@elpis/images";

const log = journal("image");

const EXT: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};
const ID_RE = /^[0-9a-f]{32}$/;
/** Image d'une conversation inconnue de la base : ramassée au-delà de ce délai (la question d'un chat neuf peut suivre l'image). */
export const ORPHAN_GRACE_S = 2 * 3600.0;
/** Images d'une session éphémère (sans conversation en base) : gardées un jour. */
export const EPHEMERAL_TTL_S = 24 * 3600.0;
const MISSING_GRACE_S = 24 * 3600.0;
const MODEL_MAX = 191;
const DELETE_CHUNK = 500;
const FILE_GRACE_S = 3600.0;
const COLONNES =
  "id, user_id, chat_id, prompt, params_json, model, mime, width, height, " +
  "bytes, rel_path, thumb_rel_path, steps, megapixels, duration_s, created_at";

/** Référence portée par un message (`ref_for`) : jamais d'URL arbitraire. */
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

/** `_unlink` : hors magasin ou impossible, journalisé ; un fichier déjà absent ne compte pas. */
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

/** `_delete_ids` : dédoublonnées et triées (ordre de verrous stable), un `DELETE … IN` par tranche. */
export async function supprimerIds(tx: Executeur, ids: Iterable<string>): Promise<void> {
  const uniques = [...new Set([...ids].filter((i) => i !== ""))].sort(comparePointsDeCode);
  for (let k = 0; k < uniques.length; k += DELETE_CHUNK) {
    const tranche = uniques.slice(k, k + DELETE_CHUNK);
    await tx.run(`DELETE FROM generated_images WHERE id IN (${tranche.map(() => "?").join(",")})`, tranche);
  }
}

export type LotImages = {
  model: string;
  params: Dict;
  results: readonly ImageResult[];
  keep: number;
  steps?: number;
  durationS?: number | null;
};

/** Écrit les images d'un lot, les inscrit, applique la rétention du compte (jamais moins que le lot) ; rend les références du message. */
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
      const v = await vignette(res.data);
      if (v) {
        relVignette = `${uid}/${imageId}.thumb.webp`;
        ecrire(path.posix.join(storeRoot, relVignette), v);
        ecrits.push(relVignette);
      }
      const p: Dict = { ...lot.params };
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
      ]);
    }
    vieilles = await base.transaction(async (tx) => {
      for (const l of lignes)
        await tx.run(
          `INSERT INTO generated_images (${COLONNES}) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          l,
        );
      const garder = Math.max(1, Math.trunc(lot.keep), lignes.length);
      const anciennes = readStaleRows(
        await tx.all(
          "SELECT id, rel_path, thumb_rel_path FROM generated_images WHERE user_id=? " +
            `ORDER BY created_at DESC LIMIT ${noLimit(tx.dialecte)} OFFSET ?`,
          [uid, garder],
        ),
      );
      const orphelines = readStaleRows(
        await tx.all(
          "SELECT id, rel_path, thumb_rel_path FROM generated_images g " +
            "WHERE user_id=? AND chat_id IS NOT NULL AND created_at < ? AND NOT EXISTS " +
            "(SELECT 1 FROM chats c WHERE c.id=g.chat_id AND c.user_id=g.user_id)",
          [uid, maintenant - ORPHAN_GRACE_S],
        ),
      );
      const duLot = new Set(lignes.map((l) => l[0]));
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

/** La ligne si elle appartient au compte ET si son fichier existe, avec `path` et `thumb_path` absolus (`null` sans vignette). */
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

/** Octets d'une image du compte (édition à partir d'une image générée). */
export async function readBytes(base: Executeur, userId: number, imageId: unknown): Promise<Buffer | null> {
  const row = await getImage(base, userId, imageId);
  return row ? readFileSync(row.path) : null;
}

export async function deleteImage(base: Executeur, userId: number, imageId: unknown): Promise<boolean> {
  const row = await ligne(base, userId, imageId);
  if (!row) return false;
  const r = await base.run("DELETE FROM generated_images WHERE id=? AND user_id=?", [
    row.id,
    Math.trunc(userId),
  ]);
  effacer([row.rel_path, row.thumb_rel_path]);
  return r.changes > 0;
}

/** `delete_for_chats` : lignes et fichiers (vignettes comprises) des conversations supprimées ; rend le nombre d'images. */
export async function deleteForChats(base: Base, uid: number, chatIds: Iterable<string>): Promise<number> {
  const ids = [...chatIds].filter((c) => c !== "");
  if (ids.length === 0) return 0;
  const [rels, n] = await base.transaction(async (tx) => {
    const chemins: string[] = [];
    let total = 0;
    for (let i = 0; i < ids.length; i += DELETE_CHUNK) {
      const tranche = ids.slice(i, i + DELETE_CHUNK);
      const marques = tranche.map(() => "?").join(",");
      const lignes = readStaleRows(
        await tx.all(
          `SELECT id, rel_path, thumb_rel_path FROM generated_images WHERE user_id=? AND chat_id IN (${marques})`,
          [uid, ...tranche],
        ),
      );
      for (const l of lignes) chemins.push(l.rel_path, l.thumb_rel_path);
      await tx.run(`DELETE FROM generated_images WHERE user_id=? AND chat_id IN (${marques})`, [
        uid,
        ...tranche,
      ]);
      total += lignes.length;
    }
    return [chemins, total] as const;
  });
  effacer(rels);
  return n;
}

/** Dossier d'un compte supprimé (les lignes partent avec le compte). */
export async function deleteUserDir(userId: number): Promise<void> {
  const p = absolu(String(Math.trunc(userId)));
  if (p !== null && estDossier(p)) await rmtree(p, true);
}

export type OptionsGalerie = { before?: number | null; limit?: number; chatId?: string | null };
export type Galerie = [items: Dict[], suivant: number | null, total: number];

/** Galerie : images (plus récentes d'abord), curseur suivant (`created_at` de la dernière rendue) et total du compte. */
export async function listImages(base: Executeur, userId: number, o: OptionsGalerie = {}): Promise<Galerie> {
  const limite = Math.max(1, Math.min(Math.trunc(o.limit ?? 50), 100));
  const ou = ["user_id=?"];
  const params: (string | number)[] = [Math.trunc(userId)];
  if (o.chatId) {
    ou.push("chat_id=?");
    params.push(o.chatId);
  }
  if (o.before !== undefined && o.before !== null) {
    ou.push("created_at < ?");
    params.push(o.before);
  }
  const fetched = await base.all(
    `SELECT ${COLONNES} FROM generated_images WHERE ${ou.join(" AND ")} ORDER BY created_at DESC LIMIT ?`,
    [...params, limite + 1],
  );
  const total = await countForUser(base, userId);
  const encore = fetched.length > limite;
  const page = fetched.slice(0, limite);
  const items = readImageRows(page).map((r): Dict => {
    const ref: Dict = refFor(r);
    ref["chat_id"] = r.chat_id;
    ref["prompt"] = r.prompt;
    ref["model"] = r.model;
    ref["created_at"] = r.created_at;
    const { revisedPrompt } = readParams(r.params_json);
    if (revisedPrompt !== "") ref["revised_prompt"] = revisedPrompt;
    return ref;
  });
  const derniere = page[page.length - 1];
  const cursor = encore && derniere !== undefined ? readCursor(derniere) : null;
  return [items, cursor, total];
}

export async function countForUser(base: Executeur, userId: number): Promise<number> {
  return readCount(
    await base.get("SELECT COUNT(*) AS n FROM generated_images WHERE user_id=?", [Math.trunc(userId)]),
  );
}

/** `[(secondes de calcul, mégapixels du lot)]` des derniers lots du même modèle à ce nombre d'étapes, tous comptes confondus. */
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

async function auDelaDeLaRetention(tx: Executeur, keep: number): Promise<StaleRow[]> {
  const out: StaleRow[] = [];
  const comptes = readUserIdRows(
    await tx.all("SELECT user_id FROM generated_images GROUP BY user_id HAVING COUNT(*) > ?", [keep]),
  );
  for (const uid of comptes)
    out.push(
      ...readStaleRows(
        await tx.all(
          "SELECT id, rel_path, thumb_rel_path FROM generated_images WHERE user_id=? " +
            `ORDER BY created_at DESC LIMIT ${noLimit(tx.dialecte)} OFFSET ?`,
          [uid, keep],
        ),
      ),
    );
  return out;
}

/** Entretien : conversations disparues, sessions éphémères au-delà d'un jour, lignes sans fichier, rétention de chaque compte, fichiers sans ligne, dossiers de comptes supprimés ; rend le nombre d'éléments retirés. */
export async function sweepOrphans(
  base: Base,
  options: { now?: number | null; keep?: number | null } = {},
): Promise<number> {
  const maintenant = options.now ?? Date.now() / 1000;
  const keep = options.keep ?? getImageConfig().keep_per_user;
  let n = 0;
  const [vieilles, connus, comptes] = await base.transaction(async (tx) => {
    const old = readStaleRows(
      await tx.all(
        "SELECT id, rel_path, thumb_rel_path FROM generated_images g " +
          "WHERE chat_id IS NOT NULL AND created_at < ? AND NOT EXISTS " +
          "(SELECT 1 FROM chats c WHERE c.id=g.chat_id AND c.user_id=g.user_id)",
        [maintenant - ORPHAN_GRACE_S],
      ),
    );
    old.push(
      ...readStaleRows(
        await tx.all(
          "SELECT id, rel_path, thumb_rel_path FROM generated_images WHERE chat_id IS NULL AND created_at < ?",
          [maintenant - EPHEMERAL_TTL_S],
        ),
      ),
    );
    for (const r of readStaleRows(
      await tx.all("SELECT id, rel_path, thumb_rel_path FROM generated_images WHERE created_at < ?", [
        maintenant - MISSING_GRACE_S,
      ]),
    )) {
      const p = absolu(r.rel_path);
      if (!(p !== null && estFichier(p))) old.push(r);
    }
    old.push(...(await auDelaDeLaRetention(tx, Math.max(1, Math.trunc(keep)))));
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
