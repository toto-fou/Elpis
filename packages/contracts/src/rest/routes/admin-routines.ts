// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-routines.ts — REST route contracts of the admin-routines domain. */
import * as adminRoutines from "../admin-routines";
import { contracts } from "../contrat";

export const routes = contracts("admin-routines", {
  "GET /api/admin/routines/settings": adminRoutines.routinesSettingsResponseSchema,
  "POST /api/admin/routines/settings": [
    adminRoutines.routinesSettingsSavedSchema,
    adminRoutines.routinesSettingsBodySchema,
  ],
  "GET /api/admin/routines": adminRoutines.adminRoutinesResponseSchema,
  "POST /api/admin/routines/:routine_id/enable": adminRoutines.adminRoutineEnabledSchema,
  "POST /api/admin/routines/:routine_id/disable": adminRoutines.adminRoutineEnabledSchema,
});
