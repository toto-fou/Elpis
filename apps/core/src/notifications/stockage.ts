// SPDX-License-Identifier: MIT
/** apps/core/src/notifications/stockage.ts — centre de notifications par compte, chaque accès filtré par propriétaire (shared_infra/notifications/store.py). */
import { readEach, readOne, versFlottantPy, safeSlice } from "@elpis/common";
import type { Base, Executeur, Ligne } from "@elpis/db";

import { maintenant } from "../chat/stockage";
import { countRowSchema, cursorRowSchema, notificationRowSchema } from "./row-schema";
import type { NotificationRow } from "./row-schema";

/** Rétention par compte : la purge a lieu à chaque création. */
export const MAX_PER_USER = 200;

const COLONNES = "SELECT id, kind, title, body, ref_type, ref_id, read_at, created_at FROM notifications";

/** Row as the console reads it: instants are floats (a whole instant keeps its `.0`). */
function toResponse(r: NotificationRow): Ligne {
  return {
    ...r,
    read_at: r.read_at === null ? null : versFlottantPy(r.read_at),
    created_at: versFlottantPy(r.created_at),
  };
}

/** Insère la notification puis ne garde que les `MAX_PER_USER` plus récentes du compte ; rend l'id créé. */
export async function createNotification(
  base: Base,
  ownerUserId: number,
  kind: string,
  title: string,
  body = "",
  refType = "",
  refId: number | string | null = null,
): Promise<number> {
  return base.transaction(async (tx) => {
    const nid = await tx.insertId(
      "INSERT INTO notifications(owner_user_id, kind, title, body, ref_type, ref_id, read_at, created_at) " +
        "VALUES(?,?,?,?,?,?,NULL,?)",
      [
        ownerUserId,
        kind,
        safeSlice(title || "", 0, 300),
        safeSlice(body || "", 0, 4000),
        refType || "",
        refId,
        maintenant(),
      ],
    );
    await tx.run(
      "DELETE FROM notifications WHERE owner_user_id=? AND id NOT IN (" +
        "  SELECT id FROM (SELECT id FROM notifications WHERE owner_user_id=? " +
        "  ORDER BY created_at DESC, id DESC LIMIT ?) AS garde)",
      [ownerUserId, ownerUserId, MAX_PER_USER],
    );
    return nid;
  });
}

/** Plus récentes d'abord ; `beforeId` : curseur `(created_at, id)` de la ligne citée, repli sur `id<?` si elle a disparu. */
export async function listNotifications(
  x: Executeur,
  ownerUserId: number,
  limit = 50,
  beforeId: number | null = null,
): Promise<Ligne[]> {
  let lignes: Ligne[];
  if (beforeId !== null) {
    const row = await x.get("SELECT created_at FROM notifications WHERE owner_user_id=? AND id=?", [
      ownerUserId,
      beforeId,
    ]);
    const ref = row === undefined ? null : readOne(cursorRowSchema, row, "[notifications] row");
    lignes =
      ref !== null
        ? await x.all(
            `${COLONNES} WHERE owner_user_id=? AND (created_at<? OR (created_at=? AND id<?)) ` +
              "ORDER BY created_at DESC, id DESC LIMIT ?",
            [ownerUserId, ref.created_at, ref.created_at, beforeId, limit],
          )
        : await x.all(
            `${COLONNES} WHERE owner_user_id=? AND id<? ORDER BY created_at DESC, id DESC LIMIT ?`,
            [ownerUserId, beforeId, limit],
          );
  } else {
    lignes = await x.all(`${COLONNES} WHERE owner_user_id=? ORDER BY created_at DESC, id DESC LIMIT ?`, [
      ownerUserId,
      limit,
    ]);
  }
  return readEach(notificationRowSchema, lignes, "[notifications] row").map(toResponse);
}

/** Keeps only the `keep` most recent notifications of one source (`refType`/`refId`) of the account; `keep` ≤ 0 removes nothing. */
export async function pruneRefNotifications(
  x: Executeur,
  ownerUserId: number,
  refType: string,
  refId: number | string,
  keep: number,
): Promise<number> {
  const garder = Math.trunc(keep);
  if (!(garder > 0)) return 0;
  const r = await x.run(
    "DELETE FROM notifications WHERE owner_user_id=? AND ref_type=? AND ref_id=? " +
      "AND id NOT IN (SELECT id FROM (SELECT id FROM notifications WHERE owner_user_id=? " +
      "AND ref_type=? AND ref_id=? ORDER BY created_at DESC, id DESC LIMIT ?) AS garde)",
    [ownerUserId, refType || "", refId, ownerUserId, refType || "", refId, garder],
  );
  return r.changes;
}

export async function countUnread(x: Executeur, ownerUserId: number): Promise<number> {
  const r = await x.get("SELECT COUNT(*) AS n FROM notifications WHERE owner_user_id=? AND read_at IS NULL", [
    ownerUserId,
  ]);
  return r === undefined ? 0 : countRowSchema.parse(r).n;
}

export async function markRead(x: Executeur, ownerUserId: number, notifId: number): Promise<boolean> {
  const r = await x.run(
    "UPDATE notifications SET read_at=? WHERE id=? AND owner_user_id=? AND read_at IS NULL",
    [maintenant(), notifId, ownerUserId],
  );
  return r.changes > 0;
}

/** Repasse une notification lue en non lue ; sans effet sur celle d'un autre compte. */
export async function markUnread(x: Executeur, ownerUserId: number, notifId: number): Promise<boolean> {
  const r = await x.run(
    "UPDATE notifications SET read_at=NULL WHERE id=? AND owner_user_id=? AND read_at IS NOT NULL",
    [notifId, ownerUserId],
  );
  return r.changes > 0;
}

export async function markAllRead(x: Executeur, ownerUserId: number): Promise<number> {
  const r = await x.run("UPDATE notifications SET read_at=? WHERE owner_user_id=? AND read_at IS NULL", [
    maintenant(),
    ownerUserId,
  ]);
  return r.changes;
}

export async function deleteNotification(
  x: Executeur,
  ownerUserId: number,
  notifId: number,
): Promise<boolean> {
  const r = await x.run("DELETE FROM notifications WHERE id=? AND owner_user_id=?", [notifId, ownerUserId]);
  return r.changes > 0;
}

export async function clearAll(x: Executeur, ownerUserId: number): Promise<number> {
  return (await x.run("DELETE FROM notifications WHERE owner_user_id=?", [ownerUserId])).changes;
}
