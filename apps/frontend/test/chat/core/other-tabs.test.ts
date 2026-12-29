// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/core/other-tabs.test.ts — runs of the account seen from a page: thread caught up when another tab or device went further, end of a reply announced once and only when nobody watches it. */
import { effectScope, ref } from "vue";
import type { Ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ChatRunData } from "../../../src/features/auth/system-sse";
import type { ChatCore, ChatLinks } from "../../../src/features/chat/core/links";
import { createRuns } from "../../../src/features/chat/core/runs";
import { createChatState, createStreamState } from "../../../src/features/chat/core/state";
import type { ChatMessageData, ChatRootRefs } from "../../../src/features/chat/core/types";
import { failedChat } from "../../../src/features/chat/history/opening";
import { clientSurFetch } from "../../aides";

let focused = true;
const tick = (): Promise<unknown> => vi.advanceTimersByTimeAsync(0);
let stop: () => void = () => undefined;

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  focused = true;
  vi.spyOn(document, "hasFocus").mockImplementation(() => focused);
});

afterEach(() => {
  stop();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** A page showing `c1`; `status` answers its state request, `running` those for the chats that reply, `editing` a message being edited. */
function page(status: object = {}, running: string[][] = []) {
  const editing = ref(false);
  const r = {
    user: ref({ id: 1 }),
    messages: ref<ChatMessageData[]>([]),
    currentChatId: ref<string | null>("c1"),
    currentView: ref("chat"),
    isStreaming: ref(false),
    isUserScrolling: ref(false),
  } as unknown as ChatRootRefs;
  const f = createStreamState();
  const e = createChatState();
  e.chats.value = [
    { id: "c1", title: "One" },
    { id: "c2", title: "Two" },
  ] as never;
  const loadChat = vi.fn((_id: string, _o?: object) => Promise.resolve());
  const loadChatsList = vi.fn(() => Promise.resolve());
  const l = { loadChat, loadChatsList, isEditing: () => editing.value } as unknown as ChatLinks;
  const notifyChatEnd = vi.fn();
  const http = clientSurFetch((url) =>
    url.includes("active-runs")
      ? new Response(JSON.stringify({ chat_ids: running.shift() ?? [] }))
      : new Response(JSON.stringify(status)),
  );
  const scope = effectScope();
  const runs = scope.run(() =>
    createRuns({ r, ctx: { http, notifyChatEnd }, e, f, md: null, l } as unknown as ChatCore, {} as never),
  ) as ReturnType<typeof createRuns>;
  stop = () => scope.stop();
  return { runs, r, e, f, editing, loadChat, loadChatsList, notifyChatEnd };
}

const run = (o: Partial<ChatRunData>): ChatRunData => ({
  chat_id: "c1",
  run_id: "aa",
  origin: "user",
  status: "started",
  ...o,
});

describe("thread caught up with another tab", () => {
  it.each([
    ["started", undefined, 1],
    ["started", false, 0],
    // It was over before the page could follow it.
    ["done", false, 1],
    ["done", true, 0],
    // It leaves no answer: the error shown stays.
    ["error", false, 0],
    ["error", undefined, 1],
  ] as const)("a run %s, of which the page knows %s: read again %i time", async (status, known, times) => {
    const p = page();
    if (known !== undefined) p.f.knownRuns.set("chat-aa", known);
    p.runs.onChatRun(run({ status }));
    await tick();
    expect(p.loadChat.mock.calls).toEqual(Array(times).fill(["c1", { force: true }]));
  });

  it("leaves another chat, a wake-up, a message being edited and a reply being read alone", async () => {
    const p = page();
    p.runs.onChatRun(run({ chat_id: "c2" }));
    p.runs.onChatRun(run({ origin: "job_wake" }));
    p.editing.value = true;
    p.runs.onChatRun(run({}));
    await tick();
    p.editing.value = false;
    p.r.isStreaming.value = true;
    p.runs.onChatRun(run({}));
    await tick();
    expect(p.loadChat).not.toHaveBeenCalled();
  });

  it("one reading at a time: the next one waits for its end, and is given up when that one brought its run", async () => {
    const p = page();
    const ends: (() => void)[] = [];
    p.loadChat.mockImplementation(() => new Promise((ok) => ends.push(ok)));
    p.runs.onChatRun(run({}));
    p.runs.onChatRun(run({ status: "done" }));
    p.runs.onChatRun(run({ run_id: "bb" }));
    await tick();
    expect(p.loadChat).toHaveBeenCalledTimes(1);
    p.f.knownRuns.set("chat-aa", true);
    ends[0]?.();
    await tick();
    expect(p.loadChat).toHaveBeenCalledTimes(2);
  });

  it("back on screen: read again when the last run is unknown, one is running or the thread could not be read, otherwise nothing", async () => {
    const known = page({ generation_running: false, last_run_id: "chat-aa" });
    known.f.knownRuns.set("chat-aa", false);
    await known.runs.resync();
    expect(known.loadChat).not.toHaveBeenCalled();
    failedChat.value = "c1";
    await known.runs.resync();
    expect(known.loadChat).toHaveBeenCalledOnce();
    failedChat.value = null;
    stop();
    const missed = page({ generation_running: false, last_run_id: "chat-bb" });
    await missed.runs.resync();
    // Its thread does not carry that run: it is not read again each time the page is back.
    await missed.runs.resync();
    expect(missed.loadChat).toHaveBeenCalledOnce();
    stop();
    const running = page({ generation_running: true, run_id: "aa", resumable: true });
    await running.runs.resync();
    expect(running.loadChat).toHaveBeenCalledOnce();
    stop();
    const quiet = page({ generation_running: false });
    await quiet.runs.resync();
    expect(quiet.loadChat).not.toHaveBeenCalled();
  });

  it("lists the running chats, and reads the list again for a chat it does not hold, or holds as archived", () => {
    const p = page();
    p.runs.onChatRun(run({ chat_id: "c2" }));
    expect(p.e.activeRunIds.value).toEqual(["c2"]);
    expect(p.loadChatsList).not.toHaveBeenCalled();
    p.runs.onChatRun(run({ chat_id: "new" }));
    expect(p.loadChatsList).toHaveBeenCalledOnce();
    p.runs.onChatRun(run({ chat_id: "c2", status: "done" }));
    expect(p.e.activeRunIds.value).toEqual(["new"]);
    p.loadChatsList.mockClear();
    p.e.chats.value.push({ id: "old", title: "Old", archived: true } as never);
    p.runs.onChatRun(run({ chat_id: "old" }));
    expect(p.loadChatsList).toHaveBeenCalledOnce();
  });

  it("the end of a reply is final, even of the one this page reads, or when a list asked before it comes after", async () => {
    const p = page({}, [[], ["c1"], []]);
    await vi.advanceTimersByTimeAsync(10);
    p.f.currentRun = { id: "aa" } as never;
    void p.runs.refreshActiveRuns();
    p.runs.onChatRun(run({}));
    p.runs.onChatRun(run({ status: "done" }));
    expect(p.e.activeRunIds.value).toEqual([]);
    await vi.advanceTimersByTimeAsync(10);
    expect(p.e.activeRunIds.value).toEqual([]);
  });
});

describe("end of a reply", () => {
  const end = (p: ReturnType<typeof page>, o: Partial<ChatRunData>): void => {
    p.runs.onChatRun(run({ ...o, status: "started" }));
    p.runs.onChatRun(run({ status: "done", ...o }));
    vi.advanceTimersByTime(1000);
  };

  it("says nothing when the person watches the chat, nor for a stopped reply", () => {
    const p = page();
    end(p, {});
    end(p, { chat_id: "c2", run_id: "bb", status: "cancelled" });
    expect(p.notifyChatEnd).not.toHaveBeenCalled();
  });

  it("announces another chat, a failure as such, and the displayed chat behind another window or page", () => {
    const p = page();
    end(p, { chat_id: "c2", run_id: "bb" });
    end(p, { chat_id: "c2", run_id: "cc", status: "error" });
    (p.r.currentView as Ref<string>).value = "settings";
    end(p, { run_id: "dd" });
    p.r.currentView.value = "chat";
    focused = false;
    end(p, { run_id: "ee" });
    expect(p.notifyChatEnd.mock.calls).toEqual([
      ["c2", { title: "Two", failed: false, onScreen: false }],
      ["c2", { title: "Two", failed: true, onScreen: false }],
      ["c1", { title: "One", failed: false, onScreen: false }],
      ["c1", { title: "One", failed: false, onScreen: true }],
    ]);
  });

  it("stays quiet when another page of the browser watched or announced that end", () => {
    const p = page();
    focused = false;
    p.runs.onChatRun(run({ status: "done" }));
    // The page with the focus says so while this one waits.
    localStorage.setItem("elpis.seen_run", "aa");
    vi.advanceTimersByTime(1000);
    expect(p.notifyChatEnd).not.toHaveBeenCalled();
  });
});
