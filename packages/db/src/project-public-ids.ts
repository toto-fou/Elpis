// SPDX-License-Identifier: MIT
/** packages/db/src/project-public-ids.ts — random id of a project, and migration 0034_project_public_ids, which gives one to the projects created before it. */
import { randomBytes } from "node:crypto";

import type { Executeur } from "./base";
import type { Migration } from "./migration";

/** Same form as the id of a chat. */
export const newProjectId = (): string => randomBytes(12).toString("hex");

export const MIGRATION_PROJECT_PUBLIC_IDS: Migration = {
  name: "0034_project_public_ids",
  tables: [],
  async migrer(x: Executeur) {
    for (const { id } of await x.all<{ id: number }>("SELECT id FROM projects WHERE public_id IS NULL"))
      await x.run("UPDATE projects SET public_id=? WHERE id=?", [newProjectId(), id]);
  },
};
