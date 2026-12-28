// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/skills.ts — REST route contracts of the skills domain. */
import * as skills from "../skills";
import { contracts } from "../contrat";

export const routes = contracts("skills", {
  "GET /api/skills": skills.schemaReponseListeSkills,
  "GET /api/skills/file": skills.schemaReponseFichierSkill,
  "GET /api/skills/:name": skills.schemaSkill,
  "POST /api/skills": [skills.schemaReponseEcritureSkill, skills.schemaCorpsSkill],
  "PUT /api/skills/:name": [skills.schemaReponseEcritureSkill, skills.schemaCorpsSkill],
  "DELETE /api/skills/:name": skills.schemaReponseSuppressionSkill,
  "POST /api/skills/promote": [skills.schemaReponsePromotionSkill, skills.schemaCorpsPromotionSkill],
  "POST /api/skills/import": skills.schemaReponseImportSkills,
  "POST /api/skills/import-folder": skills.schemaReponseImportSkills,
});
