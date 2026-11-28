// SPDX-License-Identifier: MIT
/** apps/core/src/observability/usage-report-schema.ts — the `usage` object of a turn as the loop records it (OpenAI keys, Anthropic keys, cache and tool counts): each count is read on its own, a key that does not read counts 0. */
import { estDict } from "@elpis/common";
import { z } from "zod";

import { entierPositif } from "./usage-registre";

const count = z.unknown().transform((v) => entierPositif(v));

const usageReportSchema = z.object({
  prompt_tokens: count,
  input_tokens: count,
  completion_tokens: count,
  output_tokens: count,
  cache_read_input_tokens: count,
  cache_creation_input_tokens: count,
  tool_input_tokens: count,
  completion_tokens_details: z.preprocess(
    (v) => (estDict(v) ? v : {}),
    z.object({ reasoning_tokens: count }),
  ),
});

export type UsageReport = z.output<typeof usageReportSchema>;

/** The counts of `raw`; anything that is not an object holds none. Never throws. */
export function parseUsageReport(raw: unknown): UsageReport {
  return usageReportSchema.parse(estDict(raw) ? raw : {});
}
