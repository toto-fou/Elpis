// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/jobs/jobs.test.ts — state of the background tasks: reread, chat_job, chat_wake (reattached, reread, without a toast, queue and planned wake-ups followed live), stop, wake-up switch, ping while typing. */
import { effectScope, nextTick, ref } from "vue";
import type { EffectScope } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createJobs } from "../../../src/features/chat/jobs/jobs";
import type { JobsContext } from "../../../src/features/chat/jobs/jobs";
import { clientSurFetch } from "../../aides";
import { job, json, reponse, REVEIL } from "./jobs-tools";

let scope: EffectScope | null = null;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  scope?.stop();
  scope = null;
  vi.useRealTimers();
});

interface Bench {
  jobs: ReturnType<typeof createJobs>;
  refs: {
    currentChatId: ReturnType<typeof ref<unknown>>;
    inputMessage: ReturnType<typeof ref<string>>;
    isStreaming: ReturnType<typeof ref<boolean>>;
    activeQuestionnaire: ReturnType<typeof ref<boolean>>;
  };
  urls: string[];
  toasts: { message: string; type?: string }[];
  confirmations: string[];
  opened: string[];
  loaded: string[];
  reattached: string[];
  wakes: unknown[];
}

function mount(
  routes: (url: string, init?: Record<string, unknown>) => Response | null,
  o: { chat?: string | null; confirm?: boolean } = {},
): Bench {
  const urls: string[] = [];
  const toasts: Bench["toasts"] = [];
  const confirmations: string[] = [];
  const opened: string[] = [];
  const loaded: string[] = [];
  const reattached: string[] = [];
  const wakes: unknown[] = [];
  const refs = {
    currentChatId: ref<unknown>(o.chat === undefined ? "c1" : o.chat),
    inputMessage: ref(""),
    isStreaming: ref(false),
    activeQuestionnaire: ref(false),
  };
  const ctx: JobsContext = {
    http: clientSurFetch((url, init) => {
      urls.push((init?.method || "GET") + " " + url);
      return routes(url, init as Record<string, unknown> | undefined);
    }),
    showToast: (message, type) => toasts.push({ message, type }),
    openConfirm: (title, text) => {
      confirmations.push(title + " | " + (text ?? ""));
      return Promise.resolve(o.confirm !== false);
    },
    openInEditor: (path) => opened.push(path),
    loadChat: (id) => {
      loaded.push(id);
      return Promise.resolve();
    },
    reattachOrFollow: (id, wake) => {
      reattached.push(id);
      wakes.push(wake);
      return Promise.resolve();
    },
  };
  scope = effectScope();
  const jobs = scope.run(() => createJobs(refs, ctx))!;
  return { jobs, refs, urls, toasts, confirmations, opened, loaded, reattached, wakes };
}

const defaultRoutes = (url: string): Response | null => {
  if (url.startsWith("/api/jobs?chat_id=")) return json(reponse());
  if (url === "/api/jobs?scope=all")
    return json(
      reponse({
        jobs: [job(), job({ id: "j-00000002", chat_id: "c2", chat_title: "Serveur", label: "build" })],
        active_total: 2,
        wake_queue: [{ chat_id: "c3", chat_title: "Docs", since: 1, events: 2 }],
        wake_disabled: undefined,
      }),
    );
  if (url === "/api/jobs/stop") return json({ ok: true, stopped: ["j-3f2a1c9e"], not_found: [] });
  if (url.endsWith("/wake")) return json({ ok: true, wake_disabled: true });
  return json({ ok: true });
};

