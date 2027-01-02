// SPDX-License-Identifier: MIT
/** apps/core/src/memory/memory-tools.ts — what the `memory` tools publish to the model: text, hints and result; their arguments are described where they are read. */
import {
  boolean,
  integer,
  list,
  maybe,
  number,
  outcome,
  publishedTool,
  results,
  text,
} from "@elpis/mcp-tools";
import type { ToolFamily } from "@elpis/mcp-tools";
import { z } from "zod";

import { memoryArgumentsSchema, sessionSearchArgumentsSchema } from "./memory-arguments-schema";

const MEMORY: ToolFamily = {
  famille: "memory",
  category: { name: "memory", label: "Memory", icon: "ph-brain", color: "amber", hidden: true },
};

export const memoryTool = publishedTool({
  ...MEMORY,
  name: "memory",
  arguments: memoryArgumentsSchema,
  description: `Curate your long-term memory (persists across sessions).

Two stores: 'memory' (MEMORY.md — environment facts, project conventions,
techniques learned, work done) and 'user' (USER.md — who the user is: role,
preferences, durable habits).

Actions:
  • read    — open notes: \`target\` = ids, a folder, or words to look for; none:
              every title.
  • add     — append an entry (\`content\`). Idempotent for identical text.
  • replace — replace the entry targeted by \`target\` with \`content\`.
  • remove  — delete the entry targeted by \`target\`.
  • rewrite — replace the WHOLE store with \`content\` (entries separated by a
              --- line): one-call consolidation when the budget is full.

\`target\` = the [a1f4] id shown before each entry (in the memory block and in
result \`entries\`) — the safe form — or an exact excerpt of ONE entry
(case/whitespace tolerant).

Each store has a character LIMIT: exceeding it → ok=false with usage stats;
consolidate, then retry. On failure read \`error\` (code), \`message\` and \`fix\`
(the corrective move); \`entries\` lists the current ids and \`closest\` suggests
the likely target — never resend the same call unchanged. On success the
result is short: \`id\` of the entry written (use it to target that entry later
in this turn; other entries keep their ids) and \`usage\`. A success is final:
do not repeat it.`,
  hints: [],
  policy: {
    serial: true,
    replay_safe: false,
    confirm: { rule: "memory_skills", when: { action: ["remove", "replace", "rewrite"] } },
  },
  result: results(
    z.object({
      ok: outcome(true),
      action: text(),
      store: text(),
      id: text().default(""),
      op: text().default(""),
      usage: text().default(""),
      note: text().default(""),
    }).describe(`Result of a \`\`memory\`\` write, kept short: the other entries keep their id
and only the written one gets a new id, given here. \`\`op\`\` identifies the
write in the journal, where the interface reads its detail and undoes it.`),
    z.object({
      ok: boolean().default(true),
      action: maybe(text()),
      store: maybe(text()),
      error: maybe(text()),
      message: maybe(text()),
      fix: maybe(text()),
      closest: maybe(text()),
      chars: integer().default(0),
      limit: integer().default(0),
      usage_pct: number().default(0),
      n_entries: integer().default(0),
      entries: list(text()).optional(),
    }).describe(`Result of the \`\`memory\`\` tool. On a soft failure (ok=false), as in
\`\`ErrEnvelope\`\`: \`\`error\`\` = stable machine code, \`\`message\`\` = sentence,
\`\`fix\`\` = corrective action. \`\`entries\`\` is the compact mirror of the state:
one \`\`[id] (Nc) excerpt\`\` line per entry (the id is the safe target of
replace/remove).`),
  ),
});

export const sessionSearchTool = publishedTool({
  ...MEMORY,
  name: "session_search",
  arguments: sessionSearchArgumentsSchema,
  // eslint-disable-next-line elpis/english-server-message -- the marks the excerpts carry
  description: `Full-text search over your past sessions (messages and old tool outputs).

Two steps: (1) \`query\` → short excerpts around the matched words (marked « »),
each with its date, chat title, role and a \`ref\`; (2) \`ref\` → the full text of
that one passage. Use it to recover an old exchange missing from your curated
memory, or a tool output that was cleared from the context. Refine the
keywords rather than raising \`limit\`. Useless for content already in front of
you.`,
  hints: ["readOnly", "idempotent"],
  result: results(
    z.object({
      ok: boolean().default(true),
      query: text().default(""),
      matches: list(
        z.object({
          ref: integer().default(0),
          date: text().default(""),
          chat: text().default(""),
          role: text().default(""),
          excerpt: text().default(""),
        }).describe(`A passage found. Search by \`\`query\`\`: an excerpt around the words found.
Read by \`\`ref\`\`: the whole passage.`),
      ).optional(),
      count: integer().default(0),
      error: maybe(text()),
    }),
  ),
});
