// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-vue.ts — REST route contracts of the admin-vue domain. */
import * as adminVue from "../admin-vue";
import * as reglages from "../reglages";
import { contracts } from "../contrat";

export const routes = contracts("admin-vue", {
  "GET /api/admin/overview": adminVue.schemaReponseVueEnsemble,
  "GET /api/admin/help": reglages.schemaReponseAide,
  "GET /api/admin/restart-status": adminVue.schemaReponseEtatRedemarrage,
  "GET /api/admin/logs/recent": adminVue.schemaReponseJournauxRecents,
  "GET /api/admin/terminal/stats": adminVue.schemaReponseTerminauxConsole,
});
