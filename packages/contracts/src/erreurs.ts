// SPDX-License-Identifier: MIT
/** packages/contracts/src/erreurs.ts — the shapes of HTTP error replies: `{"detail"}`, and the 422 that lists the request fields refused. */
import { z } from "zod";

/** Toute réponse d'erreur : `detail`, plus parfois d'autres champs (`paths`, `conflicts`, `errors`…). */
export const schemaErreurApi = z.looseObject({ detail: z.unknown() });

/** One refused request field of a 422: the kind of problem, where it is (`loc`), the text and the value received. */
export const validationIssueSchema = z.strictObject({
  type: z.string(),
  loc: z.array(z.union([z.string(), z.number().int()])),
  msg: z.string(),
  input: z.unknown(),
  ctx: z.record(z.string(), z.unknown()).optional(),
});
export type ValidationIssue = z.infer<typeof validationIssueSchema>;

/** A 422 that lists the refused fields; a 422 with a text `detail` only meets `schemaErreurApi`. */
export const schemaErreur422 = z.strictObject({ detail: z.array(validationIssueSchema) });
