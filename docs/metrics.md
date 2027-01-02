# Metrics engine

> Sources and measures of the usage metrics. Token counting is in [token-counters.md](token-counters.md).
> Overview and cross-cutting parts: [architecture.md](architecture.md).

## Metrics engine

### Two sources, two roles

| Table | What it answers | Written by |
|---|---|---|
| **`usage_events`** | "Who consumed what, when, through which path?" — **one row per LLM turn**, ACTUAL backend usage, with `user_id`, `source`, `model`, `status` | `recordTurnUsage()` (`apps/core/src/observability/usage-contexte.ts`), called **in the LLM loop** |
| `metric_events` | Non-LLM counters: sign-ins, sandbox writes, latency, throughput, `proc_*` | `logMetric()` (`observability/metriques-evenements.ts`) |

**Why this split.** Consumption is measured in the LLM loop, not by its caller: a
turn with tools is counted once, and routines, webhooks and subagents, which never
go through the chat route, are counted too.

**The loop measures, the caller names itself**
through a `usageScope(...)` (async context, same idiom as `LlmTarget`).
A path that forgets to name itself is not lost — it shows up as
`source="unknown"`.

```ts
await usageScope("routine", { userId: uid, originId: runKey }, async () => {
  // every LLM call under this block is recorded once, attributed
});
```

### Measures

`observability/measures.ts` holds every figure of the Activity pages. A measure is a name
(`METRICS_MEASURES`, `packages/contracts/src/rest/admin-metrics.ts`), the table it is read
from and a function of the rows read. A table is read once per request, grouped by hour, and
all the measures that need it share the rows. To add one: its name, its entry in `MEASURES`,
then its row in `apps/frontend/src/features/admin/measures.ts`, which puts it in
**Explore**; the other views are in `metrics-views.ts`.

| Route (staff) | Answer |
|---|---|
| `GET /api/admin/metrics/series?days=7&step=day&measures=tokens,replies` | each measure over the period, and in each of its slots; `compare=tokens` adds those of the period before |
| `GET /api/admin/metrics/split?days=7&step=day&measures=tokens&split=user` | the measures by account, origin, model or tool, the largest first; `keys` names those to give whatever their place, `slots=1` adds their slots and keeps to 20 names, `others` gathers the rest |
| `GET /api/admin/metrics/durations?days=7&step=day` | the replies counted by stretch of duration, and at most 900 runs drawn evenly, with their context and duration |
| `GET /api/admin/metrics/live` | the last ten minutes, read every 5 s: machine, chat process, runs in progress |
| `GET /api/admin/runs?days=1&q=&outcome=failed&sort=duration` | the runs of the period; `q` is looked for in the account, the model, the engine and the id, the whole id of a run finding it in every period, and `origins` adds those of the origins named |
| `GET /api/admin/tool-failures?days=1&tool=` | the latest failures of a tool, and the tools of the failures whose account, message or run match `q`, or whose cause is one of `causes` |
| `GET /api/admin/folders` | the space each folder of the application takes, measured by `du` in the background and kept 10 min |
| `POST /api/admin/metrics/purge` (administrator) | the rows of the tables named, counted (`dry_run`, the default) or deleted |

- **Period** (`observability/period.ts`): `days` of them (1 to 366), the last one `ago` days
  before today, cut by `step`: `hour`, `day` or `week`, the first week being cut to the
  period. Slots follow the clock of `METRICS_TIMEZONE`, or of the server when it is empty: the
  hour skipped in spring stays empty, the hour repeated in autumn holds both passes.
- **Filters**: `user`, `origin`, `model` and `tool`, all at once. A measure one of them means
  nothing for answers `null`.
- **Replies**: one stopped by the user or by the tool limit is counted apart, not as a
  failure. Durations are those of the turns that ended well, titles and compactions apart.
- **Off hours**: the tokens used outside `metrics.business_hours` (8 am to 7 pm, Monday to
  Friday unless set), what runs while nobody is watching.
- **Tool calls**: `call_duration` is the average of the calls that succeeded, `call_time` the
  time spent in the tool, failures included; the filter by origin or model goes through the run
  that made the call.
- **Gauges** come from the samples kept every 5 min (`proc_sample`): the average for
  the processor and the memory of the machine, the highest value for the others. The console
  adds the machine, the size of the database, the active chats and the messages kept.
- **Live** figures are held in memory by each process (`observability/live.ts`,
  `executions/live.ts`) and start again from nothing after a restart. The console reads those
  of the chat process at `GET /api/internal/live`.

An answer is kept 10 s for a day, 30 s for a week, 60 s for a month and 5 min for a longer
or a past period; a purge of the metrics forgets them.

### Tool failure causes

Each row of `tool_call_metrics` carries the `cause` of a failed call and the
`error_code` the tool returned, set when the loop records the call
(`apps/core/src/loop/failure-cause.ts`). The cause is read from the call status,
from the branch that produced the result and from the structured code of the
result (`code`, or an `error` that is itself a snake_case code, or the first
failed step of a batch), never from free text:

| `cause` | Meaning | Examples |
|---|---|---|
| `invalid` | the model asked for something impossible | `element_not_found`, `path_outside_sandbox`, `old_str_ambiguous`, arguments refused before the call |
| `rule` | a guard refused | `protected_branch`, `clone_url_blocked`, `secrets_detected`, `over_limit` |
| `unavailable` | what the tool depends on did not answer | `sandbox_unavailable`, `browser_error`, MCP transport interrupted |
| `timeout` | delay exceeded | status `timeout`, `eval_timeout`, a wait that timed out |
| `internal` | the tool threw | an exception caught by the loop, `internal_error` |
| `unknown` | no recognisable code | free-text errors, generic `*_failed` codes |

A command the tool ran that exits with a non-zero code is not a failure of
the tool: its `cause` stays empty and it counts apart (`exit_code`), also when
the tool reports it with a generic code. A call cancelled by the user or by the
parent agent (`*_cancelled`) is a stop, not a failure: its `cause` stays empty
too.
