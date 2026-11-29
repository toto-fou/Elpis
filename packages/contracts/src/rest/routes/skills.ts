// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/skills.ts — REST route contracts of the skills domain. */
import * as skills from "../skills";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("skills", "GET", "/api/skills", skills.schemaReponseListeSkills),
  c("skills", "GET", "/api/skills/file", skills.schemaReponseFichierSkill),
  c("skills", "GET", "/api/skills/:name", skills.schemaSkill),
  c("skills", "POST", "/api/skills", skills.schemaReponseEcritureSkill, skills.schemaCorpsSkill),
  c("skills", "PUT", "/api/skills/:name", skills.schemaReponseEcritureSkill, skills.schemaCorpsSkill),
  c("skills", "DELETE", "/api/skills/:name", skills.schemaReponseSuppressionSkill),
  c(
    "skills",
    "POST",
    "/api/skills/promote",
    skills.schemaReponsePromotionSkill,
    skills.schemaCorpsPromotionSkill,
  ),
  c("skills", "POST", "/api/skills/import", skills.schemaReponseImportSkills),
  c("skills", "POST", "/api/skills/import-folder", skills.schemaReponseImportSkills),
];
