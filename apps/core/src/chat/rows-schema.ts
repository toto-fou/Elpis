// SPDX-License-Identifier: MIT
/** apps/core/src/chat/rows-schema.ts — what a row of `chats` holds on either engine and the keys of `meta_json` the store reads for meaning; writers keep rewriting the raw decoded meta. */
import { estDict, warnThrottled } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { approvalChatModeSchema } from "@elpis/contracts";
import type { Ligne } from "@elpis/db";
import { z } from "zod";

/** A chat row whose id, instant or history column cannot be read; names the column, never its content. */
export class StoredChatUnreadable extends Error {
  readonly column: string;

  constructor(column: string) {
    super(`[chats] chats.${column} cannot be read`);
    this.name = "StoredChatUnreadable";
    this.column = column;
  }
}

const text = z.string({ error: "expected text" });
const instant = z
  .number({ error: "expected a number" })
  .refine(Number.isFinite, { error: "expected a finite number" });
/** `archived` is an integer column: set when it is not 0. */
const archivedFlag = z.number({ error: "expected an integer" }).transform((n) => n !== 0);

const summaryColumns = z.object({
  id: text,
  title: text,
  updated_at: instant,
  archived: archivedFlag,
  /** Random id of the project. */
  project_id: text.nullable(),
});
const chatColumns = summaryColumns.extend({ messages_json: text, meta_json: text });

/** Columns without which the row means nothing: the id, the instant the optimistic write compares, the history. */
const REQUIRED: ReadonlySet<string> = new Set(["id", "updated_at", "messages_json"]);
const COLUMN_DEFAULTS: Readonly<Record<string, unknown>> = {
  title: "",
  archived: 0,
  meta_json: "",
  project_id: null,
};

/** A row of the conversation lists. */
export type ChatSummaryRow = z.output<typeof summaryColumns>;
/** A whole chat row, `meta_json` and `messages_json` still as stored text. */
type ChatRow = z.output<typeof chatColumns>;

function parseColumns<S extends z.ZodObject>(schema: S, row: Ligne): z.output<S> {
  const input: Record<string, unknown> = { ...row };
  const first = schema.safeParse(input);
  if (first.success) return first.data;
  for (const issue of first.error.issues) {
    const column = issue.path[0];
    if (typeof column !== "string") continue;
    if (REQUIRED.has(column)) throw new StoredChatUnreadable(column);
    warnThrottled(`[chats] chats.${column} unreadable (${issue.message})`, "default used");
    input[column] = COLUMN_DEFAULTS[column];
  }
  const second = schema.safeParse(input);
  if (second.success) return second.data;
  throw new StoredChatUnreadable(String(second.error.issues[0]?.path[0] ?? ""));
}

export function parseChatSummaryRow(row: Ligne): ChatSummaryRow {
  return parseColumns(summaryColumns, row);
}

export function parseChatRow(row: Ligne): ChatRow {
  return parseColumns(chatColumns, row);
}

/** `null` reads as unset: the key takes its default, without a trace. */
const unsetWhenNull = (v: unknown): unknown => (v === null ? undefined : v);
/** A list read for what it holds, kept as stored (its items belong to their readers). */
const list = z.custom<unknown[]>((v) => Array.isArray(v), { error: "expected a list" });
const object = z.custom<Dict>((v) => estDict(v), { error: "expected an object" });

/** Plan mode makes the turn read-only: `true`/`1` set it, `false`/`0`/`null`/absent clear it, anything else sets it. */
const PLAN_MODE = z.union([z.boolean(), z.literal([0, 1]).transform((n) => n === 1)], {
  error: "expected a boolean",
});

/** Memory block frozen in the system head of a conversation: its text, the compaction round it was taken at, the fingerprint of the memory last shown to the model. */
const memorySnapshotSchema = z.object({
  text,
  round: z.number({ error: "expected an integer" }).int().nonnegative(),
  seen: text,
  /** Rank of the question that carries the last announcement. */
  rank: z.number({ error: "expected an integer" }).int().nonnegative().optional(),
  /** Project whose memory was shown; absent: none. */
  project: z.number({ error: "expected an integer" }).int().optional(),
});

/** The frozen memory of a conversation (`meta_json.memory_snapshot`). */
export type MemorySnapshot = z.output<typeof memorySnapshotSchema>;

const metaSchema = z.object({
  tools: z.preprocess(unsetWhenNull, list.nullable().default(null)),
  plan_mode: z.preprocess(unsetWhenNull, PLAN_MODE.default(false)),
  todos: z.preprocess(
    unsetWhenNull,
    list.default(() => []),
  ),
  ctx_pruned_keys: z.preprocess(
    unsetWhenNull,
    list.default(() => []),
  ),
  ctx_usage: z.preprocess(unsetWhenNull, object.nullable().default(null)),
  /** What the cards allowed for the rest of the chat, as the keys they showed (`approval_request.reasons`). */
  approval_grants: z.preprocess(
    unsetWhenNull,
    z.array(z.string()).default(() => []),
  ),
  /** Approval mode chosen for the chat; absent: the account's default. */
  approval_mode: z.preprocess(unsetWhenNull, approvalChatModeSchema.optional()),
  llm_user_suffixes: z.preprocess(
    unsetWhenNull,
    object.default(() => ({})),
  ),
  secrets: z.preprocess(unsetWhenNull, list.optional()),
  memory_snapshot: z.preprocess(unsetWhenNull, memorySnapshotSchema.nullable().default(null)),
  /** Date written in the system head, kept for the whole conversation. */
  head_date: z.preprocess(unsetWhenNull, text.nullable().default(null)),
});

/** A todo item as `setChatTodos` writes it; a status or priority left out reads as empty. */
const storedTodoSchema = z.object({ content: text, status: text.default(""), priority: text.default("") });

/** A todo item of a chat. */
export type StoredTodo = z.output<typeof storedTodoSchema>;

/** The stored todo list read item by item: an item that is not a written todo is skipped and reported once a minute, never its value. */
export function readStoredTodos(items: readonly unknown[]): StoredTodo[] {
  const out: StoredTodo[] = [];
  for (const item of items) {
    const r = storedTodoSchema.safeParse(item);
    if (r.success) out.push(r.data);
    else
      warnThrottled(
        `[chats] meta_json.todos item unreadable (${r.error.issues[0]?.message ?? ""})`,
        "skipped",
      );
  }
  return out;
}

/** The keys of `meta_json` a chat is read with. */
type ChatMeta = z.output<typeof metaSchema>;

/** Value an unreadable key takes when it differs from its default: plan mode fails closed (read-only). */
const RESTRICTIVE: Readonly<Record<string, unknown>> = { plan_mode: true };

/** The keys of a decoded `meta_json` read for meaning; an unreadable key takes its default (plan mode: set) and is reported once a minute with its reason, never its value. */
export function parseChatMeta(meta: Dict): ChatMeta {
  const input: Record<string, unknown> = {};
  for (const key of Object.keys(metaSchema.shape)) if (Object.hasOwn(meta, key)) input[key] = meta[key];
  const first = metaSchema.safeParse(input);
  if (first.success) return first.data;
  for (const issue of first.error.issues) {
    const key = issue.path[0];
    if (typeof key !== "string") continue;
    warnThrottled(`[chats] meta_json.${key} unreadable (${issue.message})`, "default used");
    input[key] = Object.hasOwn(RESTRICTIVE, key) ? RESTRICTIVE[key] : undefined;
  }
  return metaSchema.parse(input);
}
