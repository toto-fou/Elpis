// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-rights.ts — REST route contracts of the admin-rights domain. */
import { rightsChangeBodySchema, rightsViewSchema } from "../admin-rights";
import { contracts } from "../contrat";

export const routes = contracts("admin-rights", {
  "GET /api/admin/rights": rightsViewSchema,
  "PATCH /api/admin/rights": [rightsViewSchema, rightsChangeBodySchema],
});
