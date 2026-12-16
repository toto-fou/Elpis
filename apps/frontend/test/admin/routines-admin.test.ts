// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/routines-admin.test.ts — console › Routines: a failed settings load is shown, the last group removed keeps routines to administrators, a busy routine turned off is read again once its runs stop. */
import * as Vue from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import { loadingOf, resetLoadTracking } from "../../src/features/admin/load-tracking";
import { createRoutinesAdmin } from "../../src/features/admin/routines";
import type { BaseAdmin } from "../../src/features/admin/state";
import { clientSurFetch, json } from "../aides";

const ROUTINE = {
  id: 4,
  name: "Watch",
  owner: "ana",
  cron_expr: "0 9 * * *",
  enabled: true,
  webhook_enabled: false,
  trigger_after_id: null,
  running_count: 1,
  waiting_count: 0,
  last_started_at: null,
};

function mount(answer: (url: string) => Response) {
  const urls: string[] = [];
  const config = Vue.ref({
    groups: [] as number[],
    slots_per_account: 5,
    wait_max_minutes: 15,
    public_webhooks: true,
    denied_tool_categories: [],
  });
  const b = {
    http: clientSurFetch((url: string) => {
      urls.push(url);
      return Promise.resolve(answer(url));
    }),
    vue: Vue,
    ctx: { showToast: () => undefined, openConfirm: () => Promise.resolve(true), nextTick: Vue.nextTick },
    e: { routinesConfig: config },
    links: { markAdminStoreClean: () => undefined },
  } as unknown as BaseAdmin;
  return { R: createRoutinesAdmin(b), urls, config };
}

afterEach(() => {
  vi.useRealTimers();
  resetLoadTracking();
});

describe("console routines", () => {
  it("shows a failed settings load instead of the defaults", async () => {
    const { R, config } = mount(() => json({ detail: "down" }, 500));
    await R.loadRoutinesConfig();
    expect(loadingOf(["loadRoutinesConfig"]).failures).toHaveLength(1);
    expect(config.value.slots_per_account).toBe(5);
  });

  it("removing the last group keeps routines to administrators, never opens them to all", () => {
    const { R, config } = mount(() => json({}));
    config.value.groups = [0];
    R.toggleRoutinesGroup(7);
    expect(config.value.groups).toEqual([7]);
    R.toggleRoutinesGroup(7);
    expect(config.value.groups).toEqual([0]);
  });

  it("reads the list again after turning off a routine with a run in progress", async () => {
    vi.useFakeTimers();
    const { R, urls } = mount((url) =>
      url.endsWith("/disable")
        ? json({ ok: true, enabled: false })
        : json({ items: [{ ...ROUTINE, running_count: 0 }] }),
    );
    const routine = { ...ROUTINE };
    await R.setAdminRoutineEnabled(routine, false);
    expect(routine.enabled).toBe(false);
    expect(urls.filter((u) => u === "/api/admin/routines")).toHaveLength(0);
    await vi.runAllTimersAsync();
    expect(urls.filter((u) => u === "/api/admin/routines")).toHaveLength(1);
  });
});
