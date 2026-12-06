// SPDX-License-Identifier: MIT
/** apps/core/src/llm/scheduler/etat.ts — the chat's model state (`queue_status`), read from the router inventory. */

/** Load time the chat announces for a model, in ms. */
export const DEFAULT_ESTIMATE_MS = 15_000;

export type QueueStatus =
  | { kind: "ready" }
  | {
      kind: "loading";
      model: string;
      loaded: string | null;
      position: number;
      active: number;
      est_ms: number;
    };

/** The router inventory (model → status), else the model the engine probe saw loaded. */
type EntreeEtat = {
  model: string;
  statuts: ReadonlyMap<string, string> | null;
  chargeConnu: string | null;
};

/** `loading` when the router has no model loaded, or another model than `model`; else `ready`. */
export function construireEtat(e: EntreeEtat): QueueStatus {
  const charges = e.statuts?.size ? [...e.statuts].filter(([, s]) => s === "loaded").map(([m]) => m) : null;
  const loaded = !charges ? e.chargeConnu : charges.includes(e.model) ? e.model : (charges[0] ?? null);
  if (charges?.length !== 0 && !(loaded && loaded !== e.model)) return { kind: "ready" };
  return {
    kind: "loading",
    model: e.model,
    loaded: loaded || null,
    position: 1,
    active: 1,
    est_ms: DEFAULT_ESTIMATE_MS,
  };
}
