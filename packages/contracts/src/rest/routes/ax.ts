// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/ax.ts — REST route contracts of the ax domain. */
import * as ax from "../ax";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("ax", "GET", "/api/ax/sites", ax.schemaReponseSitesAx),
  c("ax", "GET", "/api/ax/sites/:site/stats", ax.schemaReponseStatsSiteAx),
  c("ax", "GET", "/api/ax/sites/:site/tree", ax.schemaReponseArbreAx),
  c("ax", "GET", "/api/ax/sites/:site/tree-ascii", ax.schemaReponseArbreAsciiAx),
  c("ax", "DELETE", "/api/ax/sites/:site", ax.schemaReponseSuppressionSiteAx),
  c("ax", "DELETE", "/api/ax/sites/:site/credentials", ax.schemaReponseIdentifiantsAx),
  c("ax", "POST", "/api/ax/sites/:site/mark-stale", ax.schemaReponsePerimeAx),
  c("ax", "POST", "/api/ax/bulk-delete", ax.schemaReponseSuppressionLotAx, ax.schemaCorpsLotAx),
  c("ax", "POST", "/api/ax/bulk-mark-stale", ax.schemaReponsePerimeLotAx, ax.schemaCorpsLotAx),
  c("ax", "DELETE", "/api/ax/all", ax.schemaReponseSuppressionSiteAx),
];
