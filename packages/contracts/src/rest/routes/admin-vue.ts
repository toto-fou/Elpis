// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-vue.ts — REST route contracts of the admin-vue domain. */
import * as adminVue from "../admin-vue";
import * as reglages from "../reglages";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("admin-vue", "GET", "/api/admin/overview", adminVue.schemaReponseVueEnsemble),
  c("admin-vue", "GET", "/api/admin/help", reglages.schemaReponseAide),
  c("admin-vue", "GET", "/api/admin/restart-status", adminVue.schemaReponseEtatRedemarrage),
  c("admin-vue", "GET", "/api/admin/logs/recent", adminVue.schemaReponseJournauxRecents),
  c("admin-vue", "GET", "/api/admin/terminal/stats", adminVue.schemaReponseTerminauxConsole),
];
