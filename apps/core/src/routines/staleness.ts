// SPDX-License-Identifier: MIT
/** apps/core/src/routines/staleness.ts — routine skipped for lack of a recent account check: the run reason and a single notification to the owner. */
import type { Base } from "@elpis/db";

import { pousserNotification } from "../notifications/envoi";

/** Reason of the skipped run and kind of the notification, whose text is the interface's. */
export const STALE = "account_recheck";

/** Notifies the owner once while the previous notification is unread; true if a notification was just created. */
export async function notifyStale(base: Base, uid: number): Promise<boolean> {
  const counts = await base.valeurs<[number]>(
    "SELECT COUNT(*) FROM notifications WHERE owner_user_id=? AND kind=? AND read_at IS NULL",
    [uid, STALE],
  );
  if (Number(counts[0]?.[0] ?? 0) > 0) return false;
  return (await pousserNotification(base, uid, STALE, "")) !== null;
}
