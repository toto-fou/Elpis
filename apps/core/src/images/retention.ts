// SPDX-License-Identifier: MIT
/** apps/core/src/images/retention.ts — which rows of `generated_images` go: an original always with its versions and pending variants, variants not kept within the hour, the oldest originals of an account over its cap, versions whose original is gone. */
import type { Executeur } from "@elpis/db";

import { readCount, readGroupRows, readStaleRows, readUserIdRows } from "./rows-schema";
import type { StaleRow } from "./rows-schema";

/** An AI variant the user has not kept is purged after this delay (seconds). */
export const PENDING_TTL_S = 3600.0;
/** Columns of a row to delete, as `readStaleRows` reads them. */
export const STALE_COLUMNS = "id, rel_path, thumb_rel_path, parent_id";
const CHUNK = 500;

const marks = (n: number): string => Array.from({ length: n }, () => "?").join(",");

/** The rows of the account whose id or `parent_id` is one of `roots`, `CHUNK` ids per query. */
async function rowsOfGroups(tx: Executeur, uid: number, roots: readonly string[]): Promise<StaleRow[]> {
  const out: StaleRow[] = [];
  for (let k = 0; k < roots.length; k += CHUNK) {
    const slice = roots.slice(k, k + CHUNK);
    out.push(
      ...readStaleRows(
        await tx.all(
          `SELECT ${STALE_COLUMNS} FROM generated_images WHERE user_id=? AND ` +
            `(id IN (${marks(slice.length)}) OR parent_id IN (${marks(slice.length)}))`,
          [uid, ...slice, ...slice],
        ),
      ),
    );
  }
  return out;
}

/** `rows` and every version and pending variant of the originals among them, each row once. */
export async function withVersions(tx: Executeur, rows: readonly StaleRow[]): Promise<StaleRow[]> {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const roots = rows.filter((r) => r.parent_id === null).map((r) => r.id);
  for (let k = 0; k < roots.length; k += CHUNK) {
    const slice = roots.slice(k, k + CHUNK);
    const versions = readStaleRows(
      await tx.all(
        `SELECT ${STALE_COLUMNS} FROM generated_images WHERE parent_id IN (${marks(slice.length)})`,
        slice,
      ),
    );
    for (const v of versions) byId.set(v.id, v);
  }
  return [...byId.values()];
}

/** Pending variants created more than `PENDING_TTL_S` before `now`, of one account or of all (`null`). */
export async function expiredPending(tx: Executeur, uid: number | null, now: number): Promise<StaleRow[]> {
  const scope = uid === null ? "" : " AND user_id=?";
  return readStaleRows(
    await tx.all(
      `SELECT ${STALE_COLUMNS} FROM generated_images WHERE pending=1 AND created_at < ?${scope}`,
      uid === null ? [now - PENDING_TTL_S] : [now - PENDING_TTL_S, uid],
    ),
  );
}

/** Oldest originals of the account with all their versions, until its saved images fit in `keep`; the groups of `kept` stay whatever their age. */
export async function overCap(
  tx: Executeur,
  uid: number,
  keep: number,
  kept: ReadonlySet<string>,
): Promise<StaleRow[]> {
  let total = readCount(
    await tx.get("SELECT COUNT(*) AS n FROM generated_images WHERE user_id=? AND pending=0", [uid]),
  );
  if (total <= keep) return [];
  const groups = readGroupRows(
    await tx.all(
      "SELECT g.id, (SELECT COUNT(*) FROM generated_images v " +
        "WHERE v.user_id=g.user_id AND v.parent_id=g.id AND v.pending=0) AS versions " +
        "FROM generated_images g WHERE g.user_id=? AND g.parent_id IS NULL AND g.pending=0 " +
        "ORDER BY g.created_at ASC",
      [uid],
    ),
  );
  const roots: string[] = [];
  for (const g of groups) {
    if (total <= keep) break;
    if (kept.has(g.id)) continue;
    roots.push(g.id);
    total -= 1 + g.versions;
  }
  return rowsOfGroups(tx, uid, roots);
}

/** Accounts holding more than `keep` saved images. */
export async function accountsOverCap(tx: Executeur, keep: number): Promise<number[]> {
  return readUserIdRows(
    await tx.all(
      "SELECT user_id FROM generated_images WHERE pending=0 GROUP BY user_id HAVING COUNT(*) > ?",
      [keep],
    ),
  );
}

/** Versions and pending variants whose original row no longer exists. */
export async function orphanVersions(tx: Executeur): Promise<StaleRow[]> {
  return readStaleRows(
    await tx.all(
      `SELECT ${STALE_COLUMNS} FROM generated_images v WHERE parent_id IS NOT NULL AND NOT EXISTS ` +
        "(SELECT 1 FROM generated_images g WHERE g.id=v.parent_id)",
    ),
  );
}

/** The account's retention pass: expired pending variants, then the groups over the cap (`kept`: groups never removed by it). */
export async function retentionRows(
  tx: Executeur,
  uid: number,
  keep: number,
  kept: ReadonlySet<string>,
  now: number,
): Promise<StaleRow[]> {
  return [...(await expiredPending(tx, uid, now)), ...(await overCap(tx, uid, Math.max(1, keep), kept))];
}
