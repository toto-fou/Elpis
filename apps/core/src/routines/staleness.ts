// SPDX-License-Identifier: MIT
/** apps/core/src/routines/staleness.ts — routine skipped for lack of a recent account check: the run reason and a single notification to the owner. */
import type { Base } from "@elpis/db";

import { pousserNotification } from "../notifications/envoi";

export const STALE_REASON = "compte à reconnecter";
const STALE_KIND = "account_recheck";

/** Notifies the owner once while the previous notification is unread; true if a notification was just created. */
export async function notifyStale(base: Base, uid: number): Promise<boolean> {
  const counts = await base.valeurs<[number]>(
    "SELECT COUNT(*) FROM notifications WHERE owner_user_id=? AND kind=? AND read_at IS NULL",
    [uid, STALE_KIND],
  );
  if (Number(counts[0]?.[0] ?? 0) > 0) return false;
  const id = await pousserNotification(base, uid, STALE_KIND, "Reconnexion nécessaire", {
    body: "Vos routines automatiques sont en pause : reconnectez-vous pour les reprendre. Sinon, demandez à votre administrateur.",
  });
  return id !== null;
}