describe("background tasks", () => {
  it("reads the list and the limits of the open chat", async () => {
    const b = mount(defaultRoutes);
    await b.jobs.jobsReload();
    expect(b.urls).toEqual(["GET /api/jobs?chat_id=c1"]);
    expect(b.jobs.jobsChat.value.map((j) => j.id)).toEqual(["j-3f2a1c9e"]);
    expect(b.jobs.jobsLimits.value).toEqual({ chat: 3, account: 5 });
  });

  it("drops the list of the former chat, then reads the one of the new chat", async () => {
    const b = mount(defaultRoutes);
    await b.jobs.jobsReload();
    b.refs.currentChatId.value = "c9";
    await nextTick();
    expect(b.jobs.jobsChat.value).toEqual([]);
    await vi.waitFor(() => expect(b.urls).toContain("GET /api/jobs?chat_id=c9"));
  });

  it("asks nothing for a chat that is not saved yet", async () => {
    const b = mount(defaultRoutes, { chat: "__new" });
    await b.jobs.jobsReload();
    expect(b.urls).toEqual([]);
  });

  it("adds or replaces the task of a chat_job of the shown chat", () => {
    const b = mount(defaultRoutes);
    b.jobs.jobsOnChatJob({ chat_id: "c1", job: job(), active: 1, active_total: 2 });
    b.jobs.jobsOnChatJob({
      chat_id: "c1",
      job: job({ state: "exited", exit_code: 1 }),
      active: 0,
      active_total: 1,
    });
    expect(b.jobs.jobsChat.value).toHaveLength(1);
    expect(b.jobs.jobsChat.value[0]?.state).toBe("exited");
  });

  it("leaves the list of the shown chat alone on a chat_job of another one", () => {
    const b = mount(defaultRoutes);
    b.jobs.jobsOnChatJob({
      chat_id: "c2",
      job: job({ id: "j-00000002", chat_id: "c2" }),
      active: 1,
      active_total: 1,
    });
    expect(b.jobs.jobsChat.value).toEqual([]);
  });

  it("reads the chat and the account for the / menu; a chat_job then updates both lists", async () => {
    const b = mount(defaultRoutes);
    expect(b.jobs.jobsAll.value).toBeNull();
    void b.jobs.jobsRefresh();
    await vi.waitFor(() => expect(b.jobs.jobsAll.value).toHaveLength(2));
    expect(b.urls).toEqual(["GET /api/jobs?chat_id=c1", "GET /api/jobs?scope=all"]);
    expect(b.jobs.jobsChat.value).toHaveLength(1);
    expect(b.jobs.jobsWakeQueue.value[0]?.chat_title).toBe("Docs");
    expect(b.jobs.jobsOpen.value).toBe(false);
    b.jobs.jobsOnChatJob({ chat_id: "c1", job: job({ state: "exited" }), active: 0, active_total: 1 });
    expect(b.jobs.jobsAll.value?.map((j) => j.state)).toEqual(["exited", "running"]);
  });

  it("says nothing more when the session has ended", async () => {
    const b = mount(() => json({}, 401));
    await b.jobs.jobsRefresh();
    expect(b.jobs.jobsAll.value).toEqual([]);
    expect(b.toasts).toEqual([]);
  });

  it("reports an account list that cannot be read, and shows none instead of waiting; a new account reads it at once", async () => {
    const b = mount(() => null);
    b.jobs.jobsOnChatJob({ chat_id: "c1", job: job(), active: 1, active_total: 1 });
    expect(b.jobs.jobsAll.value).toBeNull();
    void b.jobs.jobsRefresh();
    await vi.waitFor(() => expect(b.jobs.jobsAll.value).toEqual([]));
    expect(b.toasts.map((t) => t.type)).toEqual(["error"]);
    b.jobs.jobsReset();
    expect(b.jobs.jobsAll.value).toBeNull();
    const before = b.urls.length;
    void b.jobs.jobsRefresh();
    expect(b.urls.length).toBe(before + 2);
  });

  it("stops the tasks of the chat without a question of its own: the / menu asked it", async () => {
    const b = mount(defaultRoutes);
    await b.jobs.jobsStopChat();
    expect(b.confirmations).toEqual([]);
    expect(b.urls[0]).toBe("POST /api/jobs/stop");
    expect(b.toasts[0]).toEqual({ message: "1 tâche arrêtée", type: "success" });
    const unsaved = mount(defaultRoutes, { chat: null });
    await unsaved.jobs.jobsStopChat();
    expect(unsaved.urls).toEqual([]);
  });

  it("JB-12: Stop sends the id, announces the outcome and rereads", async () => {
    const b = mount(defaultRoutes);
    await b.jobs.jobsStop("j-3f2a1c9e");
    expect(b.urls[0]).toBe("POST /api/jobs/stop");
    expect(b.toasts[0]).toEqual({ message: "1 tâche arrêtée", type: "success" });
    await vi.waitFor(() => expect(b.urls).toContain("GET /api/jobs?chat_id=c1"));
  });

  it("JB-12: an unknown task or a lost network is reported as an error", async () => {
    const a = mount((u) =>
      u === "/api/jobs/stop" ? json({ ok: true, stopped: [], not_found: ["j-x"] }) : null,
    );
    await a.jobs.jobsStop("j-x");
    expect(a.toasts[0]?.type).toBe("error");
    const b = mount(() => null);
    await b.jobs.jobsStop("j-x");
    expect(b.toasts[0]).toEqual({ message: "Erreur réseau", type: "error" });
  });

  it("JB-12: Stop all asks first, then stops the chat; refused, nothing", async () => {
    const b = mount(defaultRoutes);
    await b.jobs.jobsReload();
    await b.jobs.jobsStopAll();
    expect(b.confirmations[0]).toBe("Tout arrêter ? | 1 tâche de fond sera arrêtée.");
    const post = b.urls.find((u) => u.startsWith("POST"));
    expect(post).toBe("POST /api/jobs/stop");
    const refused = mount(defaultRoutes, { confirm: false });
    await refused.jobs.jobsReload();
    await refused.jobs.jobsStopAll();
    expect(refused.urls.some((u) => u.startsWith("POST"))).toBe(false);
  });

  it("Stop all of the dock asks once for the agents of the turn and the background tasks; refused, nothing", async () => {
    const bodies: string[] = [];
    const agents: string[] = [];
    const b = mount((url, init) => {
      if (init?.body) bodies.push(String(init.body));
      return defaultRoutes(url);
    });
    await b.jobs.jobsReload();
    await b.jobs.jobsStopAll(2, () => agents.push("stopped"));
    expect(b.confirmations).toEqual(["Tout arrêter ? | À arrêter : 2 agents et 1 tâche de fond."]);
    expect(agents).toEqual(["stopped"]);
    expect(bodies).toContain('{"chat_id":"c1"}');
    const refused = mount(defaultRoutes, { confirm: false });
    await refused.jobs.jobsStopAll(1, () => agents.push("no"));
    expect(refused.confirmations).toEqual(["Tout arrêter ? | À arrêter : 1 agent."]);
    expect(agents).toEqual(["stopped"]);
    expect(refused.urls.some((u) => u.startsWith("POST"))).toBe(false);
  });

  it("JB-17: the switch sends the opposite value and keeps the one in force", async () => {
    const b = mount(defaultRoutes);
    await b.jobs.jobsToggleWake();
    expect(b.urls[0]).toBe("PUT /api/saved/chats/c1/wake");
    expect(b.jobs.jobsWakeDisabled.value).toBe(true);
    const ko = mount(() => null);
    await ko.jobs.jobsToggleWake();
    expect(ko.jobs.jobsWakeDisabled.value).toBe(false);
    expect(ko.toasts[0]?.type).toBe("error");
  });

  it("stop and wake failures: a server failure is unconfirmed or names the administrator", async () => {
    const RETRY = "Réessayez, ou demandez à votre administrateur si le problème persiste.";
    const broken = mount((u) =>
      u === "/api/jobs/stop" || u.endsWith("/wake") ? json({ detail: "trace" }, 500) : json(reponse()),
    );
    await broken.jobs.jobsStop("j-x");
    await broken.jobs.jobsToggleWake();
    expect(broken.toasts.map((t) => t.message)).toEqual([
      "Arrêt non confirmé : vérifiez la liste ou demandez à votre administrateur.",
      "Réglage du réveil impossible. " + RETRY,
    ]);
    const refused = mount((u) => (u === "/api/jobs/stop" ? json({ detail: "chat not found" }, 404) : null));
    await refused.jobs.jobsStop("j-x");
    expect(refused.toasts.map((t) => t.message)).toEqual(["Arrêt impossible."]);
  });

  it("opens the log of the sandbox in the editor, a relative path completed", () => {
    const b = mount(defaultRoutes);
    b.jobs.jobsOpenLog(job());
    b.jobs.jobsOpenLog(job({ log: ".bg/job-j-3f2a1c9e.log" }));
    expect(b.opened).toEqual(["/work/.bg/job-j-3f2a1c9e.log", "/work/.bg/job-j-3f2a1c9e.log"]);
  });
});

