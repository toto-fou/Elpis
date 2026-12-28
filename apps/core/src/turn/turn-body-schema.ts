// SPDX-License-Identifier: MIT
/** apps/core/src/turn/turn-body-schema.ts — the request body of a chat turn (MESSAGE): flags, chat id and message list refused when malformed, the engine choice read with a traced fallback, lists and options handed to their own readers. */
import { estDict, HttpError, integerFromText, trimWhiteSpace, warnThrottled } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { z } from "zod";

/** A switch of the turn: a JSON boolean, absent or null meaning off. */
const flag = (name: string) =>
  z
    .boolean({ error: `${name} must be a boolean` })
    .nullish()
    .transform((v) => v === true);

/** A list whose items its reader takes one by one; any other value is no list. */
const looseList = z
  .unknown()
  .optional()
  .transform((v): unknown[] => (Array.isArray(v) ? v : []));

/** The connector the turn asks for: a safe integer or integer text; null, false, "", 0 and "0" ask for none; any other form gives the default engine, traced once a minute per form. */
function connectorIdOf(v: unknown): number | null {
  if (v === null || v === undefined || v === false || v === "") return null;
  const n =
    typeof v === "number"
      ? Number.isSafeInteger(v)
        ? v
        : undefined
      : typeof v === "string"
        ? integerFromText(v)
        : undefined;
  if (n === undefined) {
    warnThrottled(`[chat.connector] connector_id unreadable (${typeof v}): default engine`, "default used");
    return null;
  }
  return n === 0 ? null : n;
}

const turnBodySchema = z.object({
  chat_id: z
    .string({ error: "chat_id must be text" })
    .nullish()
    .transform((v) => trimWhiteSpace(v ?? "")),
  messages: z
    .array(z.unknown(), { error: "messages must be a list" })
    .nullish()
    .transform((v) => v ?? []),
  active_mcp_servers: looseList,
  excluded_tools: looseList,
  pinned_skills: looseList,
  model: z
    .unknown()
    .optional()
    .transform((v) => (typeof v === "string" ? v : null)),
  connector_id: z.unknown().optional().transform(connectorIdOf),
  thinking_mode: flag("thinking_mode"),
  is_continue: flag("is_continue"),
  resumable: flag("resumable"),
  /** Id the page draws for the turn, the same when it sends it again. */
  run_id: z
    .string({ error: "run_id must be text" })
    .regex(/^[0-9a-f]{16}$/, { error: "run_id must be 16 hexadecimal digits" })
    .nullish(),
  /** Runs the page holds, `true` once it has the end of the answer; absent for a client that does not say. */
  known_runs: z
    .record(z.string(), z.boolean(), { error: "known_runs must map run ids to booleans" })
    .nullish(),
  sampling_override: z
    .unknown()
    .optional()
    .transform((v): Dict | null => (estDict(v) ? v : null)),
  secrets: z.unknown().optional(),
});

export type TurnBody = z.output<typeof turnBodySchema>;

/** The turn body read once; the first malformed field is a 400 with its message. */
export function parseTurnBody(raw: Dict): TurnBody {
  const r = turnBodySchema.safeParse(raw);
  if (r.success) return r.data;
  throw new HttpError(400, r.error.issues[0]?.message ?? "unreadable turn body");
}
