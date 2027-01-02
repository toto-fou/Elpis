// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-history.ts — REST route contracts of the admin-history domain. */
import { settingsHistorySchema } from "../admin-history";
import { contracts } from "../contrat";

export const routes = contracts("admin-history", {
  "GET /api/admin/settings-history": settingsHistorySchema,
});
