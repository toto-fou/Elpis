# Metrics engine

> Sources, providers and time series of the usage metrics. Token counting is in [token-counters.md](token-counters.md).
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

### Providers

`GET /api/admin/stats-dynamic` returns `layout` (ordered list of widgets) +
`data` (indexed by id); `?ids=a,b` recomputes only the requested widgets
(path of the "live" loop). The registry (`apps/core/src/observability/registre.ts`)
computes all widgets **in parallel**, with a bounded count.

**Observation window** (`scope_hours` = 24 / 168 / 720, i.e. 1 d / 7 d /
30 d): every widget whose value depends on a period reads it, through
`scopeHours()` / `scopeLabel()`. Instant gauges (RAM, disk,
database size, engine state, live load) ignore it, rightly so.

Three families in `apps/core/src/observability/providers/`: `engine.ts`
(adoption, performance, system), `usage.ts` (consumption, attribution, operations — reads
`usage_events` and `editor_routine_runs`), `outils.ts` (tools). Each `layout`
entry carries `default` (membership in the **curated set** shown by default, see
`DEFAULT_WIDGETS`) and `purge` (reset scope, see `purgeSpec`)
— so the UI never has to know the schema.

| Type | `data` format |
|---|---|
| `value` | `{"value": 42, "unit": "users", "color": "blue", "icon": "ph-users", "detail": "…"}` |
| `bar` / `line` / `doughnut` / `bar_stacked` | Chart.js format (`labels` + `datasets` + `meta`) |
| `table` | `{"columns": [{"key","label","align"}], "rows": [...]}` |

### Time series

`observability/series.ts` first builds **the calendar** of the window,
then pours the aggregates into it: a bucket without data is `0` and each label
carries its date (ISO); a window spanning midnight does not merge two
days, and quiet hours are zero instead of disappearing. Time zone:
`metrics.timezone` (empty = server), announced in `data.meta.timezone`.

The "business hours" range (`metrics.business_hours`, default 8 am–7 pm
Mon–Fri) separates what runs while someone is watching from what runs alone.

To add a widget: one more entry in one of the families of
`observability/providers/`, on the contract of `providers/base.ts`:

```ts
fournisseur({
  id: "mon_id",
  title: "Mon widget",
  type: "bar",        // value | line | bar | doughnut | bar_stacked | table
  width: "1/2",       // 1/4 | 1/2 | full
  getData: async (ctx, scope) => ({ labels: [], datasets: [] }),
});
```

A figure (`value`, a quarter of the width) is a `tile`: its icon and colour, and a `read` that
returns the value, its unit and what the state adds or replaces.
