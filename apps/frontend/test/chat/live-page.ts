// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/live-page.ts — chat pages over one fake server that behaves like the real one: chats stored with the run of each turn, one answer at a time per chat, late pages refused; the test ends the answers and moves the clock. */
import { recordedRun, threadRuns } from "@elpis/common/thread-runs";
import * as Vue from "vue";
import { vi } from "vitest";

import { SessionManager } from "../../src/features/auth/session";
import { setupChat } from "../../src/features/chat/core/chat";
import type { ChatModules } from "../../src/features/chat/core/chat";
import type { ChatContext, ChatMessageData, ChatRootRefs } from "../../src/features/chat/core/types";
import { clientSurFetch, json } from "../aides";

export interface Stored {
  role: string;
  content: string;
  run_ids?: string[];
}

interface Post {
  messages: Stored[];
  is_continue: boolean;
  chat_id: string;
  run_id: string;
  known_runs: Record<string, boolean>;
  pinned_skills: string[];
  active_mcp_servers: { filter_categories?: string[] }[];
}

interface Reader {
  send(event: object): void;
  close(): void;
  cut(): void;
}

interface Run {
  id: string;
  asked: Stored[];
  readers: Reader[];
}

const MODULES = {
  sampling: () => ({
    showSamplingPanel: Vue.ref(false),
    samplingOverride: Vue.ref({}),
    loadEffectiveParams: () => undefined,
    _cleanSamplingOverride: () => null,
  }),
  voice: () => ({
    voiceState: Vue.ref("stopped"),
    cancelVoice: () => undefined,
    stopDictation: () => undefined,
    onAssistantStart: () => undefined,
    onAssistantStream: () => undefined,
    onAssistantToolStream: () => undefined,
    onAssistantFinal: () => undefined,
  }),
  images: () => ({ imageViewer: Vue.ref(null), closeImageViewer: () => undefined }),
} as unknown as ChatModules;

/** Moves the fake clock by small steps, so that streams and requests follow. */
export async function settle(ms = 100): Promise<void> {
  for (let t = 0; t < ms; t += 10) await vi.advanceTimersByTimeAsync(10);
}

/** An answer left open, and what writes in it. */
function openAnswer(signal?: AbortSignal | null): { response: Response; reader: Reader } {
  let ctl: ReadableStreamDefaultController<Uint8Array> | null = null;
  const body = new ReadableStream<Uint8Array>({ start: (c) => void (ctl = c) });
  const end = (error?: Error): void => {
    if (error) ctl?.error(error);
    else ctl?.close();
    ctl = null;
  };
  signal?.addEventListener("abort", () => end(new DOMException("Aborted", "AbortError")));
  return {
    response: new Response(body),
    reader: {
      send: (event) => ctl?.enqueue(new TextEncoder().encode(JSON.stringify(event) + "\n")),
      close: () => end(),
      cut: () => end(new TypeError("network error")),
    },
  };
}

/** Thread of a question answered by the run `run`. */
export const answered = (question: string, run: string): Stored[] => [
  { role: "user", content: question, run_ids: [recordedRun(run)] },
  { role: "assistant", content: question + " answered", run_ids: [recordedRun(run)] },
];

