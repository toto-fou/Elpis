// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/projects.ts — projects of an account (`/api/projects*`): a name, instructions and a sandbox folder shared by their chats. */
import { z } from "zod";

import { entier, horodatage } from "./commun";

export const PROJECT_NAME_MAX = 60;
export const PROJECT_INSTRUCTIONS_MAX = 4000;

const name = z.string().trim().min(1).max(PROJECT_NAME_MAX);
/** One line: it is shown to the model. */
const folder = z
  .string()
  .trim()
  .max(400)
  .regex(/^\P{Cc}*$/u);
const instructions = z.string().trim().max(PROJECT_INSTRUCTIONS_MAX);

export const projectSchema = z.object({
  id: entier,
  name: z.string(),
  instructions: z.string(),
  /** Relative to `/work`; empty: none. */
  folder: z.string(),
  updated_at: horodatage,
});
export type Project = z.infer<typeof projectSchema>;
export const projectListSchema = z.object({ items: z.array(projectSchema) });

export const projectCreateSchema = z.object({ name });
/** `updated_at`: the version the edit started from; another one stored answers 409. */
export const projectUpdateSchema = z.object({
  name: name.optional(),
  instructions: instructions.optional(),
  folder: folder.optional(),
  updated_at: horodatage,
});
/** `null` takes the chat out of its project. */
export const chatProjectSchema = z.object({ project_id: entier.nullable() });

/** Chats archived because they no longer fit in the active ones once out of the project. */
export const projectLeftSchema = z.object({ archived: z.number().int() });
