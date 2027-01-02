# Chat turn flow

`POST /api/chat-saved-stream3` (`apps/core/src/chat/routes.ts`) generates a turn as an NDJSON stream. The route
only chains steps:

1. admission (`admettreTour` from `apps/core/src/turn/ouverture.ts`, helpers in `apps/core/src/turn/admission.ts`):
   409 if a manual compression or a generation is already running on the conversation, 503 `server_restarting`
   once the process waits for its last replies before it stops (`apps/core/src/ops/drain.ts`);
2. preparation (`apps/core/src/turn/preparation.ts`);
3. presence lock, database resync after a handover, lock reservation;
4. the turn (`apps/core/src/turn/execution.ts`), pumped by `apps/core/src/turn/evenements.ts`.

The background-task waker (`apps/core/src/jobs/service.ts`) also opens turns, through the same
`ouvrirTour`: wake message with role `user` (`origin: "job_wake"`), `data` built on the server side, resumable
run consumed without a client, at most `wake_concurrency` (1) at a time per account.

The other chat routes:

- `apps/core/src/chat/routes-controle.ts`: Stop, state, attaching to a run through
  `apps/core/src/turn/suivi-run.ts`;
- `apps/core/src/chat/routes-compression.ts`: manual compression;
- `apps/core/src/chat/routes-approval.ts`: the answer to an approval card, the end of an approval;
- `apps/core/src/chat/routes-chats.ts`: the saved chats.

## Invariants to keep in any rework

- **One turn at a time per conversation**: in-memory presence lock, a single main process
  (`apps/core/src/turn/etat.ts`). A compaction or a generation already running returns 409.
- **A page that is behind erases nothing**: a turn replaces the stored thread by the one of its page, so the page
  sends what it has read of the chat (`known_runs`) and the id it draws for its turn (`run_id`, carried by the
  question and its answer). `apps/core/src/turn/stale-page.ts` answers 409 `chat_changed`, before any write, when
  the stored thread holds a question the page does not know or an answer it has not read to its end: another tab,
  a connection cut during the answer. The page reads the thread again, and the message goes back to its input area.
- **Presence lock never lost**: any exception between taking it and opening the stream releases it. It is
  then reserved until the turn claims it, and a safety net releases it if nobody claims it. If lost, it
  would return 409 on this chat until restart.
- **MCP server addresses**: resolved on the server side at preparation, never taken from the client.
- **Cancellation**: through the turn's AbortSignal (Stop: flag, controller abandoned, engine session stopped),
  never through system events (verified by the tests). The partial is saved. The signal
  reaches the tool host (`notifications/cancelled`): the foreground shell command is killed there in the
  container (see "Subagents" in `docs/subagents.md`); a disconnected client whose run detaches
  abandons nothing. The page names the run it stops: asked while the turn is still being prepared, the
  stop ends it at its start instead of being taken for the one of an earlier turn.
- **Disconnected client**: the run detaches if it is resumable (`resumable`), if a tool has already run or if
  `llm.detach_run_on_disconnect` is active; otherwise it stops, saving the partial. A Stop always stops it.
  You re-attach with `GET /api/chat/{id}/run/events`, including after a restart
  (`apps/core/src/turn/journal-run.ts`).
- **Optimistic saving** on `updated_at` (`apps/core/src/turn/persistance.ts`): a conflict is reported, nothing
  is overwritten. Persistence precedes `kv_cache` and `final`.
- **Every page of the account is told**: `chat_run` (event stream of the application) says that a run starts and how
  it ends (`done`, `cancelled`, `error`), whatever opened it.
- **NDJSON stream types**: registry `packages/contracts/src/stream-events.gen.ts`.

## Event order of a turn

Order fixed by the `flux_route_outils_*` test scenarios of the `devs/main` branch, which also re-read
this block: each scenario must conform to it, step after step, with no going back. A line gives a step and its
types; `<boucle>` stands for the other loop events
(`LOOP_EVENTS` in the registry): a type named in the block is allowed only at its steps.

```ordre-du-flux
1 mode
2 queue_status
3 mode <boucle>
4 kv_cache error
5 final
```

1. **`mode`**: active MCP servers and/or "Images" (image tool active).
2. **Model state**: `queue_status` if the engine has to load the chosen model first (router inventory).
3. **Loop**: `mode` "Tools ready…", then the loop events (`tool_call`, `tool_result`, tokens,
   compression…).
4. **End of work**: `kv_cache` if context occupancy could be measured; `error` on failure.
5. **`final`**: answer, metrics and `persisted`, then end of stream.

What can be interleaved, and the variants:

- **`ping`**: at any time, when the stream is idle.
- **`title`**: once, after `mode` and before `final`, as soon as the model's title of a new chat arrives and
  is saved (not sent if the chat was renamed meanwhile or the stream already ended).
- **Model loading**: the watch (`evenements.ts`) republishes `queue_status` at each step, then sends `queue_cleared`
  once the load is over or cannot be followed, anywhere in the stream; the turn sends no `queue_cleared` itself and
  the client also clears the model state at the `final`.
- **Failure**: `error`, then a partial `final`.
- **Stop during generation**: no more events, except the partial `final` and a subagent's `task_step` `status=final`
  (terminal state of its row). The `tool_history_partial` snapshot returns, for the in-flight `task` call, the
  `task_cancelled` with its `task_id` rather than the sentinel (the tool puts it in the partial batch:
  `AppelIntegre.rendreSiAnnule`), without changing the order or types of events.
