// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-folders.ts — REST route contracts of the admin-folders domain. */
import { foldersSchema, placesSchema } from "../admin-folders";
import { contracts } from "../contrat";

export const routes = contracts("admin-folders", {
  "GET /api/admin/folders": foldersSchema,
  "GET /api/admin/places": placesSchema,
});
