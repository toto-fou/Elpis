// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/page-state.ts — what the panel says beside a page, read from the overview: in trouble, to check or off. */
import type { Overview } from "@elpis/contracts";

export interface PageSignal {
  readonly state: "down" | "warn" | "off";
  /** What is wrong, one sentence per alert; empty when the page is only off. */
  readonly detail: string;
}

const LEVELS = { danger: "down", warn: "warn", info: null } as const;

/** Signal of each page: the worst of its alerts, else "off" when none of its services runs. */
export function pageSignals(
  view: Pick<Overview, "alerts" | "services"> | null,
): ReadonlyMap<string, PageSignal> {
  const signals = new Map<string, PageSignal>();
  if (!view) return signals;
  const running = new Set(view.services.filter((s) => s.state !== "off").map((s) => s.page));
  for (const { page } of view.services)
    if (!running.has(page)) signals.set(page, { state: "off", detail: "" });
  for (const { id, page, level, title, detail } of view.alerts) {
    const state = LEVELS[level];
    if (!page || state === null) continue;
    const former = signals.get(page);
    signals.set(page, {
      state: former?.state === "down" ? "down" : state,
      // The alert of a service bears the name of its page, except those of the engines.
      detail: [former?.detail, id.startsWith("svc-") && page !== "inference" ? detail : title]
        .filter(Boolean)
        .join(", "),
    });
  }
  return signals;
}
