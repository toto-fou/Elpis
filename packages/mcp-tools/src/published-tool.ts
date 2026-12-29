// SPDX-License-Identifier: MIT
/** packages/mcp-tools/src/published-tool.ts — one definition per tool: the text and hints the model reads, the schema that reads its arguments, the shape of its result; `servedTool` adds the handler. */
import type { Dict } from "@elpis/common";
import { z } from "zod";

import { published, publishedSchema } from "./published-schema";
import type { TypedToolDefinition } from "./serveur";
import { boolean, text } from "./tool-arguments-schema";
import type { ArgumentSchema, ToolArgumentsSchema } from "./tool-arguments-schema";

/** A value that may be left out or `null` (both read as `null`). */
export function maybe<T>(schema: ArgumentSchema<T>, description?: string): ArgumentSchema<T | null> {
  const nullable = schema.nullable().default(null);
  return description === undefined ? nullable : nullable.describe(description);
}

/** The `ok` field of a result that always succeeds, or always fails. */
export const outcome = (ok: boolean) => published({ const: ok, default: ok, type: "boolean" }, boolean());

/** One shape of a successful result: `ok`, then `fields`; other keys are allowed. */
export const success = (description: string, fields: z.ZodRawShape) =>
  z.looseObject({ ok: outcome(true), ...fields }).describe(description);

const FAILURE = publishedSchema(
  z.looseObject({
    ok: outcome(false),
    error: text().describe("Stable machine code (e.g. 'not_found', 'too_large')."),
    message: maybe(text(), "Human-readable error message."),
    fix: maybe(text(), "Suggested recovery action."),
    next_action: maybe(text(), "Concrete next tool/arg to try."),
    retryable: maybe(boolean(), "True iff a retry might succeed (transient error)."),
  }).describe(`Typed shape of the error envelope produced by \`\`_toolkit.err()\`\`.

Mirrors the error contract the chat frontend parses :
  * \`\`ok\`\` is the discriminator (False = failure),
  * \`\`error\`\` is a stable machine code (snake_case),
  * \`\`message\`\` is the human-readable text,
  * \`\`fix\`\` is an optional hint how to recover.

Tools declare their return type as \`\`Union[<SuccessModel>,
ErrEnvelope]\`\` so FastMCP generates a discriminated union schema
the LLM can pattern-match on the \`\`ok\`\` field. The runtime
wire format is unchanged — both branches serialise to the same
JSON dict the frontend already reads.

\`\`extra='allow'\`\` because \`\`err()\`\` lets each call site attach
context (\`\`cmd\`\`, \`\`path\`\`, \`\`expected\`\`, \`\`actual\`\`, …) — these
are kept for the LLM but aren't part of the strict schema.`),
);

/** The published result of a tool: one of `models`, or the error envelope of `err()`. */
export const results = (...models: readonly z.core.$ZodType[]): Dict => ({
  properties: { result: { anyOf: [...models.map(publishedSchema), FAILURE] } },
  required: ["result"],
  type: "object",
  "x-fastmcp-wrap-result": true,
});

/** A tool family: its name on the server and the category the interface shows. */
export interface ToolFamily {
  readonly famille: string;
  readonly category: Dict;
}

const HINTS = ["readOnly", "destructive", "idempotent", "openWorld"] as const;

/** What a tool publishes, before its handler. */
export interface PublishedTool<S extends ToolArgumentsSchema> extends ToolFamily {
  readonly name: string;
  readonly arguments: S;
  /** The text the model reads: what the tool does, which arguments each action uses. */
  readonly description: string;
  /** The hints that hold; the others are published as false. */
  readonly hints: readonly (typeof HINTS)[number][];
  /** How the agent loop treats a call (`_meta.policy`). */
  readonly policy?: Dict;
  readonly result: Dict;
}

/** What a tool publishes, its argument schema kept typed for the handler. */
export const publishedTool = <S extends ToolArgumentsSchema>(tool: PublishedTool<S>): PublishedTool<S> =>
  tool;

const titleOf = (name: string): string =>
  name.replace(/_/gu, " ").replace(/\p{L}+/gu, (word) => word.charAt(0).toUpperCase() + word.slice(1));

/** `tool` with its handler, as the server registers it; its `tools/list` entry is built here. */
export function servedTool<S extends ToolArgumentsSchema>(
  tool: PublishedTool<S>,
  traiter: TypedToolDefinition<S>["traiter"],
): TypedToolDefinition<S> {
  const { famille, category, name, description, hints, policy, result } = tool;
  return {
    nom: name,
    famille,
    definition: {
      name,
      title: titleOf(name),
      description,
      inputSchema: publishedSchema(tool.arguments),
      outputSchema: result,
      annotations: Object.fromEntries(HINTS.map((hint) => [`${hint}Hint`, hints.includes(hint)])),
      _meta: { category, ...(policy ? { policy } : {}), fastmcp: { tags: [category["name"]] } },
    },
    arguments: tool.arguments,
    traiter,
  };
}
