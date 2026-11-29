// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/notifications.ts — REST route contracts of the notifications domain. */
import * as notifications from "../notifications";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("notifications", "GET", "/api/notifications", notifications.schemaReponseNotifications),
  c("notifications", "GET", "/api/notifications/unread-count", notifications.schemaReponseNonLues),
  c(
    "notifications",
    "PATCH",
    "/api/notifications/:notif_id/read",
    notifications.schemaReponseNotificationModifiee,
  ),
  c(
    "notifications",
    "PATCH",
    "/api/notifications/:notif_id/unread",
    notifications.schemaReponseNotificationModifiee,
  ),
  c("notifications", "POST", "/api/notifications/read-all", notifications.schemaReponseToutLu),
  c(
    "notifications",
    "DELETE",
    "/api/notifications/:notif_id",
    notifications.schemaReponseNotificationModifiee,
  ),
  c("notifications", "POST", "/api/notifications/clear", notifications.schemaReponseToutEffacer),
];
