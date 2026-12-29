// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/notifications.ts — REST route contracts of the notifications domain. */
import * as notifications from "../notifications";
import { contracts } from "../contrat";

export const routes = contracts("notifications", {
  "GET /api/notifications": notifications.schemaReponseNotifications,
  "GET /api/notifications/unread-count": notifications.schemaReponseNonLues,
  "PATCH /api/notifications/:notif_id/read": notifications.schemaReponseNotificationModifiee,
  "PATCH /api/notifications/:notif_id/unread": notifications.schemaReponseNotificationModifiee,
  "POST /api/notifications/read-all": notifications.schemaReponseToutLu,
  "DELETE /api/notifications/:notif_id": notifications.schemaReponseNotificationModifiee,
  "POST /api/notifications/clear": notifications.schemaReponseToutEffacer,
});
