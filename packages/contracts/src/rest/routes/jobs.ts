// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/jobs.ts — REST route contracts of the jobs domain. */
import * as jobs from "../jobs";
import { schemaOk } from "../commun";
import { contracts } from "../contrat";

export const routes = contracts("jobs", {
  "GET /api/jobs": jobs.schemaReponseJobs,
  "POST /api/jobs/stop": [jobs.schemaReponseArretJobs, jobs.schemaCorpsArretJobs],
  "PUT /api/saved/chats/:chat_id/wake": [jobs.schemaReponseReveilChat, jobs.schemaCorpsReveilChat],
  "POST /api/chat/:chat_id/composing": schemaOk,
});
