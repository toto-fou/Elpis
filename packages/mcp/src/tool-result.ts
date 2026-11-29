// SPDX-License-Identifier: MIT
/** packages/mcp/src/tool-result.ts — the result of an MCP tool call: the SDK schema, with `structuredContent: null` accepted. */
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

export const toolCallResultSchema = CallToolResultSchema.extend({
  structuredContent: z.record(z.string(), z.unknown()).nullish(),
});

export type ToolCallResult = z.output<typeof toolCallResultSchema>;
