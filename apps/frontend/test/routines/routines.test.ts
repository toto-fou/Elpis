// SPDX-License-Identifier: MIT
/** apps/frontend/test/routines/routines.test.ts — routines state: page opening, editor dialog, save, delete, sort, stopping a run, webhook. */
import { ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SessionManager } from "../../src/features/auth/session";
import { createRoutinesApi } from "../../src/features/routines/api";
import { createRoutines } from "../../src/features/routines/routines";
import { scheduleFromCron } from "../../src/features/routines/schedule";
import { t } from "../../src/platform/i18n";
import { HttpClient } from "../../src/platform/http/client";
import { json } from "../aides";

const ROUTINE = {
  id: 3,
  owner_user_id: 1,
  name: "Watch",
  cron_expr: "0 9 * * *",
  model: null,
  system_prompt: "",
  task_prompt: "Summarise",
  mcp_snapshot: [
    { command: "DEFAULT_LOCAL_PYTHON", filter_categories: ["fs"] },
    { id: "s1", name: "Ext", type: "sse" },
  ],
  skills: ["deploy"],
  thinking_mode: false,
  enabled: true,
  created_at: 1,
  updated_at: 1,
  last_fire_minute: null,
  runs_keep: 0,
  notify_on: "all",
  notify_keep: 0,
  webhook_enabled: false,
  webhook_filter: {},
  trigger_after_id: null,
  trigger_after_on: "ok",
  agents_enabled: false,
  connector_id: null,
  webhook_has_secret: false,
  last_run: null,
  running_count: 0,
  waiting_count: 0,
};

const list = (items: unknown[], slots = 5): Response =>
  json({
    items,
    slots,
    allowed: true,
    public_webhooks: true,
    builtin_engine: "llama.cpp",
    wait_max_minutes: 15,
  });

function mount(
  router: (u: string, i?: RequestInit) => Response | Promise<Response>,
  confirm: (title: string) => boolean = () => true,
  openFile?: (path: string) => void,
) {
  const calls: Array<[string, string]> = [];
  const http = new HttpClient(new SessionManager(), (u, i) => {
    calls.push([i?.method ?? "GET", u]);
    return Promise.resolve(router(u, i));
  });
  const toasts: string[] = [];
  const surface = createRoutines(
    createRoutinesApi(http),
    { currentView: ref("chat") },
    {
      showToast: (m) => void toasts.push(m),
      openConfirm: (title) => Promise.resolve(confirm(title)),
      ...(openFile ? { openFile } : {}),
    },
  );
  return { s: surface, calls, toasts };
}

const SKILLS = { skills: [], count: 0 };

type Surface = ReturnType<typeof createRoutines>;

function first(s: Surface) {
  const r = s.routines.value[0];
  if (!r) throw new Error("routine missing");
  return r;
}

afterEach(() => vi.useRealTimers());

