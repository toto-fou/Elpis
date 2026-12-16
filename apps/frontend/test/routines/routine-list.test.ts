// SPDX-License-Identifier: MIT
/** apps/frontend/test/routines/routine-list.test.ts — routine cards: spinner only on the first load, state and actions per card, last result. */
import { nextTick } from "vue";
import { afterEach, describe, expect, it } from "vitest";

import RoutineList from "../../src/components/routines/RoutineList.vue";
import { ROUTINES_KEY } from "../../src/features/routines/domain";
import { appelsDe, demonter, etat, monter } from "../chat/page/montage";

afterEach(demonter);

const card = {
  id: 3,
  name: "Watch",
  enabled: true,
  cron_expr: "0 9 * * *",
  model: null,
  mcp_snapshot: [],
  webhook_enabled: false,
  trigger_after_id: null,
  running_count: 1,
  waiting_count: 0,
  last_run: null,
};

function state(routines: unknown[], extra: Record<string, unknown> = {}) {
  return etat({
    routinesLoading: false,
    routinesError: "",
    routinesBusy: false,
    routines,
    sortedRoutines: routines,
    sortModes: [{ id: "next", label: "routines:sort.next" }],
    sortMode: "next",
    waitingSoon: new Map(),
    mcpUserCategories: [],
    cronReadable: (expr: string) => expr,
    mcpSummary: () => [],
    nextRunOf: () => null,
    ...extra,
  });
}

describe("routine cards", () => {
  it("shows the spinner only without cards; a reload keeps them", async () => {
    const rt = state([], { routinesLoading: true });
    const host = monter(RoutineList, [[ROUTINES_KEY, rt]]);
    expect(host.querySelector(".ph-spinner")).not.toBeNull();
    rt["routines"] = [card];
    rt["sortedRoutines"] = [card];
    await nextTick();
    expect(host.querySelector(".ph-spinner")).toBeNull();
    expect(host.querySelectorAll("[data-routine-card]")).toHaveLength(1);
    expect(host.textContent).toContain("Watch");
  });

  it("gives each card its state, an on/off switch and edit", async () => {
    const paused = { ...card, id: 4, name: "Night", enabled: false, running_count: 0 };
    const rt = state([card, paused]);
    const host = monter(RoutineList, [[ROUTINES_KEY, rt]]);
    await nextTick();
    const [first, second] = [...host.querySelectorAll<HTMLElement>("[data-routine-card]")];
    expect(first?.textContent).toContain("en cours");
    expect(second?.textContent).toContain("En pause");
    const power = second?.querySelector<HTMLButtonElement>("[data-card-action=enabled]");
    expect(power?.getAttribute("aria-pressed")).toBe("false");
    expect(second?.querySelector<HTMLButtonElement>("[data-card-action=run]")?.disabled).toBe(true);
    power?.click();
    second?.querySelector<HTMLButtonElement>("[data-card-action=edit]")?.click();
    expect(appelsDe("toggleRoutineEnabled")).toEqual([[paused]]);
    expect(appelsDe("openRoutine")).toEqual([[paused]]);
  });

  it("offers the last result only once the routine has run", async () => {
    const ran = {
      ...card,
      id: 5,
      name: "Daily",
      running_count: 0,
      last_run: { status: "ok", started_at: 10 },
    };
    const rt = state([card, ran], { runStatusLabel: (s: string) => s, fmtRelTime: () => "now" });
    const host = monter(RoutineList, [[ROUTINES_KEY, rt]]);
    await nextTick();
    const [never, done] = [...host.querySelectorAll<HTMLElement>("[data-routine-card]")];
    expect(never?.querySelector("[data-card-action=result]")).toBeNull();
    done?.querySelector<HTMLButtonElement>("[data-card-action=result]")?.click();
    expect(appelsDe("openLastResult")).toEqual([[ran]]);
  });
});