describe("chat_wake", () => {
  const wake = (status: "started" | "queued" | "done" | "skipped", extra = {}) => ({
    chat_id: "c1",
    chat_title: "Tests",
    status,
    run_id: status === "started" ? "r1" : null,
    wake: REVEIL,
    queued: 0,
    ...extra,
  });

  it("reattaches to the turn started in the shown chat, whose question is already a wake-up", () => {
    const b = mount(defaultRoutes);
    b.jobs.jobsOnChatWake(wake("started"));
    expect(b.reattached).toEqual(["c1"]);
    expect(b.wakes).toEqual([REVEIL]);
  });

  it("does nothing for a turn started in another chat (detached, notified by the core)", () => {
    const b = mount(defaultRoutes);
    b.jobs.jobsOnChatWake(wake("started", { chat_id: "c2" }));
    expect(b.reattached).toEqual([]);
  });

  it("rereads the chat once done, or at the end of the stream in progress", async () => {
    const b = mount(defaultRoutes);
    b.jobs.jobsOnChatWake(wake("done"));
    expect(b.loaded).toEqual(["c1"]);
    const c = mount(defaultRoutes);
    c.refs.isStreaming.value = true;
    await nextTick();
    c.jobs.jobsOnChatWake(wake("done"));
    expect(c.loaded).toEqual([]);
    c.refs.isStreaming.value = false;
    await nextTick();
    expect(c.loaded).toEqual(["c1"]);
  });

  it("does not reread for a wake-up done in another chat", () => {
    const b = mount(defaultRoutes);
    b.jobs.jobsOnChatWake(wake("done", { chat_id: "c2" }));
    expect(b.loaded).toEqual([]);
  });

  it("follows the queued and running wake-ups live, panel closed, without rereading the list", () => {
    const b = mount(defaultRoutes);
    const before = b.urls.length;
    b.jobs.jobsOnChatWake(wake("queued", { chat_id: "c2", chat_title: "Docs" }));
    b.jobs.jobsOnChatWake(wake("queued"));
    expect(b.jobs.jobsWakeQueue.value.map((q) => [q.chat_id, q.events])).toEqual([
      ["c2", 1],
      ["c1", 1],
    ]);
    b.jobs.jobsOnChatWake(wake("started"));
    expect(b.jobs.jobsWakeQueue.value.map((q) => q.chat_id)).toEqual(["c2"]);
    expect(b.jobs.jobsWakeInProgress.value.map((r) => [r.chat_id, r.run_id])).toEqual([["c1", "r1"]]);
    b.jobs.jobsOnChatWake(wake("done"));
    b.jobs.jobsOnChatWake(wake("skipped", { chat_id: "c2", reason: "quota" }));
    expect(b.jobs.jobsWakeQueue.value).toEqual([]);
    expect(b.jobs.jobsWakeInProgress.value).toEqual([]);
    expect(b.urls.length).toBe(before);
  });

  it("plans a wake-up when a waking task ends, until its turn or the wake-up is over", async () => {
    const b = mount(defaultRoutes);
    const ended = (over = {}) => ({
      chat_id: "c1",
      job: job({ state: "exited", exit_code: 1, ended_at: 1600, pending_events: 1, ...over }),
      active: 0,
      active_total: 0,
    });
    b.jobs.jobsOnChatJob(ended({ state: "running", ended_at: null }));
    expect(b.jobs.jobsWakesPlanned.value).toEqual([]);
    b.jobs.jobsOnChatJob(ended());
    expect(b.jobs.jobsWakesPlanned.value).toEqual(["j-3f2a1c9e"]);
    b.jobs.jobsOnChatWake(wake("queued"));
    b.jobs.jobsOnChatWake(wake("started"));
    expect(b.jobs.jobsWakesPlanned.value).toEqual(["j-3f2a1c9e"]);
    b.jobs.jobsOnChatWake(wake("done"));
    expect(b.jobs.jobsWakesPlanned.value).toEqual([]);
    b.jobs.jobsOnChatJob(ended());
    b.jobs.jobsOnChatWake(wake("skipped", { reason: "max_depth" }));
    expect(b.jobs.jobsWakesPlanned.value).toEqual([]);
    // Stopped by the user, task without a wake-up, events delivered, other chat: no planned wake-up.
    b.jobs.jobsOnChatJob(ended({ state: "killed", exit_code: null, signal: "SIGTERM" }));
    b.jobs.jobsOnChatJob(ended({ wake: false }));
    b.jobs.jobsOnChatJob({ ...ended(), chat_id: "c2" });
    expect(b.jobs.jobsWakesPlanned.value).toEqual([]);
    b.jobs.jobsOnChatJob(ended());
    b.jobs.jobsOnChatJob(ended({ pending_events: 0 }));
    expect(b.jobs.jobsWakesPlanned.value).toEqual([]);
    b.jobs.jobsOnChatJob(ended());
    b.refs.currentChatId.value = "c2";
    await nextTick();
    expect(b.jobs.jobsWakesPlanned.value).toEqual([]);
  });

  it("shows no toast for a queued or skipped wake-up: background tasks stay out of the notifications", () => {
    const b = mount(defaultRoutes);
    b.jobs.jobsOnChatWake(wake("queued", { queued: 1 }));
    b.jobs.jobsOnChatWake(wake("queued", { queued: 3 }));
    for (const reason of ["wake_disabled", "max_depth", "quota", "chat_deleted"] as const)
      b.jobs.jobsOnChatWake(wake("skipped", { reason }));
    expect(b.toasts).toEqual([]);
  });
});