describe("routines state", () => {
  it("opens the page on the list and the account's slots, with no routine open", async () => {
    const { s } = mount((u) => {
      if (u === "/api/routines") return list([ROUTINE], 3);
      if (u === "/api/skills") return json(SKILLS);
      return json({ items: [] });
    });
    await s.openRoutinesPage();
    expect(s.routines.value).toHaveLength(1);
    expect(s.slots.value).toBe(3);
    expect(s.routineIsEditing.value).toBe(false);
    expect(s.selectedRoutineId.value).toBeNull();
    s._release();
  });

  it("reopening the page reads the list again", async () => {
    let items: unknown[] = [ROUTINE];
    const { s } = mount((u) => {
      if (u === "/api/routines") return list(items);
      if (u === "/api/skills") return json(SKILLS);
      return json({ items: [] });
    });
    await s.openRoutinesPage();
    s.closeRoutinesPage();
    items = [];
    await s.openRoutinesPage();
    expect(s.routines.value).toHaveLength(0);
    s._release();
  });

  it("opens a routine at the run log and loads its runs", async () => {
    const { s, calls } = mount((u) => {
      if (u === "/api/routines") return list([ROUTINE]);
      return json({ items: [] });
    });
    await s.loadRoutines();
    const r = s.routines.value[0];
    if (!r) throw new Error("routine missing");
    void s.openRoutine(r, "runs");
    expect(s.routineEditMode.value).toBe("edit");
    expect(s.routineEditTab.value).toBe("runs");
    expect(s.routineDirty.value).toBe(false);
    await vi.waitFor(() => expect(calls.some(([, u]) => u.startsWith("/api/routines/3/runs"))).toBe(true));
    s._release();
  });

  it("opens the last result: the run log with the latest run unfolded", async () => {
    const run = (id: number) => ({
      id,
      routine_id: 3,
      owner_user_id: 1,
      status: "ok",
      trigger: "manual",
      started_at: 100 - id,
      ended_at: 101 - id,
      duration_ms: 1000,
      input_tokens: null,
      output_tokens: null,
      summary: "Done",
      error: null,
      tool_limit_reached: 0,
      worker_boot_id: null,
      heartbeat_at: null,
      files: [],
    });
    const { s } = mount((u) => {
      if (u === "/api/routines") return list([ROUTINE]);
      if (u.startsWith("/api/routines/3/runs")) return json({ items: [run(9), run(8)] });
      return json({ items: [] });
    });
    await s.loadRoutines();
    const r = s.routines.value[0];
    if (!r) throw new Error("routine missing");
    await s.openLastResult(r);
    expect(s.routineEditTab.value).toBe("runs");
    expect(s.expandedRunId.value).toBe(9);
    s._release();
  });

  it("the last result skips a run still in progress", async () => {
    const run = (id: number, status: string) => ({ id, routine_id: 3, status, files: [] });
    const { s } = mount((u) => {
      if (u === "/api/routines") return list([ROUTINE]);
      if (u.startsWith("/api/routines/3/runs"))
        return json({
          items: [run(9, "running"), run(8, "ok")].map((x) => ({
            ...x,
            owner_user_id: 1,
            trigger: "manual",
            started_at: 100 - x.id,
            ended_at: null,
            duration_ms: null,
            input_tokens: null,
            output_tokens: null,
            summary: null,
            error: null,
            tool_limit_reached: 0,
            worker_boot_id: null,
            heartbeat_at: null,
          })),
        });
      return json({ items: [] });
    });
    await s.loadRoutines();
    const r = s.routines.value[0];
    if (!r) throw new Error("routine missing");
    await s.openLastResult(r);
    expect(s.expandedRunId.value).toBe(8);
    s._release();
  });

  it("saves an edit with the whole payload, then closes the dialog", async () => {
    let body: Record<string, unknown> = {};
    const { s, toasts } = mount((u, i) => {
      if (u === "/api/routines" && !i?.method) return list([ROUTINE]);
      if (u === "/api/routines/3" && i?.method === "PUT") {
        body = JSON.parse(String(i.body)) as Record<string, unknown>;
        return json({ ok: true });
      }
      if (u === "/api/skills") return json(SKILLS);
      return json({ items: [] });
    });
    await s.loadRoutines();
    const r = s.routines.value[0];
    if (!r) throw new Error("routine missing");
    void s.openRoutine(r);
    s.routineForm.value.name = "  Watch 2 ";
    s.toggleWeekday(2);
    await s.saveRoutine();
    expect(body).toMatchObject({
      name: "Watch 2",
      cron_expr: "0 9 * * *",
      skills: ["deploy"],
      mcp_servers: [
        { type: "stdio", name: "Local tools", command: "DEFAULT_LOCAL_PYTHON", filter_categories: ["fs"] },
        { id: "s1", name: "Ext", type: "sse" },
      ],
    });
    expect(body).not.toHaveProperty("agents_enabled");
    expect(toasts).toContain("Routine enregistrée");
    expect(s.routineIsEditing.value).toBe(false);
    s._release();
  });

  it("creates a routine paused", async () => {
    let body: Record<string, unknown> = {};
    const { s } = mount((u, i) => {
      if (u === "/api/routines" && i?.method === "POST") {
        body = JSON.parse(String(i.body)) as Record<string, unknown>;
        return json({ id: 9, ok: true });
      }
      return list([]);
    });
    s.startCreateRoutine();
    s.routineForm.value.name = "Report";
    s.routineForm.value.task_prompt = "Write the report";
    await s.saveRoutine({ paused: true });
    expect(body).toMatchObject({ name: "Report", enabled: false });
    s._release();
  });

  it("refuses an empty name without a network call and shows the task section", async () => {
    const { s, toasts, calls } = mount(() => json({}));
    s.startCreateRoutine();
    s.routineEditTab.value = "schedule";
    await s.saveRoutine();
    expect(toasts).toEqual(["Nom requis"]);
    expect(s.routineEditTab.value).toBe("task");
    expect(calls).toHaveLength(0);
    s._release();
  });

  it("a refused 'create paused' leaves the routine on", async () => {
    const { s } = mount(() => json({}));
    s.startCreateRoutine();
    await s.saveRoutine({ paused: true });
    expect(s.routineForm.value.enabled).toBe(true);
    s._release();
  });

  it("sends one switch request per routine until it answers", async () => {
    let release: () => void = () => {};
    const { s, calls } = mount((u) => {
      if (u === "/api/routines") return list([ROUTINE]);
      if (u.endsWith("/disable"))
        return new Promise<Response>((done) => {
          release = () => done(json({ ok: true, enabled: false }));
        });
      return json({ items: [] });
    });
    await s.loadRoutines();
    const r = s.routines.value[0];
    if (!r) throw new Error("routine missing");
    const first = s.toggleRoutineEnabled(r);
    await s.toggleRoutineEnabled(r);
    await vi.waitFor(() => expect(calls.filter(([, u]) => u.endsWith("/disable"))).toHaveLength(1));
    release();
    await first;
    expect(r.enabled).toBe(false);
    expect(calls.filter(([, u]) => u.endsWith("/enable") || u.endsWith("/disable"))).toHaveLength(1);
    s._release();
  });

  it("warns from the edited schedule when it lands on a full minute", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 14, 8, 0));
    const { s } = mount((u) => (u === "/api/routines" ? list([ROUTINE], 1) : json({ items: [] })));
    await s.loadRoutines();
    s.startCreateRoutine();
    s.routineForm.value.name = "Second";
    s.schedule.value = scheduleFromCron("0 10 * * *");
    expect(s.editedWaitsAt.value).toBeUndefined();
    s.schedule.value = scheduleFromCron("0 9 * * *");
    expect(s.editedWaitsAt.value).toBe("09:00");
    s._release();
  });

  it("asks before leaving unsaved edits to open a run file", async () => {
    const opened: string[] = [];
    const { s } = mount(
      (u) => (u === "/api/routines" ? list([ROUTINE]) : json({ items: [] })),
      () => false,
      (path) => void opened.push(path),
    );
    await s.loadRoutines();
    const r = s.routines.value[0];
    if (!r) throw new Error("routine missing");
    void s.openRoutine(r, "runs");
    s.routineForm.value.task_prompt = "Changed";
    await s.openRunFile("/work/report.md");
    expect(opened).toEqual([]);
    expect(s.routineIsEditing.value).toBe(true);
    s._release();
  });

  it("deletes on the second click of the same button", async () => {
    const { s, calls } = mount((u, i) => {
      if (u === "/api/routines/3" && i?.method === "DELETE") return json({ ok: true });
      if (u === "/api/routines") return list([ROUTINE]);
      return json({ items: [] });
    });
    await s.loadRoutines();
    const r = s.routines.value[0];
    if (!r) throw new Error("routine missing");
    void s.openRoutine(r);
    await s.deleteRoutine();
    expect(s.deleteArmed.value).toBe(true);
    expect(calls.some(([m]) => m === "DELETE")).toBe(false);
    await s.deleteRoutine();
    expect(calls.filter(([m]) => m === "DELETE")).toHaveLength(1);
    expect(s.routineIsEditing.value).toBe(false);
    s._release();
  });

  it("closes without asking while nothing changed", async () => {
    const titles: string[] = [];
    const { s } = mount(
      () => list([ROUTINE]),
      (title) => (titles.push(title), true),
    );
    s.startCreateRoutine();
    expect(s.routineDirty.value).toBe(false);
    await s.cancelRoutineEdit();
    expect(titles).toEqual([]);
    expect(s.routineEditMode.value).toBe("");
    s._release();
  });

  it("asks before discarding changes, and stays open on refusal", async () => {
    const titles: string[] = [];
    let answer = false;
    const { s } = mount(
      () => list([ROUTINE]),
      (title) => (titles.push(title), answer),
    );
    s.startCreateRoutine();
    s.routineForm.value.task_prompt = "A long task";
    expect(s.routineDirty.value).toBe(true);
    await s.cancelRoutineEdit();
    expect(titles).toEqual(["Abandonner les modifications ?"]);
    expect(s.routineEditMode.value).toBe("create");
    answer = true;
    await s.cancelRoutineEdit();
    expect(s.routineEditMode.value).toBe("");
    s._release();
  });

  it("sorts running routines first and paused ones last", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 14, 8, 0));
    const { s } = mount(() =>
      list([
        { ...ROUTINE, id: 1, name: "Paused", enabled: false, cron_expr: "30 8 * * *" },
        { ...ROUTINE, id: 2, name: "Evening", cron_expr: "0 18 * * *" },
        { ...ROUTINE, id: 3, name: "Morning", cron_expr: "0 9 * * *" },
        { ...ROUTINE, id: 4, name: "Busy", cron_expr: "", running_count: 1 },
      ]),
    );
    await s.loadRoutines();
    expect(s.sortedRoutines.value.map((r) => r.name)).toEqual(["Busy", "Morning", "Evening", "Paused"]);
    s.sortMode.value = "name";
    expect(s.sortedRoutines.value.map((r) => r.name)).toEqual(["Busy", "Evening", "Morning", "Paused"]);
    s._release();
  });

  it("shows the schedule in words, keeps a custom cron as is, and names the editor sections", () => {
    const { s } = mount(() => json({}));
    expect(s.cronReadable("0 9 * * *")).toBe("Tous les jours à 09:00");
    expect(s.cronReadable("5 4 2 3 *")).toBe("5 4 2 3 *");
    expect(s.routineEditTabs.map((tab) => t(tab.label))).toEqual([
      "Tâche",
      "Planification",
      "Modèle et outils",
      "Résultat",
      "Journal",
    ]);
    s._release();
  });

  it("stops a running run once, then reads the log again", async () => {
    vi.useFakeTimers();
    const run = { id: 7, routine_id: 3, status: "running" } as never;
    const { s, calls, toasts } = mount((u) => {
      if (u.endsWith("/stop")) return json({ ok: true, stopping: true });
      if (u === "/api/routines") return list([ROUTINE]);
      return json({ items: [] });
    });
    await s.stopRoutineRun(run);
    await s.stopRoutineRun(run);
    expect(calls.filter(([, u]) => u.endsWith("/stop"))).toHaveLength(1);
    expect(toasts).toContain("Arrêt demandé");
    expect(s.runStopping(run)).toBe(true);
    s._release();
  });

  it("cancelling a waiting run says so", async () => {
    vi.useFakeTimers();
    const run = { id: 7, routine_id: 3, status: "waiting" } as never;
    const { s, toasts } = mount((u) => {
      if (u.endsWith("/stop")) return json({ ok: true, stopping: false, status: "cancelled" });
      if (u === "/api/routines") return list([ROUTINE]);
      return json({ items: [] });
    });
    await s.stopRoutineRun(run);
    expect(toasts).toEqual(["Exécution en attente annulée"]);
    s._release();
  });

  it("enables the webhook and keeps the secret in memory", async () => {
    const { s, toasts } = mount((u) => {
      if (u.endsWith("/webhook/rotate")) return json({ ok: true, secret: "abc", path: "/p" });
      if (u === "/api/routines") return list([ROUTINE]);
      return json({ items: [] });
    });
    await s.loadRoutines();
    s.selectedRoutineId.value = 3;
    await s.rotateWebhook();
    expect(s.webhookSecret.value).toBe("abc");
    expect(s.webhookEnabled.value).toBe(true);
    expect(s.routines.value[0]?.webhook_enabled).toBe(true);
    expect(toasts[0]).toContain("Webhook activé");
    s._release();
  });
});

