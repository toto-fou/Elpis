// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/desktop.ts — REST route contracts of the desktop domain. */
import * as desktop from "../desktop";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("desktop", "GET", "/api/desktop/targets", desktop.desktopTargetsResponseSchema),
  c("desktop", "GET", "/api/desktop/active-target", desktop.activeDesktopTargetResponseSchema),
  c(
    "desktop",
    "POST",
    "/api/desktop/active-target",
    desktop.activeDesktopTargetSetSchema,
    desktop.activeDesktopTargetBodySchema,
  ),
];
