// SPDX-License-Identifier: MIT
/** apps/frontend/test/root/notifications-routine.test.ts — openRoutineRuns (target of the elpis:ouvrir-routine event): page opened, then the routine's run log; a toast when it is gone. */
import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";

import { createNotifications } from "../../src/app/root/notifications";
import { faireClient } from "../aides";

function mount(existing: { id: number }[]) {
  const toasts: string[] = [];
  const openRoutinesPage = vi.fn(() => Promise.resolve());
  const openRoutine = vi.fn();
  const n = createNotifications({
    http: faireClient({}).http,
    user: ref({ id: 1 }),
    showToast: (m: string) => void toasts.push(m),
    announce: () => undefined,
    openChatById: () => undefined,
    routines: () => ({ openRoutinesPage, openRoutine, routines: ref(existing) }),
  } as unknown as Parameters<typeof createNotifications>[0]);
  return { n, toasts, openRoutinesPage, openRoutine };
}

describe("openRoutineRuns", () => {
  it("opens the page, then the run log of the routine", async () => {
    const { n, openRoutinesPage, openRoutine, toasts } = mount([{ id: 4 }, { id: 7 }]);
    await n.openRoutineRuns(7);
    expect(openRoutinesPage).toHaveBeenCalledOnce();
    expect(openRoutine).toHaveBeenCalledWith({ id: 7 }, "runs");
    expect(toasts).toEqual([]);
  });

  it("routine gone: a toast, nothing opened", async () => {
    const { n, openRoutine, toasts } = mount([{ id: 4 }]);
    await n.openRoutineRuns(9);
    expect(openRoutine).not.toHaveBeenCalled();
    expect(toasts).toEqual(["Routine introuvable (supprimée ?)"]);
  });

  it("without an id: the page only", async () => {
    const { n, openRoutinesPage, openRoutine, toasts } = mount([{ id: 4 }]);
    await n.openRoutineRuns(undefined);
    expect(openRoutinesPage).toHaveBeenCalledOnce();
    expect(openRoutine).not.toHaveBeenCalled();
    expect(toasts).toEqual([]);
  });
});