describe("JB-08: ping while typing", () => {
  const pings = (b: Bench): number => b.urls.filter((u) => u === "POST /api/chat/c1/composing").length;

  it("pings as soon as the draft is not empty, then every 10 s at most", async () => {
    const b = mount(defaultRoutes);
    b.refs.inputMessage.value = "hel";
    await nextTick();
    expect(pings(b)).toBe(1);
    b.refs.inputMessage.value = "hello";
    await nextTick();
    expect(pings(b)).toBe(1);
    vi.advanceTimersByTime(9_999);
    expect(pings(b)).toBe(1);
    vi.advanceTimersByTime(1);
    expect(pings(b)).toBe(2);
    vi.advanceTimersByTime(10_000);
    expect(pings(b)).toBe(3);
  });

  it("stops once the draft is emptied or sent", async () => {
    const b = mount(defaultRoutes);
    b.refs.inputMessage.value = "hel";
    await nextTick();
    b.refs.inputMessage.value = "";
    await nextTick();
    vi.advanceTimersByTime(60_000);
    expect(pings(b)).toBe(1);
  });

  it("counts an open or answered questionnaire as typing, even with an empty text area", async () => {
    const b = mount(defaultRoutes);
    b.refs.activeQuestionnaire.value = true;
    await nextTick();
    expect(pings(b)).toBe(1);
    vi.advanceTimersByTime(10_000);
    expect(pings(b)).toBe(2);
    b.refs.activeQuestionnaire.value = false;
    await nextTick();
    vi.advanceTimersByTime(60_000);
    expect(pings(b)).toBe(2);
  });

  it("does not ping for spaces or a chat that is not saved", async () => {
    const a = mount(defaultRoutes);
    a.refs.inputMessage.value = "   ";
    await nextTick();
    expect(pings(a)).toBe(0);
    const b = mount(defaultRoutes, { chat: null });
    b.refs.inputMessage.value = "text";
    await nextTick();
    vi.advanceTimersByTime(30_000);
    expect(b.urls.some((u) => u.includes("composing"))).toBe(false);
  });
});
