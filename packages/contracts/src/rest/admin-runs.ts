// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/admin-runs.ts — console › Activity: runs of every account and failed tool calls; the timeline and the export take the shapes of `/api/runs/:id`. */
import { z } from "zod";

import { REPLY_FAILURE_CAUSES, TOOL_FAILURE_CAUSES } from "./admin-metrics";
import { entier, horodatage } from "./commun";
import { schemaLigneExecution } from "./runs";

const listedRunSchema = schemaLigneExecution
  .pick({
    id: true,
    kind: true,
    model: true,
    engine: true,
    started_at: true,
    ended_at: true,
    status: true,
    input_tokens: true,
    cache_read_tokens: true,
    output_tokens: true,
    tool_calls: true,
  })
  .extend({
    username: z.string().nullable(),
    cause: z.enum(["", "lost", ...REPLY_FAILURE_CAUSES]),
    /** Name of the routine that ran. */
    routine: z.string().nullable(),
  });
export type ListedRun = z.infer<typeof listedRunSchema>;

/** The first runs of the list, `total` of them in all; `cause`: why one failed. */
export const runListSchema = z.object({ items: z.array(listedRunSchema), total: entier });

const toolFailureSchema = z.object({
  ts: horodatage,
  tool: z.string(),
  username: z.string(),
  cause: z.enum(TOOL_FAILURE_CAUSES),
  message: z.string(),
  duration_ms: entier,
  run_id: z.string(),
});
export type ToolFailure = z.infer<typeof toolFailureSchema>;

/** The latest failed calls; `tools`: those with a failure that matches the search. */
export const toolFailuresSchema = z.object({
  items: z.array(toolFailureSchema),
  tools: z.array(z.string()),
});
