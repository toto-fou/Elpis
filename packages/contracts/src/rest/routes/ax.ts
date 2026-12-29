// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/ax.ts — REST route contracts of the ax domain. */
import * as ax from "../ax";
import { contracts } from "../contrat";

export const routes = contracts("ax", {
  "GET /api/ax/sites": ax.schemaReponseSitesAx,
  "GET /api/ax/sites/:site/stats": ax.schemaReponseStatsSiteAx,
  "GET /api/ax/sites/:site/tree": ax.schemaReponseArbreAx,
  "GET /api/ax/sites/:site/tree-ascii": ax.schemaReponseArbreAsciiAx,
  "DELETE /api/ax/sites/:site": ax.schemaReponseSuppressionSiteAx,
  "DELETE /api/ax/sites/:site/credentials": ax.schemaReponseIdentifiantsAx,
  "POST /api/ax/sites/:site/mark-stale": ax.schemaReponsePerimeAx,
  "POST /api/ax/bulk-delete": [ax.schemaReponseSuppressionLotAx, ax.schemaCorpsLotAx],
  "POST /api/ax/bulk-mark-stale": [ax.schemaReponsePerimeLotAx, ax.schemaCorpsLotAx],
  "DELETE /api/ax/all": ax.schemaReponseSuppressionSiteAx,
});
