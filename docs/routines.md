# Routines

> The scheduler and the execution of a routine.
> Overview and cross-cutting parts: [architecture.md](architecture.md).

## Routines: the scheduler

See [the diagram](#routine-execution). Additional notes:

| Setting | Default |
|---|---|
| `routines.slots_per_account` (console) | 5 simultaneous runs |
| `routines.wait_max_minutes` (console) | 15 min waiting for a slot |
| `TICK_SECONDS` | 60 |
| `HEARTBEAT_SECONDS` | 60 |
| `ORPHAN_STALE_AFTER_S` | 300 |
| `ROUTINES_RUN_MAX_ATTEMPTS` / `ROUTINES_RUN_RETRY_BACKOFF_S` | 2 / 3.0 s |
| `ROUTINES_CHAIN_MAX_DEPTH` | 5 |

- The scheduler (`apps/core/src/routines/scheduler.ts`) starts in
  main only, and acts only if it holds the leader lock
  (`routines/leader.ts`). It is **not** started in admin mode (the admin
  process would run users' LLM runs itself).
- **Watchdog**: `schedulerAlive()` detects a leader whose loop is dead
  but which keeps the lock.
- **Slots and queue**: an account runs at most `slots_per_account` runs at
  once. Past it, a scheduled, webhook or chained run is stored `waiting`
  and kept by the process that received it; it starts oldest first when
  a slot frees (a new run never passes a waiting one), or is `skipped`
  after `wait_max_minutes`. A manual run is refused at once. Both values,
  public webhooks and the tool categories denied to routines are set in the
  console (Routines page, `routines` section of config.json); who may have
  routines is a [right](configuration/rights.md).
- **Turning a routine off** (its switch, an update with `enabled: false`,
  or the console) stops its runs: waiting runs end `cancelled`, running
  runs are stopped as by their Stop button.
- A routine's **MCP snapshot** is stripped of every secret
  (`MCP_SECRET_KEYS`: `auth`, `authorization`, `headers`, `token`, `api_key`,
  `password`, `secret`, `secret_id`…) **before persistence**. At run time,
  `rehydrateMcpSecrets` rebuilds the full configuration from the user's
  settings and, for a `shared:<n>` id, from `resolveConfig`, reading each secret from the
  vault when its policy allows routines (a server whose secret is refused or unreadable is
  left out).
- **Skills** are snapshotted only by **id**: a skill update
  immediately benefits existing routines.

## Routine execution

```mermaid
sequenceDiagram
    participant T as Tick (60 s)
    participant K as leader (lock)
    participant S as scheduler
    participant D as Database
    participant R as runChatMultiMcp
    T->>K: take the elpis.verrou.v1.1 lock (re-probed at EVERY tick)
    K-->>S: leader? otherwise do nothing
    S->>D: listEnabledRoutines + cron evaluation (CURRENT minute only)
    S->>D: claimMinuteFire (anti double-fire at handoff)
    S->>D: admitOrQueueRun (write transaction — per-account slots and queue)
    S->>R: headless execution, priority="low"
    loop
        S->>D: heartbeatRun (60 s)
    end
    R-->>S: summary + files + tokens
    S->>D: markRunOk / markRunError
    S->>D: listChainedRoutines → triggers downstream routines
```

- **Skip catch-up**: only the current minute is evaluated — a leader that
  takes over after an outage does not replay the missed hours.
- **Atomic admission** in a write transaction: correct even
  mixed with "run-now" launched from the interface.
- **Reconciliation**: a run whose heartbeat has been frozen > 5 min is marked
  orphaned.
- **Bounded retry**: an exception escaping the loop is almost always an **early**
  failure (engine unreachable) before any side effect —
  so a retry is safe. A cancellation is **never** retried.
- **Chaining**: bounded depth (`ROUTINES_CHAIN_MAX_DEPTH`, 5) to
  break cycles.
- **Drain on shutdown**: the scheduler cancels and waits for its runs
  (`drain()`, `apps/core/src/routines/scheduler.ts`) **before** closing
  the MCP pool and the LLM client.

[↑ Contents](architecture.md#contents)
