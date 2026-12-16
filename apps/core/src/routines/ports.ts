// SPDX-License-Identifier: MIT
/** apps/core/src/routines/ports.ts — ports for the not-yet-ported observability: run scope and usage context of a routine run (B1-32). */

/** `run_scope("routine", …)` + `set_usage_context(source, user_id, origin_id)` of a routine run. */
export interface RoutineScope {
  /** `webhook` for a run fired by a webhook, `routine` otherwise (the "off hours" usage registry). */
  readonly source: "routine" | "webhook";
  readonly userId: number;
  readonly routineId: number;
  /** Synthetic run key (the `origin_id` and `chat_id` of the execution). */
  readonly chatId: string;
  readonly model: string;
}

/** End of a scope without error: run status read back from the database (`null` if not final) and the engine actually targeted. */
export interface RoutineOutcome {
  readonly status: string | null;
  readonly engine: string;
}

/** `fn` inside the scope; `outcome` (never throws) is read only after an error-free end. */
type RoutineScopePort = (
  p: RoutineScope,
  fn: () => Promise<void>,
  outcome: () => Promise<RoutineOutcome>,
) => Promise<void>;

let routineScope: RoutineScopePort | null = null;

export function installRoutineScope(f: RoutineScopePort | null): void {
  routineScope = f;
}

/** With no port (observability not wired), `fn` alone. */
export function withRoutineScope(
  p: RoutineScope,
  fn: () => Promise<void>,
  outcome: () => Promise<RoutineOutcome>,
): Promise<void> {
  return routineScope ? routineScope(p, fn, outcome) : fn();
}
