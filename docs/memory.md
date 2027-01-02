# Long-term memory

> Long-term memory of the agents.
> Overview and cross-cutting parts: [architecture.md](architecture.md).

## Long-term memory

`apps/core/src/memory/` — a
`MarkdownStore` is a file view over a list
of **entries** separated by `§` (alone on its line). Two stores:
`MEMORY.md` (environment, decisions) and `USER.md` (profile). A project has its own
`MEMORY.md`, see [projects.md](projects.md).

- **Strict character limit**: an `add` that would exceed it returns an
  explicit error — **never** silent truncation. This is what forces
  the agent to consolidate. Defaults: 2200 chars (MEMORY) and 1375 chars (USER).
- **Targeting v2**: each entry has a **stable short id** derived from the content,
  shown as `[a1f4]` at the start. A target is resolved by id or by **normalized**
  substring (case/spaces/newlines tolerated); on failure, the result
  carries the closest candidate so the agent corrects itself on the next try.
  Ids are **never** persisted — recomputed on every read.
- `rewrite` accepts `---` or `§` as the entry separator. ⚠ It therefore re-splits
  a DOCUMENT: an entry containing a Markdown horizontal rule would be
  cut in two. Callers that already hold the entries one by one
  (`PUT /api/memory/state/{kind}`) go through **`setEntries(list)`**, same
  transaction and same safeguards, boundaries preserved.
- **Manual editing** (Settings › Memory, "Edit" button): curation
  remains the assistant's job, but a wrong entry must be fixable
  without erasing everything. It uses the same store (so the same lock
  and the same limit) and leaves a `source:"settings"` audit line — otherwise the
  log would suggest all the content comes from the assistant.
- **Dated notes**: the block given to the model shows the day each note was last
  written, and the short Git commit of the project folder then when there is one
  (`[a1f4] (2026-12-22, commit 1a2b3c4) …`). Both come from the write log
  (`.journal.jsonl`, `origins`), never from the text of the note: a note older than
  the log has no date.
- `elpis.verrou.v1.1` lock with timeout (`StoreBusyError` on contention).
- **Frozen for the conversation**: the memory block is taken on the first turn
  and replayed byte-identical in the system head (`meta_json.memory_snapshot`),
  so a memory write never invalidates the prompt prefix cache. A later change
  (by the agent, another conversation or Settings) is announced once as
  `<memory_update>` after the next question, stored with it and replayed; a
  compaction refreshes the block. The guidance of the chat's project is part of
  the same block, see [projects.md](projects.md) (`apps/core/src/turn/memoire-figee.ts`).
- **Host-owned** store, outside the sandbox.
- Per-user **opt-in** (`settings.memory_enabled`, default OFF); instance
  switch `memory.enabled`.
- **`session_search`** searches the full text of `session_messages` (FTS5, or the
  full-text search of PostgreSQL) — this is what makes
  pruning of tool outputs lossless.
