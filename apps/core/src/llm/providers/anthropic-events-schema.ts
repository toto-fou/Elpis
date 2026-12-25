// SPDX-License-Identifier: MIT
/** apps/core/src/llm/providers/anthropic-events-schema.ts — Anthropic Messages stream events: the fields the reader uses, parsed once per decoded `data:` value. */
import { warnThrottled } from "@elpis/common";
import { z } from "zod";

import { journal } from "../../journal";
import { ProviderEventError } from "../reprises";
import { issuePath, nullishCount, nullishText } from "./schema-parts";

const log = journal("anthropic");

/** Absent: block 0, a stream without block indexes being a single block; present, a safe integer ≥ 0. */
const index = z.int().nonnegative().default(0);

/** Token counts of one event; a count left out or `null` is not reported by that event. */
const anthropicUsageSchema = z.object({
  input_tokens: nullishCount,
  output_tokens: nullishCount,
  cache_read_input_tokens: nullishCount,
  cache_creation_input_tokens: nullishCount,
});
export type AnthropicUsage = z.infer<typeof anthropicUsageSchema>;

/** Any type this reader does not use (the API adds some) becomes `other`; a malformed known type never lands here. */
function otherType(known: ReadonlySet<string>) {
  return z
    .object({ type: z.unknown().optional() })
    .refine((v) => typeof v.type !== "string" || !known.has(v.type))
    .transform((v) => ({ type: "other" as const, name: typeof v.type === "string" ? v.type : "" }));
}

function typesOf(union: {
  readonly options: readonly { readonly shape: { readonly type: z.ZodLiteral<string> } }[];
}) {
  return new Set(union.options.map((o) => o.shape.type.value));
}

const knownBlocks = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text") }),
  z.object({ type: z.literal("tool_use"), id: nullishText, name: nullishText }),
  z.object({ type: z.literal("thinking"), thinking: nullishText, signature: nullishText }),
]);

/** Sent back to the API as received: the decoded object itself, never a parsed copy. */
export type RedactedThinkingBlock = Readonly<Record<string, unknown>> & {
  readonly type: "redacted_thinking";
};

function isRedactedThinking(v: unknown): v is RedactedThinkingBlock {
  return (
    typeof v === "object" &&
    v !== null &&
    !Array.isArray(v) &&
    Object.hasOwn(v, "type") &&
    "type" in v &&
    v.type === "redacted_thinking"
  );
}

const contentBlock = z.union([
  knownBlocks,
  z.custom<RedactedThinkingBlock>(isRedactedThinking),
  otherType(new Set([...typesOf(knownBlocks), "redacted_thinking"])),
]);

const knownDeltas = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text_delta"), text: nullishText }),
  z.object({ type: z.literal("thinking_delta"), thinking: nullishText }),
  z.object({ type: z.literal("signature_delta"), signature: nullishText }),
  z.object({ type: z.literal("input_json_delta"), partial_json: nullishText }),
]);

/** Status name and text of an error event, whatever its `error` holds: the event always ends the turn as the provider said. */
function streamErrorDetail(error: unknown): { readonly type: string; readonly message: string } {
  const fields = typeof error === "object" && error !== null && !Array.isArray(error) ? error : null;
  const type = fields !== null && "type" in fields && typeof fields.type === "string" ? fields.type : "";
  let message = typeof error === "string" ? error : "";
  if (fields !== null && "message" in fields && typeof fields.message === "string") message = fields.message;
  return { type, message: message || JSON.stringify(error ?? {}) };
}

const knownEvents = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("message_start"),
    message: z
      .object({
        model: nullishText,
        usage: z.unknown().optional(),
        // Informational: thinking blocks the API left out of the prompt.
        input_transformations: z
          .array(z.object({ reason: nullishText }))
          .nullish()
          .catch(null),
      })
      .nullish(),
  }),
  z.object({ type: z.literal("content_block_start"), index, content_block: contentBlock.nullish() }),
  z.object({
    type: z.literal("content_block_delta"),
    index,
    delta: z.union([knownDeltas, otherType(typesOf(knownDeltas))]).nullish(),
  }),
  z.object({ type: z.literal("content_block_stop"), index }),
  z.object({
    type: z.literal("message_delta"),
    delta: z
      .object({
        stop_reason: nullishText,
        // Informational, absent or partial on some refusals: never fails the event.
        stop_details: z.object({ category: nullishText, explanation: nullishText }).nullish().catch(null),
      })
      .nullish(),
    usage: z.unknown().optional(),
  }),
  z.object({ type: z.literal("message_stop") }),
  z.object({ type: z.literal("ping") }),
  z.object({ type: z.literal("error"), error: z.unknown().optional().transform(streamErrorDetail) }),
]);

const KNOWN_EVENTS = typesOf(knownEvents);

/** Every event the reader meets; `usage` stays opaque here and is read by `readAnthropicUsage`. */
const anthropicEventSchema = z.union([knownEvents, otherType(KNOWN_EVENTS)]);
export type AnthropicEvent = z.infer<typeof anthropicEventSchema>;

/** One decoded `data:` value as an event; a malformed one throws, naming its type and the path, never a value. */
export function parseAnthropicEvent(raw: unknown): AnthropicEvent {
  const parsed = anthropicEventSchema.safeParse(raw);
  if (parsed.success) return parsed.data;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    throw new ProviderEventError("Anthropic stream event is not a JSON object");
  const type = "type" in raw && typeof raw.type === "string" && KNOWN_EVENTS.has(raw.type) ? raw.type : "";
  const at = issuePath(parsed.error.issues);
  throw new ProviderEventError(`Anthropic stream event ${type} is malformed${at ? ` at ${at}` : ""}`);
}

/** The usage an event reported, `undefined` if none; a report that does not parse is ignored with a warning: the answer stands without it. */
export function readAnthropicUsage(raw: unknown, eventType: string): AnthropicUsage | undefined {
  if (raw === undefined || raw === null) return undefined;
  const parsed = anthropicUsageSchema.safeParse(raw);
  if (parsed.success) return parsed.data;
  const at = issuePath(parsed.error.issues);
  warnThrottled(
    "[llm] anthropic usage report ignored",
    new ProviderEventError(`${eventType} usage${at ? ` at ${at}` : ""} is not a token report`),
    log,
  );
  return undefined;
}
