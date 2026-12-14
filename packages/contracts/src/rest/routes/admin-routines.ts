// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-routines.ts — REST route contracts of the admin-routines domain. */
import * as adminRoutines from "../admin-routines";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("admin-routines", "GET", "/api/admin/routines/settings", adminRoutines.routinesSettingsResponseSchema),
  c(
    "admin-routines",
    "POST",
    "/api/admin/routines/settings",
    adminRoutines.routinesSettingsSavedSchema,
    adminRoutines.routinesSettingsBodySchema,
  ),
  c("admin-routines", "GET", "/api/admin/routines", adminRoutines.adminRoutinesResponseSchema),
  c(
    "admin-routines",
    "POST",
    "/api/admin/routines/:routine_id/enable",
    adminRoutines.adminRoutineEnabledSchema,
  ),
  c(
    "admin-routines",
    "POST",
    "/api/admin/routines/:routine_id/disable",
    adminRoutines.adminRoutineEnabledSchema,
  ),
];
