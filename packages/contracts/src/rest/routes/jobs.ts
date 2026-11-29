// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/jobs.ts — REST route contracts of the jobs domain. */
import * as jobs from "../jobs";
import { schemaOk } from "../commun";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("jobs", "GET", "/api/jobs", jobs.schemaReponseJobs),
  c("jobs", "POST", "/api/jobs/stop", jobs.schemaReponseArretJobs, jobs.schemaCorpsArretJobs),
  c(
    "jobs",
    "PUT",
    "/api/saved/chats/:chat_id/wake",
    jobs.schemaReponseReveilChat,
    jobs.schemaCorpsReveilChat,
  ),
  c("jobs", "POST", "/api/chat/:chat_id/composing", schemaOk),
];
