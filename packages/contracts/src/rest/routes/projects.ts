// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/projects.ts — REST route contracts of the projects domain. */
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";
import * as projects from "../projects";

export const routes: readonly ContratRoute[] = [
  c("projects", "GET", "/api/projects", projects.projectListSchema),
  c("projects", "POST", "/api/projects", projects.projectSchema, projects.projectCreateSchema),
  c("projects", "PATCH", "/api/projects/:project_id", projects.projectSchema, projects.projectUpdateSchema),
  c("projects", "DELETE", "/api/projects/:project_id", projects.projectLeftSchema),
  c(
    "projects",
    "PUT",
    "/api/saved/chats/:chat_id/project",
    projects.projectLeftSchema,
    projects.chatProjectSchema,
  ),
];