const REFUSED = "Refusé par le serveur";

describe("routines: text shown when a call fails", () => {
  const actions: Array<[string, (s: Surface) => Promise<void>, string]> = [
    ["save", (s) => s.saveRoutine(), REFUSED],
    ["delete", (s) => ((s.deleteArmed.value = true), s.deleteRoutine()), t("routines:toast.delete_failed")],
    ["switch", (s) => s.toggleRoutineEnabled(first(s)), t("routines:toast.action_failed")],
    ["run now", (s) => s.runRoutineNow(first(s)), REFUSED],
    ["webhook on", (s) => s.rotateWebhook(), t("routines:toast.webhook_on_failed")],
    ["webhook off", (s) => s.disableWebhook(), t("routines:toast.webhook_off_failed")],
    ["webhook filter", (s) => s.saveWebhookFilter(), REFUSED],
    [
      "stop",
      (s) => s.stopRoutineRun({ id: 7, routine_id: 3, status: "running" } as never),
      t("routines:toast.stop_failed"),
    ],
  ];
  const answers: Array<[string, () => Promise<Response>, (refused: string) => string]> = [
    ["network drop", () => Promise.reject(new Error("down")), () => t("common:errors.network")],
    ["refusal with a detail", () => Promise.resolve(json({ detail: REFUSED }, 409)), (refused) => refused],
  ];

  it.each(actions.flatMap((a) => answers.map((b) => [a[0], b[0], a[1], b[1], b[2](a[2])] as const)))(
    "%s, %s",
    async (_action, _answer, act, answer, expected) => {
      const { s, toasts } = mount((u, i) => {
        if (i?.method && i.method !== "GET") return answer();
        return u === "/api/routines" ? list([ROUTINE]) : json({ items: [] });
      });
      await s.loadRoutines();
      await s.openRoutine(first(s));
      await act(s);
      expect(toasts).toEqual([expected]);
      expect(s.routinesBusy.value || s.webhookBusy.value).toBe(false);
      s._release();
    },
  );
});
