// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/desktop.ts — REST route contracts of the desktop domain. */
import * as desktop from "../desktop";
import { contracts } from "../contrat";

export const routes = contracts("desktop", {
  "GET /api/desktop/targets": desktop.desktopTargetsResponseSchema,
  "GET /api/desktop/active-target": desktop.activeDesktopTargetResponseSchema,
  "POST /api/desktop/active-target": [
    desktop.activeDesktopTargetSetSchema,
    desktop.activeDesktopTargetBodySchema,
  ],
});