/** Chats of an account, by id. */
export function fakeServer(threads: Record<string, Stored[]>) {
  const runs = new Map<string, Run>();
  const posts: Post[] = [];

  /** Same refusals as the real route, in the same order. */
  function post(b: Post, signal?: AbortSignal | null): Response {
    posts.push(b);
    if (server.down) throw new TypeError("Failed to fetch");
    if (server.restarting) return json({ detail: "server_restarting" }, 503);
    const chat = b.chat_id || "new";
    if (runs.has(chat)) return json({ detail: "generation_running" }, 409);
    for (const [id, done] of threadRuns(threads[chat]))
      if (done ? !b.known_runs[id] : !(id in b.known_runs)) return json({ detail: "chat_changed" }, 409);
    const last = b.messages.findLastIndex((m) => m.role === "user");
    const run = { id: b.run_id, asked: b.messages, readers: [] as Reader[] };
    if (!b.is_continue)
      run.asked = b.messages.map((m, i) => (i === last ? { ...m, run_ids: [recordedRun(b.run_id)] } : m));
    threads[chat] = run.asked;
    runs.set(chat, run);
    const { response, reader } = openAnswer(signal);
    run.readers.push(reader);
    return response;
  }

  /** The answer under way in `chat` is stored as `content`; those who read it are told. */
  async function finish(chat: string, content: string): Promise<void> {
    const run = runs.get(chat);
    if (!run) throw new Error("no answer under way in " + chat);
    runs.delete(chat);
    const last = run.asked.at(-1);
    const before = last?.role === "assistant" ? last : null;
    const run_ids = [...(before?.run_ids ?? []), recordedRun(run.id)];
    const text = (before?.content ?? "") + content;
    threads[chat] = [
      ...run.asked.slice(0, before ? -1 : undefined),
      { role: "assistant", content: text, run_ids },
    ];
    for (const r of run.readers) {
      r.send({ type: "final", assistant: text, chat_id: chat, run_ids, metrics: null, persisted: true });
      r.close();
    }
    await settle();
  }

  const server = {
    threads,
    posts,
    /** Nothing answers. */
    down: false,
    /** It is about to stop: no new turn. */
    restarting: false,
    /** Id of the next chat created; without one, none is. */
    nextChat: "",
    /** The chats cannot be read. */
    unreadable: false,
    /** The stop requests fail. */
    deaf: false,
    /** Time before the answer to a turn, or a chat read, reaches the page. */
    postMs: 0,
    readMs: 0,
    /** Time a turn takes to reach the server, and a new chat to be created. */
    wayMs: 0,
    newMs: 0,
    end: (chat = "c1"): Promise<void> => finish(chat, "Done"),
    /** An event of the answer under way. */
    emit: async (event: object, chat = "c1"): Promise<void> => {
      runs.get(chat)?.readers.forEach((x) => x.send(event));
      await settle();
    },
    /** What the page has received so far of the answer under way. */
    write: (text: string, chat = "c1"): Promise<void> => server.emit({ type: "content_token", text }, chat),
    /** The connection of those who read the answer under way is lost; the answer goes on. */
    cut: (chat = "c1"): void => runs.get(chat)?.readers.forEach((x) => x.cut()),
    stored: (chat = "c1") => threads[chat]?.map((m) => m.content),
    /** What the page fetches itself: its turns, and the events of a run it joins. */
    async stream(url: string, init: RequestInit = {}): Promise<Response> {
      const chat = /^\/api\/chat\/([^/]+)\/run\/events/.exec(url)?.[1];
      if (chat) {
        const { response, reader } = openAnswer(init.signal);
        reader.send({ type: "replay_done" });
        runs.get(chat)?.readers.push(reader);
        return response;
      }
      if (server.wayMs) await new Promise((ok) => setTimeout(ok, server.wayMs));
      init.signal?.throwIfAborted();
      const response = post(JSON.parse(String(init.body)) as Post, init.signal);
      if (server.postMs) await new Promise((ok) => setTimeout(ok, server.postMs));
      init.signal?.throwIfAborted();
      return response;
    },
    async answer(url: string, init?: RequestInit): Promise<Response | null> {
      if (server.down) return null;
      if (url.startsWith("/api/llm/")) return json({});
      const chat = /^\/api\/chat\/([^/]+)\/generation-status$/.exec(url)?.[1];
      const run = chat ? runs.get(chat) : undefined;
      if (chat)
        return json({
          generation_running: run !== undefined,
          resumable: true,
          run_id: run?.id,
          base_count: run?.asked.length,
          user_message: run?.asked.at(-1)?.content,
        });
      if (url === "/api/chat/cancel") {
        if (server.deaf) return json({}, 500);
        const id = (JSON.parse(String(init?.body)) as { chat_id: string }).chat_id;
        if (runs.has(id)) void finish(id, "Stopped");
        return json({ status: "cancelled" });
      }
      if (url === "/api/saved/chats/new" && server.newMs)
        await new Promise((ok) => setTimeout(ok, server.newMs));
      if (url === "/api/saved/chats/new" && server.nextChat) {
        threads[server.nextChat] = [];
        return json({ id: server.nextChat });
      }
      const id = /^\/api\/saved\/chats\/(\w+)$/.exec(url)?.[1];
      if (!id || !threads[id]) return json({}, 404);
      const response = server.unreadable ? json({}, 500) : json({ id, title: id, messages: threads[id] });
      if (server.readMs) await new Promise((ok) => setTimeout(ok, server.readMs));
      return response;
    },
  };
  return server;
}

const scopes: Vue.EffectScope[] = [];

/** Fake clock, before each test. */
export function openBench(): void {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "performance"],
  });
}

/** Stops the pages and gives the clock back, after each test. */
export function closeBench(): void {
  for (const scope of scopes.splice(0)) scope.stop();
  vi.unstubAllGlobals();
  vi.useRealTimers();
}

export type FakeServer = ReturnType<typeof fakeServer>;

/** A page of the application, on `chat`; a blank one without. */
export async function livePage(server: FakeServer, chat = "c1") {
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => server.stream(url, init));
  const messages = Vue.ref<ChatMessageData[]>([]);
  const r = {
    user: Vue.ref(null),
    settings: Vue.ref({ enable_editor: false }),
    config: Vue.ref({ active_mcp_ids: [] }),
    messages,
    currentChatId: Vue.ref(null),
    inputMessage: Vue.ref(""),
    inputRef: Vue.ref(null),
    isStreaming: Vue.ref(false),
    currentView: Vue.ref("chat"),
    isUserScrolling: Vue.ref(false),
    features: Vue.ref({}),
  } as unknown as ChatRootRefs;
  const toasts: string[] = [];
  const context = {
    showToast: (m: string) => void toasts.push(m),
    http: clientSurFetch((url, init) => server.answer(url, init)),
    openConfirm: async () => true,
    openPrompt: async () => null,
    systemAlert: Vue.ref(null),
    liveLogs: Vue.ref(null),
  } as unknown as ChatContext;
  const scope = Vue.effectScope();
  scopes.push(scope);
  const api = scope.run(() => setupChat(new SessionManager(), r, context, MODULES))!;
  const page = {
    api,
    r,
    toasts,
    /** Sends what the composer holds, `text` written in it first. */
    async send(text = r.inputMessage.value): Promise<void> {
      r.inputMessage.value = text;
      void api.sendMessage();
      await settle();
    },
    async open(id: string): Promise<void> {
      void api.loadChat(id);
      await settle();
    },
    shown: () => messages.value.map((m) => m.content),
    /** What the composer holds: text, files, skills. */
    composer: () => [
      r.inputMessage.value,
      api.attachedFiles.value.map((x) => x.name),
      api.pinnedSkills.value.map((s) => s.name),
    ],
  };
  if (chat) await page.open(chat);
  return page;
}
