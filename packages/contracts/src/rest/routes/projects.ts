// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/projects.ts — REST route contracts of the projects domain. */
import { contracts } from "../contrat";
import * as projects from "../projects";

export const routes = contracts("projects", {
  "GET /api/projects": projects.projectListSchema,
  "POST /api/projects": [projects.projectSchema, projects.projectCreateSchema],
  "PATCH /api/projects/:project_id": [projects.projectSchema, projects.projectUpdateSchema],
  "DELETE /api/projects/:project_id": projects.projectLeftSchema,
  "PUT /api/saved/chats/:chat_id/project": [projects.projectLeftSchema, projects.chatProjectSchema],
});
