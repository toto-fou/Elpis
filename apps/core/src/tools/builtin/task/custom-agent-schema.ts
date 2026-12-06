// SPDX-License-Identifier: MIT
/** apps/core/src/tools/builtin/task/custom-agent-schema.ts — an entry of `custom_agents` as the account settings store it (a custom agent, or the override of a built-in), read entry by entry: an unreadable field takes its default, reported once a minute by its path, never its value. */
import { estDict, warnThrottled } from "@elpis/common";
import { z } from "zod";

import { MODES_REFLEXION } from "./reglages";
import type { ModeReflexion } from "./reglages";

const unsetWhenNull = (v: unknown): unknown => (v === null ? undefined : v);
const text = z.preprocess(unsetWhenNull, z.string({ error: "expected text" }).default(""));
/** Categories or server ids: read item by item by their own readers. */
const items = z.preprocess(
  unsetWhenNull,
  z.array(z.unknown(), { error: "expected a list" }).default(() => []),
);
const flag = (fallback: boolean) =>
  z.preprocess(unsetWhenNull, z.boolean({ error: "expected a boolean" }).default(fallback));
const isMode = (v: unknown): v is ModeReflexion => MODES_REFLEXION.some((m) => m === v);

const storedCustomAgentSchema = z.object({
  name: text,
  description: text,
  prompt: text,
  tool_categories: items,
  mcp_server_ids: items,
  /** A number or integer text, bounded by `normMaxIters`; absent follows the agent's default. */
  max_iters: z.preprocess(
    unsetWhenNull,
    z.union([z.number(), z.string()], { error: "expected a number or integer text" }).optional(),
  ),
  enabled: flag(true),
  /** The account's read-only box; `null` follows the administrator's default for the type. */
  read_only: z.preprocess(unsetWhenNull, z.boolean({ error: "expected a boolean" }).nullable().default(null)),
  /** The agent's thinking mode; `null` follows the administrator's default for the type. */
  thinking: z.preprocess(
    unsetWhenNull,
    z
      .custom<ModeReflexion>(isMode, { error: `expected one of ${MODES_REFLEXION.join(", ")}` })
      .nullable()
      .default(null),
  ),
  user_browser_session: flag(false),
});

/** A stored entry of `custom_agents`. */
export type StoredCustomAgent = z.output<typeof storedCustomAgentSchema>;

/** The stored entries one by one: an entry that is not an object is skipped, an unreadable field takes its default; each is reported once a minute. */
export function readCustomAgents(entries: readonly unknown[]): StoredCustomAgent[] {
  const out: StoredCustomAgent[] = [];
  entries.forEach((entry, i) => {
    if (!estDict(entry)) {
      warnThrottled(`[task_tool] custom_agents[${i}] skipped (expected an object)`, "skipped");
      return;
    }
    const input: Record<string, unknown> = {};
    for (const key of Object.keys(storedCustomAgentSchema.shape))
      if (Object.hasOwn(entry, key)) input[key] = entry[key];
    const first = storedCustomAgentSchema.safeParse(input);
    if (first.success) {
      out.push(first.data);
      return;
    }
    for (const issue of first.error.issues) {
      const key = issue.path[0];
      if (typeof key !== "string") continue;
      warnThrottled(`[task_tool] custom_agents[${i}].${key} unreadable (${issue.message})`, "default used");
      input[key] = undefined;
    }
    out.push(storedCustomAgentSchema.parse(input));
  });
  return out;
}
