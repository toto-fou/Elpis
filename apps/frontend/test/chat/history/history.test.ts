// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/history/history.test.ts — historique : reconstruction d'une conversation (system, réflexion, multimodal, outils, compactions, gel), jetons de chargement et de session, suppression, actions groupées ; recherche différée. */
import * as Vue from "vue";
import { ref } from "vue";
import type { Ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { SessionManager } from "../../../src/features/auth/session";
import { createChatHistory } from "../../../src/features/chat/history/history";
import type {
  HistoryDeps,
  HistoryMessage,
  HistoryRefs,
  SavedChat,
} from "../../../src/features/chat/history/history";
import {
  openingChat,
  PRELOAD_DELAY_MS,
  KEPT_CHARS_MAX,
  KEPT_MAX,
  keptChat,
  keepChat,
  forgetChat,
  forgetPreload,
  preload,
} from "../../../src/features/chat/history/opening";
import {
  createChatSearch,
  SEARCH_DELAY_MS,
  HIGHLIGHT_DELAY_MS,
} from "../../../src/features/chat/history/search";
import { clientSurFetch, COMPTE_A, COMPTE_B, sessionDeTest } from "../../aides";

afterEach(() => {
  vi.useRealTimers();
  openingChat.value = null;
  forgetPreload();
  forgetChat();
});

const json = (corps: unknown, statut = 200): Response =>
  new Response(JSON.stringify(corps), { status: statut, headers: { "content-type": "application/json" } });

interface Options {
  courant?: string | null;
  fetch?: (url: string, init?: RequestInit) => Promise<Response | null>;
  deps?: Partial<HistoryDeps>;
  session?: SessionManager;
  confirmer?: boolean;
}

function monter(payload: unknown, o: Options = {}) {
  const journal: string[] = [];
  const toasts: {
    message: string;
    options?: { onAction?: () => void; onExpire?: () => void | Promise<void> };
  }[] = [];
  const confirmations: unknown[][] = [];
  const refs = {
    messages: ref<readonly HistoryMessage[]>([]),
    currentChatId: ref<string | null>(o.courant ?? null),
    currentChatTitle: ref(""),
    currentView: ref("accueil"),
    isStreaming: ref(false),
    isUserScrolling: ref(false),
    chats: ref<SavedChat[]>([
      { id: "c1", title: "A" },
      { id: "c2", title: "B" },
    ]),
    inputRef: ref<HTMLTextAreaElement | null>(null),
    attachedFiles: ref<unknown[]>([]),
    user: ref<unknown>({ id: 1 }),
  } satisfies HistoryRefs;
  const fakeFetch = async (url: string, init?: RequestInit): Promise<Response | null> => {
    journal.push(((init?.method as string) || "GET") + " " + url);
    if (o.fetch) return o.fetch(url, init);
    if (url.includes("generation-status")) return json({ generation_running: false });
    return json(payload);
  };
  const noop = (): void => {};
  const deps: HistoryDeps = {
    detachFromStream: () => journal.push("detach"),
    stopRunForChat: (id: string) => journal.push("stop " + id),
    _parseFileBlocks: (c: unknown) => ({ files: undefined, displayContent: c }),
    scrollToBottom: noop,
    _revokeAllWebShotBlobs: noop,
    _vsReset: noop,
    _vsInitTail: noop,
    ...o.deps,
  };
  const api = createChatHistory(
    Vue,
    refs,
    {
      http: clientSurFetch(fakeFetch, o.session ?? sessionDeTest()),
      showToast: (message, _type, options) => toasts.push({ message, options }),
      openConfirm: (...args) => {
        confirmations.push(args);
        return Promise.resolve(o.confirmer !== false);
      },
      openPrompt: () => Promise.resolve(null),
      showSidebar: ref(true),
    },
    deps,
  );
  return { api, refs, journal, toasts, confirmations };
}

const conv = (messages: unknown[], extra: Record<string, unknown> = {}) => ({
  id: "chat-1",
  title: "Essai",
  messages,
  ...extra,
});

async function charger(messages: unknown[], extra: Record<string, unknown> = {}): Promise<HistoryMessage[]> {
  const { api, refs } = monter(conv(messages, extra));
  await api.loadChat("chat-1");
  return [...refs.messages.value];
}

describe("historique : reconstruction d'une conversation", () => {
  it("aucun message system, entrées nulles écartées, payload sans messages accepté", async () => {
    const m = await charger([
      { role: "system", content: "x" },
      null,
      { role: "user", content: "bonjour" },
      { role: "system", content: "y" },
      { role: "assistant", content: "salut" },
    ]);
    expect(m.map((x) => x.role)).toEqual(["user", "assistant"]);
    const { api, refs } = monter({ id: "chat-1", title: "Neuf" });
    await api.loadChat("chat-1");
    expect(refs.messages.value).toEqual([]);
    expect(refs.currentChatId.value).toBe("chat-1");
  });

  it("chaque assistant garde sa réflexion ; chaîne vide sinon", async () => {
    const m = await charger([
      { role: "assistant", content: "a1", thinking: "vieille" },
      { role: "user", content: "u", thinking: "jamais" },
      { role: "assistant", content: "a2", thinking: "récente" },
      { role: "user", content: "après" },
    ]);
    expect(m[0]?.thinking).toBe("vieille");
    expect(m[1]?.thinking).toBe("");
    expect(m[2]?.thinking).toBe("récente");
    expect((await charger([{ role: "assistant", content: "a" }]))[0]?.thinking).toBe("");
  });

  it("tour coupé en pleine réflexion : message vide conservé, raisonnement réhydraté, thinking présent prioritaire", async () => {
    const m = await charger([
      { role: "user", content: "fais" },
      { role: "assistant", content: "", thinkingTruncated: true, resume_thinking: "j'en étais là" },
    ]);
    expect(m).toHaveLength(2);
    expect(m[1]).toMatchObject({
      thinking: "j'en étais là",
      resume_thinking: "j'en étais là",
      thinkingTruncated: true,
    });
    const v = await charger([
      {
        role: "assistant",
        content: "x",
        thinking: "le vrai",
        thinkingTruncated: true,
        resume_thinking: "repli",
      },
    ]);
    expect(v[0]?.thinking).toBe("le vrai");
    expect(
      (await charger([{ role: "assistant", content: "x", thinkingTruncated: true }]))[0]?.thinkingTruncated,
    ).toBe(undefined);
  });

  it("contenu multimodal : texte et images dans l'ordre, parties malformées ignorées, images déjà présentes gardées", async () => {
    const m = await charger([
      {
        role: "user",
        content: [
          { type: "image_url" },
          { type: "image_url", image_url: {} },
          { type: "image_url", image_url: { url: "u1" } },
          { type: "image_url", image_url: { url: "u2" } },
          { type: "text", text: "regarde" },
        ],
      },
      { role: "user", content: [{ type: "image_url", image_url: { url: "u3" } }] },
      {
        role: "user",
        images: [{ dataUrl: "deja" }],
        content: [{ type: "image_url", image_url: { url: "x" } }],
      },
    ]);
    expect(m[0]).toMatchObject({ content: "regarde", images: [{ dataUrl: "u1" }, { dataUrl: "u2" }] });
    expect(m[1]?.content).toBe("");
    expect(m[2]?.images).toEqual([{ dataUrl: "deja" }]);
  });

  it("tool_history : delta réhydraté, chaînage entre tours, historique vide sans étapes, marqueurs de troncature", async () => {
    const tour1 = [
      {
        role: "assistant",
        tool_calls: [{ id: "c1", function: { name: "shell", arguments: '{"cmd":"ls"}' } }],
      },
      { role: "tool", tool_call_id: "c1", content: "a.txt" },
    ];
    const tour2 = tour1.concat([
      {
        role: "assistant",
        tool_calls: [{ id: "c2", function: { name: "shell", arguments: '{"cmd":"pwd"}' } }],
      },
      { role: "tool", tool_call_id: "c2", content: "/work" },
    ]);
    const m = await charger([
      { role: "assistant", content: "un", tool_history: tour1, tool_history_delta: true },
      { role: "user", content: "encore" },
      { role: "assistant", content: "deux", tool_history: tour2 },
      { role: "assistant", content: "x", tool_history: [] },
      {
        role: "assistant",
        content: "y",
        isTruncated: true,
        toolLoopTruncated: true,
        toolLoopStats: { rounds: 12 },
        errorMessage: "plafond",
      },
    ]);
    expect(m[0]?.tool_history_delta).toBe(true);
    expect((m[0]?.toolSteps as unknown[]).length).toBe(1);
    expect((m[2]?.toolSteps as unknown[]).length).toBe(1);
    expect(m[3]?.toolSteps).toBeUndefined();
    expect(m[4]).toMatchObject({
      isTruncated: true,
      toolLoopTruncated: true,
      toolLoopStats: { rounds: 12 },
      errorMessage: "plafond",
    });
  });

  it("sous-agents : contexte à part de la consommation enregistrée, champs d'origine conservés", async () => {
    const m = await charger([
      {
        role: "assistant",
        content: "x",
        task_runs: [
          {
            agent: "a",
            context_tokens: 5000,
            input_tokens: 100,
            output_tokens: 50,
            cache_tokens: 80,
            result: "ok",
          },
          { agent: "b", input_tokens: 100, output_tokens: 50 },
          { agent: "c", context_tokens: 0, input_tokens: 7, output_tokens: 3 },
          { agent: "d" },
        ],
      },
    ]);
    const runs = m[0]?.taskRuns as { tokens?: number; agent: string; result?: string }[];
    expect(runs.map((r) => r.tokens)).toEqual([5000, undefined, undefined, undefined]);
    expect(runs[0]).toMatchObject({
      agent: "a",
      result: "ok",
      input_tokens: 100,
      output_tokens: 50,
      cache_tokens: 80,
    });
    expect(runs[1]).toMatchObject({ input_tokens: 100, output_tokens: 50 });
  });

  it("sous-agents : bloc du harnais persisté validé, bloc illisible retiré, ancien run sans bloc", async () => {
    const harness = {
      status: "done",
      tool_calls: 3,
      tool_calls_total: 3,
      iterations: 3,
      resumed: false,
      duration_s: 4,
      files_changed: [{ path: "a.ts", change: "modified" }],
      git: { commits: ["abc"] },
      errors: 0,
      read_only: false,
      report_chars: 20,
    };
    const m = await charger([
      {
        role: "assistant",
        content: "x",
        task_runs: [{ agent: "a", harness }, { agent: "b", harness: { status: "done" } }, { agent: "c" }],
      },
    ]);
    const runs = m[0]?.taskRuns as { agent: string; harness?: unknown }[];
    expect(runs[0]?.harness).toEqual(harness);
    expect(runs[1]).toMatchObject({ agent: "b" });
    expect("harness" in (runs[1] ?? {})).toBe(false);
    expect("harness" in (runs[2] ?? {})).toBe(false);
  });

  it("notices de compaction, compactions du tour replacées après leur round, aucune inventée", async () => {
    const th = [
      {
        role: "assistant",
        content: "",
        tool_calls: [{ id: "c1", type: "function", function: { name: "read_file", arguments: "{}" } }],
      },
      { role: "tool", tool_call_id: "c1", content: "a" },
      {
        role: "assistant",
        content: "",
        tool_calls: [{ id: "c2", type: "function", function: { name: "read_file", arguments: "{}" } }],
      },
      { role: "tool", tool_call_id: "c2", content: "b" },
    ];
    const m = await charger([
      { role: "notice", content: "", ts: 1700000000, tokens_after: 4096, summary: "résumé" },
      {
        role: "assistant",
        content: "fin",
        tool_history: th,
        tool_history_delta: true,
        pruned: 3,
        compactions: [
          { round: 1, reason: "threshold", threshold: 6000, tokens_before: 8000, tokens_after: 2000 },
        ],
      },
      { role: "assistant", content: "x", compactions: [] },
    ]);
    expect(m[0]).toMatchObject({ kind: "compaction", ts: 1700000000, tokens_after: 4096, summary: "résumé" });
    const etapes = m[1]?.toolSteps as HistoryMessage[];
    expect(
      etapes.map((s) => (s._kind === "compression" ? "compression" : `${String(s.name)}#${String(s.round)}`)),
    ).toEqual(["read_file#0", "compression", "read_file#1"]);
    const comp = etapes[1] as {
      status: string;
      reason: string;
      threshold: number;
      seg: number;
      stats: { ratio: number };
    };
    expect(comp).toMatchObject({ status: "done", reason: "threshold", threshold: 6000, seg: etapes[0]?.seg });
    expect(comp.stats.ratio).toBe(0.25);
    expect(m[1]?.pruned).toBe(3);
    expect(m[2]?.toolSteps).toBeUndefined();
  });

  it("tous les messages chargés sont gelés ; titre et vue posés ; fenêtre initialisée avant l'affectation", async () => {
    let tailleInit = -1;
    let affecte = -1;
    const { api, refs } = monter(
      conv(
        [
          { role: "user", content: "a" },
          { role: "assistant", content: "b" },
        ],
        { title: "Ma conv" },
      ),
      {
        deps: {
          _vsInitTail: (n: number) => {
            tailleInit = n;
            affecte = refs.messages.value.length;
          },
        },
      },
    );
    await api.loadChat("chat-1");
    expect(refs.messages.value.every((m) => Object.isFrozen(m))).toBe(true);
    expect([tailleInit, affecte]).toEqual([2, 0]);
    expect(refs.currentChatTitle.value).toBe("Ma conv");
    expect(refs.currentView.value).toBe("chat");
  });

  it("todos : liste soldée non re-semée, travail ouvert re-semé", async () => {
    let recu: unknown = null;
    const setTodoList = (l: readonly unknown[]) => {
      recu = l;
    };
    const a = monter(conv([], { todos: [{ status: "completed" }, { status: "cancelled" }] }), {
      deps: { setTodoList },
    });
    await a.api.loadChat("chat-1");
    expect(recu).toEqual([]);
    const todos = [{ status: "completed" }, { status: "pending" }];
    const b = monter(conv([], { todos }), { deps: { setTodoList } });
    await b.api.loadChat("chat-1");
    expect(recu).toEqual(todos);
  });
});

describe("historique : garde-fous de chargement", () => {
  it("seul le dernier chargement demandé écrit (réponse lente jetée)", async () => {
    let liberer: () => void = () => {};
    const attente = new Promise<void>((r) => {
      liberer = r;
    });
    const { api, refs } = monter(null, {
      fetch: async (url) => {
        if (url.includes("generation-status")) return json({});
        if (url.endsWith("/lent")) {
          await attente;
          return json(conv([{ role: "user", content: "LENT" }], { id: "lent" }));
        }
        return json(conv([{ role: "user", content: "RAPIDE" }], { id: "rapide" }));
      },
    });
    const premier = api.loadChat("lent");
    await api.loadChat("rapide");
    liberer();
    await premier;
    expect(refs.currentChatId.value).toBe("rapide");
    expect(refs.messages.value[0]?.content).toBe("RAPIDE");
  });

  it("une session changée pendant le chargement (déconnexion) n'écrit rien", async () => {
    const session = sessionDeTest();
    const { api, refs } = monter(null, {
      session,
      fetch: (url) => {
        if (url.includes("generation-status")) return Promise.resolve(json({}));
        session.end("logout");
        return Promise.resolve(json(conv([{ role: "user", content: "fuite" }])));
      },
    });
    await api.loadChat("chat-1");
    expect(refs.currentChatId.value).toBeNull();
    expect(refs.messages.value).toEqual([]);
  });

  it("conversation courante : aucun aller-retour sans force, relue avec force, puis rattachement au run en cours", async () => {
    const attach = vi.fn();
    const a = monter(conv([{ role: "user", content: "a" }]), { courant: "chat-1" });
    await a.api.loadChat("chat-1");
    expect(a.journal).toEqual([]);
    const b = monter(null, {
      courant: "chat-1",
      deps: { attachRun: attach },
      fetch: (url) =>
        Promise.resolve(
          url.includes("generation-status")
            ? json({ generation_running: true, resumable: true, run_id: "r1" })
            : json(conv([{ role: "user", content: "a" }])),
        ),
    });
    await b.api.loadChat("chat-1", { force: true });
    await vi.waitFor(() =>
      expect(attach).toHaveBeenCalledWith("chat-1", expect.objectContaining({ run_id: "r1" })),
    );
    // Read again in the background: the person stays on the page they opened.
    expect([a.refs.currentView.value, b.refs.currentView.value]).toEqual(["chat", "accueil"]);
    expect(b.journal).toContain("GET /api/saved/chats/chat-1");
    expect(b.journal.indexOf("detach")).toBeLessThan(b.journal.indexOf("GET /api/saved/chats/chat-1"));
  });

  it("questionnaire : gardé à la relecture de la même conversation, réinitialisé vers une autre", async () => {
    const reset = vi.fn();
    const a = monter(conv([{ role: "user", content: "a" }]), {
      courant: "chat-1",
      deps: { resetAskUser: reset },
    });
    await a.api.loadChat("chat-1", { force: true });
    expect(reset).not.toHaveBeenCalled();
    await a.api.loadChat("chat-2");
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it("une réponse en échec garde les messages affichés et prévient", async () => {
    const { api, refs, toasts } = monter(null, { fetch: () => Promise.resolve(json({}, 500)) });
    refs.messages.value = [Object.freeze({ role: "user", content: "déjà là" })];
    await api.loadChat("autre");
    expect(refs.messages.value[0]?.content).toBe("déjà là");
    expect(toasts[0]?.message).toContain("Conversation impossible à charger");
    expect(toasts[0]?.message).toContain("demandez à votre administrateur");
  });

  it("nouveau chat : vide la conversation, invalide un chargement en vol, purge l'instantané de session", async () => {
    let liberer: () => void = () => {};
    const attente = new Promise<void>((r) => {
      liberer = r;
    });
    const purge = vi.fn();
    const { api, refs } = monter(null, {
      fetch: async () => {
        await attente;
        return json(conv([{ role: "user", content: "tard" }]));
      },
    });
    const enVol = api.loadChat("chat-1");
    const historique = createChatHistory(
      Vue,
      refs,
      {
        http: clientSurFetch(() => null),
        showToast: () => {},
        openConfirm: () => Promise.resolve(true),
        openPrompt: () => Promise.resolve(null),
        showSidebar: ref(true),
        clearSavedSession: purge,
      },
      {
        detachFromStream: () => {},
        _parseFileBlocks: () => ({}),
        scrollToBottom: () => {},
        _revokeAllWebShotBlobs: () => {},
        _vsReset: () => {},
        _vsInitTail: () => {},
      },
    );
    await historique.startNewChat();
    await api.startNewChat();
    liberer();
    await enVol;
    expect(refs.messages.value).toEqual([]);
    expect(refs.currentChatId.value).toBeNull();
    expect(purge).toHaveBeenCalledOnce();
  });
});

describe("historique : ouverture d'une autre conversation", () => {
  const attendre = () => {
    let liberer: () => void = () => {};
    const attente = new Promise<void>((r) => {
      liberer = r;
    });
    return { attente, liberer };
  };
  const ancien = Object.freeze({ role: "user", content: "ancien fil" });

  it("la ligne est marquée aussitôt, le chat affiché ne change qu'à la réponse, le marqueur tombe ensuite", async () => {
    const { attente, liberer } = attendre();
    const { api, refs } = monter(null, {
      courant: "ancien",
      fetch: async (url) => {
        if (url.includes("generation-status")) return json({});
        await attente;
        return json(conv([{ role: "user", content: "nouveau fil" }], { id: "nouveau" }));
      },
    });
    refs.messages.value = [ancien];
    const ouverture = api.loadChat("nouveau");
    expect(openingChat.value).toBe("nouveau");
    expect(refs.currentChatId.value).toBe("ancien");
    expect(refs.messages.value[0]?.content).toBe("ancien fil");
    liberer();
    await ouverture;
    expect(openingChat.value).toBeNull();
    expect(refs.currentChatId.value).toBe("nouveau");
    expect(refs.messages.value[0]?.content).toBe("nouveau fil");
  });

  it("le rendu (blobs, fenêtre, graphiques) n'est remis à zéro qu'à l'échange, avant la fenêtre du nouveau fil", async () => {
    const { attente, liberer } = attendre();
    const ordre: string[] = [];
    const { api, refs } = monter(null, {
      courant: "ancien",
      deps: {
        detachFromStream: () => ordre.push("detach"),
        _revokeAllWebShotBlobs: () => ordre.push("blobs"),
        _vsReset: () => ordre.push("reset"),
        _vsInitTail: () => ordre.push("fenetre"),
        clearChartInstances: () => ordre.push("graphiques"),
      },
      fetch: async (url) => {
        ordre.push(url.includes("generation-status") ? "statut" : "requete");
        if (url.includes("generation-status")) return json({});
        await attente;
        return json(conv([{ role: "user", content: "x" }], { id: "nouveau" }));
      },
    });
    refs.messages.value = [ancien];
    const ouverture = api.loadChat("nouveau");
    await Promise.resolve();
    expect(ordre).toEqual(["detach", "requete"]);
    liberer();
    await ouverture;
    expect(ordre.slice(0, 7)).toEqual([
      "detach",
      "requete",
      "detach",
      "blobs",
      "reset",
      "graphiques",
      "fenetre",
    ]);
  });

  it("réponse en échec ou chat disparu : le fil affiché reste en place, rien n'est remis à zéro, le marqueur tombe", async () => {
    for (const statut of [404, 500]) {
      const reset = vi.fn();
      const blobs = vi.fn();
      const { api, refs, toasts } = monter(null, {
        courant: "ancien",
        deps: { _vsReset: reset, _revokeAllWebShotBlobs: blobs },
        fetch: () => Promise.resolve(json({}, statut)),
      });
      refs.messages.value = [ancien];
      const ouverture = api.loadChat("autre");
      expect(openingChat.value).toBe("autre");
      await ouverture;
      expect(openingChat.value).toBeNull();
      expect(refs.currentChatId.value).toBe("ancien");
      expect(refs.messages.value[0]?.content).toBe("ancien fil");
      expect(reset).not.toHaveBeenCalled();
      expect(blobs).not.toHaveBeenCalled();
      expect(toasts).toHaveLength(1);
    }
  });

  it("deux ouvertures de suite : le marqueur suit la dernière, la réponse lente ne l'efface pas ni ne gagne", async () => {
    const { attente, liberer } = attendre();
    const { api, refs } = monter(null, {
      courant: "ancien",
      fetch: async (url) => {
        if (url.includes("generation-status")) return json({});
        if (url.endsWith("/lent")) {
          await attente;
          return json(conv([{ role: "user", content: "LENT" }], { id: "lent" }));
        }
        return json(conv([{ role: "user", content: "RAPIDE" }], { id: "rapide" }));
      },
    });
    const premier = api.loadChat("lent");
    const second = api.loadChat("rapide");
    expect(openingChat.value).toBe("rapide");
    await second;
    expect(openingChat.value).toBeNull();
    liberer();
    await premier;
    expect(refs.currentChatId.value).toBe("rapide");
    expect(refs.messages.value[0]?.content).toBe("RAPIDE");
  });

  it("retour sur le chat affiché pendant l'ouverture d'un autre : l'ouverture est abandonnée", async () => {
    const { attente, liberer } = attendre();
    const { api, refs } = monter(null, {
      courant: "ancien",
      fetch: async (url) => {
        if (url.includes("generation-status")) return json({});
        await attente;
        return json(conv([{ role: "user", content: "tard" }], { id: "autre" }));
      },
    });
    refs.messages.value = [ancien];
    const ouverture = api.loadChat("autre");
    await api.loadChat("ancien");
    expect(openingChat.value).toBeNull();
    liberer();
    await ouverture;
    expect(refs.currentChatId.value).toBe("ancien");
    expect(refs.messages.value[0]?.content).toBe("ancien fil");
  });

  it("nouveau chat pendant l'ouverture : le marqueur tombe et la réponse tardive n'écrit rien", async () => {
    const { attente, liberer } = attendre();
    const { api, refs } = monter(null, {
      courant: "ancien",
      fetch: async () => {
        await attente;
        return json(conv([{ role: "user", content: "tard" }], { id: "autre" }));
      },
    });
    const ouverture = api.loadChat("autre");
    await api.startNewChat();
    expect(openingChat.value).toBeNull();
    liberer();
    await ouverture;
    expect(refs.currentChatId.value).toBeNull();
    expect(refs.messages.value).toEqual([]);
  });

  it("relecture du chat affiché (force) : pas de marqueur, remise à zéro immédiate comme avant", async () => {
    const ordre: string[] = [];
    const { api, refs } = monter(conv([{ role: "user", content: "a" }]), {
      courant: "chat-1",
      deps: { _vsReset: () => ordre.push("reset") },
      fetch: async (url) => {
        ordre.push("requete");
        return json(url.includes("generation-status") ? {} : conv([{ role: "user", content: "a" }]));
      },
    });
    const relecture = api.loadChat("chat-1", { force: true });
    expect(openingChat.value).toBeNull();
    expect(ordre[0]).toBe("reset");
    await relecture;
    expect(refs.currentChatId.value).toBe("chat-1");
  });

  it("session changée pendant l'ouverture : rien n'est remis à zéro, le marqueur tombe", async () => {
    const session = sessionDeTest();
    const reset = vi.fn();
    const { api, refs } = monter(null, {
      session,
      courant: "ancien",
      deps: { _vsReset: reset },
      fetch: () => {
        session.end("logout");
        return Promise.resolve(json(conv([{ role: "user", content: "fuite" }])));
      },
    });
    refs.messages.value = [ancien];
    await api.loadChat("autre");
    expect(openingChat.value).toBeNull();
    expect(reset).not.toHaveBeenCalled();
    expect(refs.messages.value[0]?.content).toBe("ancien fil");
  });
});

describe("historique : lecture lancée à l'appui", () => {
  it("le clic reprend la lecture de l'appui : une seule requête par ouverture", async () => {
    const session = sessionDeTest();
    const { api, journal, refs } = monter(conv([{ role: "user", content: "x" }], { id: "c2" }), {
      courant: "c1",
      session,
    });
    const fakeFetch = async (url: string): Promise<Response> => {
      journal.push("GET " + url);
      return json(conv([{ role: "user", content: "x" }], { id: "c2" }));
    };
    preload(clientSurFetch(fakeFetch, session), "c2", session.generation);
    await api.loadChat("c2");
    expect(journal.filter((j) => j === "GET /api/saved/chats/c2")).toHaveLength(1);
    expect(refs.currentChatId.value).toBe("c2");
  });

  it("la lecture n'est reprise qu'une fois, et seulement pour la même conversation", async () => {
    const session = sessionDeTest();
    const { api, journal } = monter(conv([], { id: "c2" }), { courant: "c1", session });
    const fakeFetch = async (url: string): Promise<Response> => {
      journal.push("préchargé " + url);
      return json(conv([], { id: "c2" }));
    };
    preload(clientSurFetch(fakeFetch, session), "c3", session.generation);
    await api.loadChat("c2");
    expect(journal).toContain("GET /api/saved/chats/c2");
    await api.loadChat("c3", { force: true });
    expect(journal.filter((j) => j.startsWith("GET /api/saved/chats/c3"))).toHaveLength(0);
    await api.loadChat("c3", { force: true });
    expect(journal.filter((j) => j.startsWith("GET /api/saved/chats/c3"))).toHaveLength(1);
  });

  it("appui relâché ailleurs ou clic trop tardif : la lecture est jetée au bout de deux secondes", async () => {
    vi.useFakeTimers();
    const session = sessionDeTest();
    const { api, journal } = monter(conv([], { id: "c2" }), { courant: "c1", session });
    preload(
      clientSurFetch(() => json(conv([{ role: "user", content: "jetée" }], { id: "c2" })), session),
      "c2",
      session.generation,
    );
    await vi.advanceTimersByTimeAsync(PRELOAD_DELAY_MS + 1);
    const ouverture = api.loadChat("c2");
    await vi.advanceTimersByTimeAsync(0);
    await ouverture;
    expect(journal).toContain("GET /api/saved/chats/c2");
  });

  it("session différente : la lecture d'une autre session n'est pas reprise", async () => {
    const session = sessionDeTest();
    const { api, journal } = monter(conv([], { id: "c2" }), { courant: "c1", session });
    preload(
      clientSurFetch(async () => json(conv([{ role: "user", content: "autre compte" }], { id: "c2" }))),
      "c2",
      session.generation - 1,
    );
    await api.loadChat("c2");
    expect(journal).toContain("GET /api/saved/chats/c2");
  });

  it("lecture en échec : l'échec est vu par le clic qui la reprend, pas par un rejet non traité", async () => {
    const session = sessionDeTest();
    const { api, toasts } = monter(null, { courant: "c1", session });
    preload(
      clientSurFetch(() => Promise.reject(new Error("réseau")), session),
      "c2",
      session.generation,
    );
    await api.loadChat("c2");
    expect(toasts[0]?.message).toContain("injoignable");
  });
});

describe("historique : lectures gardées (retour sans attente)", () => {
  /** Serveur de test : contenu par conversation, réponses retenues à la demande. */
  function serveur(contenus: Record<string, unknown>) {
    const retenues: (() => void)[] = [];
    let retenir = false;
    const fetch = async (url: string): Promise<Response> => {
      if (url.includes("generation-status")) return json({});
      const id = url.split("/").pop() ?? "";
      if (retenir) await new Promise<void>((r) => retenues.push(r));
      const c = contenus[id];
      return c === undefined ? json({}, 404) : json(c);
    };
    return {
      fetch,
      retenir: (v: boolean) => (retenir = v),
      liberer: () => retenues.splice(0).forEach((r) => r()),
    };
  }
  const A = conv([{ role: "user", content: "fil A" }], { id: "c1", title: "A", updated_at: 10 });
  const B = conv([{ role: "user", content: "fil B" }], { id: "c2", title: "B", updated_at: 20 });

  async function ouvrirPuisQuitter(o: Options = {}) {
    const srv = serveur({ c1: A, c2: B });
    const fenetre = vi.fn();
    const modeles = vi.fn();
    const m = monter(null, {
      fetch: srv.fetch,
      ...o,
      deps: { _vsInitTail: fenetre, loadAvailableModels: modeles, ...o.deps },
    });
    m.refs.chats.value = [
      { id: "c1", title: "A", updated_at: 10 },
      { id: "c2", title: "B", updated_at: 20 },
    ];
    await m.api.loadChat("c1");
    await m.api.loadChat("c2");
    fenetre.mockClear();
    return { ...m, srv, fenetre, modeles };
  }

  it("retour sur la précédente : fil affiché avant la réponse, rien n'est reposé si elle est identique, aucune relecture des modèles", async () => {
    const { api, refs, srv, fenetre, modeles, journal } = await ouvrirPuisQuitter();
    srv.retenir(true);
    const retour = api.loadChat("c1");
    expect(refs.currentChatId.value).toBe("c1");
    expect(refs.currentChatTitle.value).toBe("A");
    expect(refs.messages.value[0]?.content).toBe("fil A");
    expect(openingChat.value).toBeNull();
    const affiches = refs.messages.value;
    srv.liberer();
    await retour;
    expect(refs.messages.value).toBe(affiches);
    expect(fenetre).toHaveBeenCalledTimes(1);
    expect(journal.filter((l) => l === "GET /api/saved/chats/c1")).toHaveLength(2);
    await vi.waitFor(() => expect(journal).toContain("GET /api/chat/c1/generation-status"));
    await api.startNewChat();
    expect(modeles).not.toHaveBeenCalled();
  });

  it("réponse différente (autre onglet) : le fil affiché est remplacé par celui du serveur", async () => {
    const contenus: Record<string, unknown> = { c1: A, c2: B };
    const srv = serveur(contenus);
    const { api, refs } = monter(null, { fetch: srv.fetch });
    await api.loadChat("c1");
    await api.loadChat("c2");
    contenus.c1 = conv([{ role: "user", content: "fil A modifié" }], {
      id: "c1",
      title: "A",
      updated_at: 10,
    });
    srv.retenir(true);
    const retour = api.loadChat("c1");
    expect(refs.messages.value[0]?.content).toBe("fil A");
    srv.liberer();
    await retour;
    expect(refs.messages.value[0]?.content).toBe("fil A modifié");
  });

  it("fil touché avant de partir (envoi, édition) ou flux en cours : pas d'aperçu au retour", async () => {
    for (const toucher of ["ajout", "remplacement", "flux"] as const) {
      const srv = serveur({ c1: A, c2: B });
      const { api, refs } = monter(null, { fetch: srv.fetch });
      await api.loadChat("c1");
      const liste = refs.messages.value as HistoryMessage[];
      if (toucher === "ajout") liste.push({ role: "user", content: "nouveau" });
      if (toucher === "remplacement") liste.splice(0, 1, Object.freeze({ role: "user", content: "édité" }));
      if (toucher === "flux") refs.isStreaming.value = true;
      await api.loadChat("c2");
      refs.isStreaming.value = false;
      srv.retenir(true);
      const retour = api.loadChat("c1");
      expect(openingChat.value).toBe("c1");
      expect(refs.currentChatId.value).toBe("c2");
      srv.liberer();
      await retour;
      expect(refs.currentChatId.value).toBe("c1");
    }
  });

  it("date de la liste plus récente, renommage, suppression, autre session ou déconnexion : la lecture gardée n'est pas reprise", async () => {
    const cas: ((m: Awaited<ReturnType<typeof ouvrirPuisQuitter>>) => Promise<void> | void)[] = [
      (m) => {
        m.refs.chats.value = [{ id: "c1", title: "A", updated_at: 11 }];
      },
      async (m) => {
        await m.api._doRenameChat("c1", "A2");
      },
      async (m) => {
        await m.api.deleteChat("c1");
        m.toasts[0]?.options?.onAction?.();
      },
      (m) => {
        m.refs.user.value = null;
      },
    ];
    for (const preparer of cas) {
      const m = await ouvrirPuisQuitter();
      await preparer(m);
      m.srv.retenir(true);
      const retour = m.api.loadChat("c1");
      expect(m.refs.currentChatId.value).toBe("c2");
      m.srv.liberer();
      await retour;
    }
    const session = sessionDeTest();
    const m = await ouvrirPuisQuitter({ session });
    session.end("logout");
    session.open(COMPTE_A);
    m.srv.retenir(true);
    const retour = m.api.loadChat("c1");
    expect(m.refs.currentChatId.value).toBe("c2");
    m.srv.liberer();
    await retour;
    expect(m.refs.currentChatId.value).toBe("c1");
  });

  it("conversation supprimée ailleurs pendant l'aperçu : message, nouveau chat, liste relue", async () => {
    const contenus: Record<string, unknown> = { c1: A, c2: B };
    const srv = serveur(contenus);
    const { api, refs, toasts, journal } = monter(null, { fetch: srv.fetch });
    await api.loadChat("c1");
    await api.loadChat("c2");
    delete contenus.c1;
    await api.loadChat("c1");
    expect(toasts.map((t) => t.message)).toEqual(["Cette conversation n’existe plus."]);
    expect(refs.currentChatId.value).toBeNull();
    expect(refs.messages.value).toEqual([]);
    expect(journal).toContain("GET /api/saved/chats?archived=0");
  });

  it("envoi parti depuis l'aperçu avant la réponse : le fil n'est pas remplacé ; réponse lente d'un aperçu quitté jetée", async () => {
    const contenus: Record<string, unknown> = { c1: A, c2: B };
    const srv = serveur(contenus);
    const { api, refs } = monter(null, { fetch: srv.fetch });
    await api.loadChat("c1");
    await api.loadChat("c2");
    contenus.c1 = conv([{ role: "user", content: "autre version" }], {
      id: "c1",
      title: "A",
      updated_at: 10,
    });
    srv.retenir(true);
    const retour = api.loadChat("c1");
    refs.isStreaming.value = true;
    srv.liberer();
    await retour;
    expect(refs.messages.value[0]?.content).toBe("fil A");
    srv.retenir(false);
    refs.isStreaming.value = false;
    // Course : aperçu de c1 puis aussitôt de c2 ; la réponse lente de c1 n'écrit rien.
    await api.loadChat("c2");
    await api.loadChat("c1");
    await api.loadChat("c2");
    srv.retenir(true);
    const lent = api.loadChat("c1");
    expect(refs.messages.value[0]?.content).toBe("autre version");
    const vite = api.loadChat("c2");
    expect(refs.currentChatId.value).toBe("c2");
    srv.liberer();
    await Promise.all([lent, vite]);
    expect(refs.currentChatId.value).toBe("c2");
    expect(refs.messages.value[0]?.content).toBe("fil B");
  });

  it("retour sur un aperçu pendant l'ouverture d'une autre : l'aperçu est relu du serveur et la génération sondée", async () => {
    const contenus: Record<string, unknown> = {
      c1: A,
      c2: B,
      c3: conv([{ role: "user", content: "fil C" }], { id: "c3" }),
    };
    const srv = serveur(contenus);
    const { api, refs, journal } = monter(null, { fetch: srv.fetch });
    refs.chats.value = [
      { id: "c1", title: "A", updated_at: 10 },
      { id: "c2", title: "B", updated_at: 20 },
    ];
    await api.loadChat("c1");
    await api.loadChat("c2");
    // Autre onglet : A a reçu une réponse sans que la liste locale le sache.
    contenus.c1 = conv(
      [
        { role: "user", content: "fil A" },
        { role: "assistant", content: "réponse venue d'ailleurs" },
      ],
      { id: "c1", title: "A", updated_at: 10 },
    );
    srv.retenir(true);
    const apercu = api.loadChat("c1");
    expect(refs.messages.value).toHaveLength(1);
    const autre = api.loadChat("c3");
    const retour = api.loadChat("c1");
    srv.retenir(false);
    srv.liberer();
    await Promise.all([apercu, autre, retour]);
    await vi.waitFor(() =>
      expect(journal.filter((l) => l === "GET /api/chat/c1/generation-status").length).toBeGreaterThan(1),
    );
    expect(refs.currentChatId.value).toBe("c1");
    expect(refs.messages.value).toHaveLength(2);
  });

  it("bornes : cinq conversations au plus, taille totale plafonnée, une lecture trop grande n'est pas gardée", () => {
    for (let i = 0; i < KEPT_MAX + 2; i++) keepChat("k" + i, 0, "x", 1);
    expect(keptChat("k0", 0, null)).toBeNull();
    expect(keptChat("k1", 0, null)).toBeNull();
    expect(keptChat("k2", 0, 1)).toBe("x");
    forgetChat();
    const moitie = "y".repeat(KEPT_CHARS_MAX / 2);
    keepChat("a", 0, moitie, 1);
    keepChat("b", 0, moitie, 1);
    keepChat("c", 0, "z", 1);
    expect(keptChat("a", 0, null)).toBeNull();
    expect(keptChat("b", 0, null)).toBe(moitie);
    keepChat("geant", 0, "g".repeat(KEPT_CHARS_MAX + 1), 1);
    expect(keptChat("geant", 0, null)).toBeNull();
    keepChat("autre", 1, "s", 1);
    expect(keptChat("b", 0, null)).toBeNull();
  });
});

describe("historique : suppression et actions groupées", () => {
  it("chat courant en génération : run arrêté avant le retrait, DELETE seulement à l'expiration du toast", async () => {
    const { api, refs, journal, toasts } = monter(null, {
      courant: "c1",
      fetch: () => Promise.resolve(json({})),
    });
    await api.deleteChat("c1");
    expect(journal[0]).toBe("stop c1");
    expect(journal.indexOf("detach")).toBeGreaterThan(0);
    expect(refs.chats.value.map((c) => c.id)).toEqual(["c2"]);
    expect(refs.currentChatId.value).toBeNull();
    expect(journal.some((l) => l.startsWith("DELETE"))).toBe(false);
    await toasts[0]?.options?.onExpire?.();
    expect(journal).toContain("DELETE /api/saved/chats/c1");
  });

  it("chat non courant : son run est arrêté, le courant n'est pas détaché ; annuler restaure sans requête", async () => {
    const { api, refs, journal, toasts } = monter(null, { courant: "c1" });
    await api.deleteChat("c2");
    expect(journal).toEqual(["stop c2"]);
    expect(refs.currentChatId.value).toBe("c1");
    toasts[0]?.options?.onAction?.();
    expect(refs.chats.value.map((c) => c.id)).toEqual(["c1", "c2"]);
  });

  it("supprimer : la confirmation s'ouvre sans attendre les tâches de fond, leur nombre arrive sur sa propre ligne", async () => {
    const reponses: ((n: number) => void)[] = [];
    const { api, confirmations } = monter(null, {
      confirmer: false,
      deps: { countActiveJobs: () => new Promise<number>((r) => reponses.push(r)) },
    });
    void api.deleteChat("c1");
    expect(confirmations[0]?.slice(0, 4)).toEqual([
      "Supprimer la conversation ?",
      "Ses fichiers joints seront effacés. Vous pourrez l’annuler quelques secondes.",
      true,
      "Supprimer",
    ]);
    reponses[0]?.(2);
    expect(await confirmations[0]?.[5]).toBe("2 tâches de fond seront arrêtées.");
    api.toggleChatSelectMode();
    api.toggleChatSelect("c1");
    void api.bulkDeleteChats();
    expect(confirmations[1]?.[1]).toBe(
      "Leurs fichiers joints seront effacés. Cette action est irréversible.",
    );
    reponses[1]?.(1);
    expect(await confirmations[1]?.[5]).toBe("1 tâche de fond sera arrêtée.");
    void api.deleteChat("c2");
    reponses[2]?.(0);
    expect(await confirmations[2]?.[5]).toBe("");
  });

  it("chats being deleted together cannot be opened again, until the server refuses", async () => {
    let answer: (r: Response) => void = () => {};
    const m = monter(null, {
      fetch: (url) =>
        url.endsWith("/delete-batch")
          ? new Promise<Response>((r) => (answer = r))
          : Promise.resolve(json({ items: [] })),
    });
    m.api.toggleChatSelectMode();
    m.api.toggleChatSelect("c1");
    const deletion = m.api.bulkDeleteChats();
    await vi.waitFor(() => expect(m.journal).toContain("POST /api/saved/chats/delete-batch"));
    await m.api.loadChat("c1");
    expect(m.journal).not.toContain("GET /api/saved/chats/c1");
    answer(json({ detail: "x" }, 500));
    await deletion;
    await m.api.loadChat("c1");
    expect(m.journal).toContain("GET /api/saved/chats/c1");
  });

  it("an archived chat opened by its address, absent from the list, can be deleted", async () => {
    const m = monter(null, { courant: "old", fetch: () => Promise.resolve(json({})) });
    await m.api.deleteChat("old");
    expect(m.refs.currentChatId.value).toBeNull();
    expect(m.refs.chats.value).toHaveLength(2);
    await m.toasts[0]?.options?.onExpire?.();
    expect(m.journal).toContain("DELETE /api/saved/chats/old");
  });

  it("chats deleted in Settings: the thread shown leaves only when it is one of them", () => {
    const m = monter(null, { courant: "old" });
    m.api.leaveDeletedChats();
    m.api.leaveDeletedChats(["c1"]);
    m.refs.chats.value.push({ id: "old", title: "Kept", archived: true } as never);
    m.api.leaveDeletedChats();
    expect(m.refs.currentChatId.value).toBe("old");
    m.api.leaveDeletedChats(["old"]);
    expect(m.refs.currentChatId.value).toBeNull();
    m.refs.currentChatId.value = "c1";
    m.api.leaveDeletedChats();
    expect(m.refs.currentChatId.value).toBeNull();
  });

  it("a chat gone meanwhile: the thread is left after a reload of the tab, kept after a turn", async () => {
    const m = monter(null, {
      courant: "c1",
      fetch: (url) => Promise.resolve(url.endsWith("/c1") ? json({ detail: "x" }, 404) : json({ items: [] })),
    });
    await m.api.loadChat("c1", { force: true });
    expect(m.refs.currentChatId.value).toBe("c1");
    await m.api.loadChat("c1", { force: true, resumed: true });
    expect(m.refs.currentChatId.value).toBeNull();
  });

  it("confirmation refusée : rien n'est arrêté ni retiré ; sans stopRunForChat la suppression marche encore", async () => {
    const a = monter(null, { courant: "c1", confirmer: false });
    await a.api.deleteChat("c1");
    expect(a.journal).toEqual([]);
    expect(a.refs.chats.value).toHaveLength(2);
    const b = monter(null, { courant: "c2", deps: { stopRunForChat: null } });
    await b.api.deleteChat("c2");
    expect(b.refs.chats.value.map((c) => c.id)).toEqual(["c1"]);
    await b.toasts[0]?.options?.onExpire?.();
  });

  it("archiver : sans question, retrait aussitôt, « Annuler » désarchive et remet la conversation à sa place", async () => {
    // Une confirmation refusée bloquerait l'archivage : il passe quand même, donc sans question.
    const { api, refs, journal, toasts } = monter(null, {
      courant: "c2",
      confirmer: false,
      fetch: () => Promise.resolve(json({})),
    });
    await api.archiveChat("c1");
    expect(journal).toContain("POST /api/saved/chats/c1/archive");
    expect(refs.chats.value.map((c) => c.id)).toEqual(["c2"]);
    expect(toasts[0]?.message).toBe("« A » archivée");
    toasts[0]?.options?.onAction?.();
    await vi.waitFor(() => expect(refs.chats.value.map((c) => c.id)).toEqual(["c1", "c2"]));
    expect(journal).toContain("POST /api/saved/chats/c1/unarchive");
  });

  it("archiver : la ligne part avant la réponse ; « Annuler » attend l'archivage avant de désarchiver", async () => {
    let repondre: (r: Response) => void = () => {};
    const { api, refs, journal, toasts } = monter(null, {
      fetch: (url) =>
        url.endsWith("/archive") ? new Promise<Response>((r) => (repondre = r)) : Promise.resolve(json({})),
    });
    const list = refs.chats.value;
    const archivage = api.archiveChat("c2");
    expect(refs.chats.value.map((c) => c.id)).toEqual(["c1"]);
    // A new list: the search under way drops its reply, where the chat still was.
    expect(refs.chats.value).not.toBe(list);
    expect(toasts[0]?.message).toBe("« B » archivée");
    toasts[0]?.options?.onAction?.();
    await Promise.resolve();
    expect(journal.some((l) => l.endsWith("/unarchive"))).toBe(false);
    repondre(json({}));
    await archivage;
    await vi.waitFor(() => expect(refs.chats.value.map((c) => c.id)).toEqual(["c1", "c2"]));
    expect(journal.indexOf("POST /api/saved/chats/c2/archive")).toBeLessThan(
      journal.indexOf("POST /api/saved/chats/c2/unarchive"),
    );
  });

  it("archiver refusé par le serveur : la ligne revient à sa place, la conversation courante est rouverte, message d'erreur", async () => {
    for (const [echec, message] of [
      [
        () => Promise.resolve(json({}, 500)),
        "Archivage non confirmé : vérifiez la liste ou demandez à votre administrateur.",
      ],
      [() => Promise.reject(new Error("réseau")), "Erreur réseau"],
    ] as const) {
      const { api, refs, journal, toasts } = monter(conv([{ role: "user", content: "x" }], { id: "c1" }), {
        courant: "c1",
        fetch: (url) =>
          url.endsWith("/archive")
            ? echec()
            : Promise.resolve(
                json(
                  url.includes("generation-status")
                    ? {}
                    : conv([{ role: "user", content: "x" }], { id: "c1" }),
                ),
              ),
      });
      await api.archiveChat("c1");
      expect(refs.chats.value.map((c) => c.id)).toEqual(["c1", "c2"]);
      expect(toasts.map((t) => t.message)).toEqual(["« A » archivée", message]);
      await vi.waitFor(() => expect(refs.currentChatId.value).toBe("c1"));
      expect(journal).toContain("GET /api/saved/chats/c1");
      // « Annuler » après un refus : rien à défaire, aucune requête.
      toasts[0]?.options?.onAction?.();
      await Promise.resolve();
      expect(journal.some((l) => l.endsWith("/unarchive"))).toBe(false);
    }
  });

  it("archiver refusé tard : passé sur une autre conversation ou avec une pièce jointe dans le chat neuf, l'utilisateur y reste", async () => {
    for (const ailleurs of ["autre conversation", "pièce jointe"] as const) {
      let refuser: (r: Response) => void = () => {};
      const { api, refs, toasts } = monter(null, {
        courant: "c1",
        fetch: (url, init) => {
          if (url.endsWith("/archive") && init?.method === "POST")
            return new Promise<Response>((r) => (refuser = r));
          if (url.includes("generation-status")) return Promise.resolve(json({}));
          return Promise.resolve(json(conv([{ role: "user", content: "x" }], { id: url.split("/").pop() })));
        },
      });
      const archivage = api.archiveChat("c1");
      expect(refs.currentChatId.value).toBeNull();
      if (ailleurs === "autre conversation") await api.loadChat("c2");
      else refs.attachedFiles.value = [{ name: "a.txt" }];
      const avant = refs.currentChatId.value;
      refuser(json({}, 500));
      await archivage;
      await new Promise((r) => setTimeout(r, 0));
      expect(toasts.map((t) => t.message)).toContain(
        "Archivage non confirmé : vérifiez la liste ou demandez à votre administrateur.",
      );
      expect(refs.currentChatId.value).toBe(avant);
      expect(refs.chats.value.map((c) => c.id)).toEqual(["c1", "c2"]);
      if (ailleurs === "pièce jointe") expect(refs.attachedFiles.value).toHaveLength(1);
    }
  });

  it("another account logged in before the delete toast ends: no DELETE under it, « Annuler » restores nothing", async () => {
    const session = sessionDeTest();
    const { api, refs, journal, toasts } = monter(null, {
      courant: "c2",
      session,
      fetch: () => Promise.resolve(json({})),
    });
    await api.deleteChat("c1");
    session.end("logout");
    session.open(COMPTE_B);
    refs.chats.value = [{ id: "b1", title: "Z" }];
    await toasts[0]?.options?.onExpire?.();
    expect(journal.some((l) => l.startsWith("DELETE"))).toBe(false);
    toasts[0]?.options?.onAction?.();
    expect(refs.chats.value.map((c) => c.id)).toEqual(["b1"]);
    expect(toasts.map((t) => t.message)).toEqual(["Conversation supprimée"]);
  });

  it("archive undone after a search found the chat again among the archives: one row, active", async () => {
    const { api, refs, toasts } = monter(null, { courant: "c2", fetch: () => Promise.resolve(json({})) });
    const states = (): unknown[] => refs.chats.value.map((c) => [c.id, !!c["archived"]]);
    await api.archiveChat("c1");
    refs.chats.value.push({ id: "c1", title: "A", archived: true });
    toasts[0]?.options?.onAction?.();
    await vi.waitFor(() =>
      expect(states()).toEqual([
        ["c1", false],
        ["c2", false],
      ]),
    );
    api.toggleChatSelectMode();
    api.toggleChatSelect("c1");
    await api.bulkArchiveChats();
    refs.chats.value.push({ id: "c1", title: "A", archived: true });
    toasts.at(-1)?.options?.onAction?.();
    await vi.waitFor(() =>
      expect(states()).toEqual([
        ["c2", false],
        ["c1", false],
      ]),
    );
  });

  it("an archived chat, found or opened by its link, stays known when the list is read again; restored, it is active", async () => {
    let active = [{ id: "c1", title: "A" }];
    const batches: unknown[] = [];
    const { api, refs, journal, toasts } = monter(null, {
      fetch: (url, init) => {
        if (url.endsWith("/archive-batch")) batches.push(JSON.parse(String(init?.body)));
        return Promise.resolve(
          json(
            url.endsWith("/old")
              ? conv([], { id: "old", title: "Old", updated_at: 5, archived: true, project_id: null })
              : { items: active },
          ),
        );
      },
    });
    await api.loadChat("old");
    expect([api.isArchived("old"), api.isArchived("c1"), api.isArchived(null)]).toEqual([true, false, false]);
    await api.loadChatsList();
    expect(refs.chats.value.map((c) => c.id)).toEqual(["c1", "old"]);
    // Ticked with the others, it is not archived again: undoing would restore it.
    ["c1", "old"].forEach((id) => api.toggleChatSelect(id));
    await api.bulkArchiveChats();
    expect(batches).toEqual([{ ids: ["c1"] }]);
    toasts.length = 0;
    active = [...active, { id: "old", title: "Old" }];
    await api.restoreChat("old");
    await vi.waitFor(() => expect(api.isArchived("old")).toBe(false));
    expect(journal).toContain("POST /api/saved/chats/old/unarchive");
    expect(refs.chats.value.map((c) => c.id)).toEqual(["c1", "old"]);
    expect(toasts.map((t) => t.message)).toEqual(["Conversation restaurée"]);
  });

  it("a chat that no longer exists leaves the list, archived or not", async () => {
    const { api, refs } = monter(null, {
      fetch: (url) =>
        Promise.resolve(url.endsWith("/old") ? json({}, 404) : json({ items: [{ id: "c1", title: "A" }] })),
    });
    refs.chats.value.push({ id: "old", title: "Old", archived: true });
    await api.loadChat("old");
    await vi.waitFor(() => expect(refs.chats.value.map((c) => c.id)).toEqual(["c1"]));
  });

  it("a chat out of the list is deleted all the same", async () => {
    const { api, refs, journal, toasts } = monter(null, {
      courant: "new",
      fetch: () => Promise.resolve(json({})),
    });
    await api.deleteChat("new");
    expect(refs.currentChatId.value).toBeNull();
    toasts[0]?.options?.onAction?.();
    expect(refs.chats.value.map((c) => c.id)).toEqual(["c1", "c2"]);
    await api.deleteChat("new");
    await toasts.at(-1)?.options?.onExpire?.();
    expect(journal).toContain("DELETE /api/saved/chats/new");
  });

  it("archive undone after a session change: no unarchive sent, the former row not put back", async () => {
    const session = sessionDeTest();
    const { api, refs, journal, toasts } = monter(null, {
      courant: "c2",
      session,
      fetch: () => Promise.resolve(json({})),
    });
    await api.archiveChat("c1");
    session.end("logout");
    session.open(COMPTE_B);
    refs.chats.value = [{ id: "b1", title: "Z" }];
    toasts[0]?.options?.onAction?.();
    await new Promise((r) => setTimeout(r, 0));
    expect(journal.some((l) => l.endsWith("/unarchive"))).toBe(false);
    expect(refs.chats.value.map((c) => c.id)).toEqual(["b1"]);
  });

  it("archive answered after a session change: the row is not put back, nothing is shown", async () => {
    let answer: (r: Response) => void = () => {};
    const session = sessionDeTest();
    const { api, refs, toasts } = monter(null, {
      session,
      fetch: (url) =>
        url.endsWith("/archive") ? new Promise<Response>((r) => (answer = r)) : Promise.resolve(json({})),
    });
    const archiving = api.archiveChat("c1");
    session.end("logout");
    session.open(COMPTE_B);
    refs.chats.value = [{ id: "b1", title: "Z" }];
    answer(json({}, 500));
    await archiving;
    expect(refs.chats.value.map((c) => c.id)).toEqual(["b1"]);
    expect(toasts.map((t) => t.message)).toEqual(["« A » archivée"]);
  });

  it("renommer : titre posé avant la réponse, ancien titre et message d'erreur si le serveur refuse", async () => {
    let repondre: (r: Response) => void = () => {};
    const { api, refs, toasts } = monter(null, {
      courant: "c1",
      fetch: () => new Promise<Response>((r) => (repondre = r)),
    });
    refs.currentChatTitle.value = "A";
    const ok = api._doRenameChat("c1", "  Nouveau  ");
    expect(refs.chats.value[0]?.title).toBe("Nouveau");
    expect(refs.currentChatTitle.value).toBe("Nouveau");
    repondre(json({}));
    expect(await ok).toBe(true);
    expect(refs.chats.value[0]?.title).toBe("Nouveau");
    const refus = api._doRenameChat("c1", "Refusé");
    expect(refs.currentChatTitle.value).toBe("Refusé");
    repondre(json({}, 500));
    expect(await refus).toBe(false);
    expect(refs.chats.value[0]?.title).toBe("Nouveau");
    expect(refs.currentChatTitle.value).toBe("Nouveau");
    expect(toasts.map((t) => t.message)).toEqual([
      "Renommage non confirmé : vérifiez la liste ou demandez à votre administrateur.",
    ]);
  });

  it("server failures of history mutations are unconfirmed; a refusal keeps its own text", async () => {
    const CHECK = " : vérifiez la liste ou demandez à votre administrateur.";
    const failing = (): Promise<Response> => Promise.resolve(json({ detail: "trace" }, 500));
    const rename = monter(null, { fetch: failing });
    await rename.api._doRenameChat("c1", "Nouveau");
    const remove = monter(null, { fetch: failing });
    await remove.api.deleteChat("c1");
    await remove.toasts[0]?.options?.onExpire?.();
    const batch = monter(null, {
      fetch: (url) => (url.includes("-batch") ? failing() : Promise.resolve(json({ items: [] }))),
    });
    batch.api.toggleChatSelectMode();
    batch.api.toggleChatSelect("c2");
    await batch.api.bulkArchiveChats();
    batch.api.toggleChatSelectMode();
    batch.api.toggleChatSelect("c1");
    await batch.api.bulkDeleteChats();
    const undo = monter(null, {
      fetch: (url) => Promise.resolve(url.endsWith("/unarchive") ? json({}, 502) : json({ items: [] })),
    });
    await undo.api.archiveChat("c1");
    undo.toasts[0]?.options?.onAction?.();
    await vi.waitFor(() => expect(undo.toasts).toHaveLength(2));
    expect([rename, remove, batch, undo].flatMap((m) => m.toasts.map((t) => t.message))).toEqual([
      "Renommage non confirmé" + CHECK,
      "Conversation supprimée",
      "Suppression non confirmée" + CHECK,
      "Archivage non confirmé" + CHECK,
      "Suppression non confirmée" + CHECK,
      "« A » archivée",
      "Restauration non confirmée" + CHECK,
    ]);
    const refused = monter(null, { fetch: () => Promise.resolve(json({ detail: "chat not found" }, 404)) });
    await refused.api._doRenameChat("c1", "Nouveau");
    expect(refused.toasts.map((t) => t.message)).toEqual(["Renommage impossible"]);
  });

  it("renommer : un refus tardif n'écrase pas un titre posé entre-temps", async () => {
    const reponses: ((r: Response) => void)[] = [];
    const { api, refs } = monter(null, { fetch: () => new Promise<Response>((r) => reponses.push(r)) });
    const premier = api._doRenameChat("c2", "Un");
    const second = api._doRenameChat("c2", "Deux");
    reponses[0]?.(json({}, 500));
    await premier;
    expect(refs.chats.value[1]?.title).toBe("Deux");
    reponses[1]?.(json({}));
    expect(await second).toBe(true);
  });

  it("archiver une sélection : sans question, toast « Annuler » qui désarchive chaque conversation", async () => {
    const { api, refs, journal, toasts } = monter(null, {
      confirmer: false,
      fetch: (url) => Promise.resolve(json(url.includes("archive-batch") ? { archived: 2 } : {})),
    });
    api.toggleChatSelectMode();
    api.toggleChatSelect("c1");
    api.toggleChatSelect("c2");
    await api.bulkArchiveChats();
    expect(refs.chats.value).toEqual([]);
    expect(toasts[0]?.message).toBe("2 conversation(s) archivée(s)");
    toasts[0]?.options?.onAction?.();
    await vi.waitFor(() => expect(refs.chats.value.map((c) => c.id).sort()).toEqual(["c1", "c2"]));
    expect(journal.filter((l) => l.endsWith("/unarchive"))).toHaveLength(2);
  });

  it("échec d'une action groupée : la liste est relue du serveur", async () => {
    const { api, refs, journal } = monter(null, {
      fetch: (url) =>
        Promise.resolve(
          url.includes("archive-batch")
            ? json({}, 500)
            : json({
                items: [
                  { id: "c1", title: "A" },
                  { id: "c2", title: "B" },
                ],
              }),
        ),
    });
    api.toggleChatSelectMode();
    api.toggleChatSelect("c1");
    await api.bulkArchiveChats();
    await vi.waitFor(() => expect(refs.chats.value).toHaveLength(2));
    expect(journal).toContain("GET /api/saved/chats?archived=0");
    expect(api.chatSelectMode.value).toBe(false);
  });
});

describe("visible failures", () => {
  it("chat list: a refused refresh shows one message until the list loads again", async () => {
    let ok = false;
    const { api, toasts } = monter(null, {
      fetch: async () => (ok ? json({ items: [] }) : json({}, 500)),
    });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await api.loadChatsList();
    await api.loadChatsList();
    expect(toasts.map((t) => t.message)).toEqual([
      expect.stringContaining("La liste des conversations n'a pas pu être mise à jour"),
    ]);
    ok = true;
    await api.loadChatsList();
    ok = false;
    await api.loadChatsList();
    expect(toasts).toHaveLength(2);
  });

  it("chat list: no response shows one plain network message", async () => {
    const { api, toasts } = monter(null, { fetch: async () => null });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await api.loadChatsList();
    await api.loadChatsList();
    expect(toasts.map((t) => t.message)).toEqual(["Erreur réseau"]);
  });
});

describe("recherche", () => {
  const monterRecherche = (
    fakeFetch: (url: string) => Promise<Response | null>,
    showToast: (message: string, type?: string) => void = () => undefined,
    session: SessionManager = sessionDeTest(),
    chats: Ref<SavedChat[]> = ref([]),
  ) => ({
    ...createChatSearch(Vue, { chats }, { http: clientSurFetch(fakeFetch, session), showToast }),
    chats,
  });

  it("search: a refused or failed request shows a message", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const messages: string[] = [];
    const r = monterRecherche(
      () => Promise.resolve(json({}, 500)),
      (m) => messages.push(m),
    );
    r.chatSearch.value = "abc";
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS + 1);
    expect(messages).toEqual([expect.stringContaining("La recherche n'a pas abouti")]);
    expect(r.isSearchingChats.value).toBe(false);
  });

  it("search: a failing search warns once until a search succeeds again", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const messages: string[] = [];
    let ok = false;
    const r = monterRecherche(
      () => Promise.resolve(ok ? json({ items: [] }) : json({}, 500)),
      (m) => messages.push(m),
    );
    for (const saisie of ["a", "ab", "abc"]) {
      r.chatSearch.value = saisie;
      await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS + 1);
    }
    expect(messages).toHaveLength(1);
    ok = true;
    r.chatSearch.value = "abcd";
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS + 1);
    ok = false;
    r.chatSearch.value = "abcde";
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS + 1);
    expect(messages).toHaveLength(2);
  });

  it("search: no message when the null response only means the session ended", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const messages: string[] = [];
    const session = sessionDeTest();
    const r = monterRecherche(
      async () => {
        session.end("expired");
        return null;
      },
      (m) => messages.push(m),
      session,
    );
    r.chatSearch.value = "abc";
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS + 1);
    expect(messages).toEqual([]);
  });

  it("search: no response shows a message", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const messages: string[] = [];
    const r = monterRecherche(
      () => Promise.resolve(null),
      (m) => messages.push(m),
    );
    r.chatSearch.value = "abc";
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS + 1);
    expect(messages).toEqual([expect.stringContaining("La recherche n'a pas abouti")]);
    expect(r.isSearchingChats.value).toBe(false);
  });

  it("opened on found words: shown at once, a bar already open starts again", async () => {
    vi.useFakeTimers();
    const r = monterRecherche(() => Promise.resolve(null));
    const states: boolean[] = [];
    Vue.watch(r.messageSearchActive, (active) => states.push(active));
    await r.searchMessages("Été");
    expect([r.messageSearch.value, r.messageSearchQ.value]).toEqual(["Été", "Été"]);
    await r.searchMessages("mer");
    await vi.advanceTimersByTimeAsync(HIGHLIGHT_DELAY_MS * 2);
    expect(r.messageSearchQ.value).toBe("mer");
    expect(states).toEqual([true, false, true]);
  });

  it("surlignage différé, effacement immédiat, fermeture qui vide", async () => {
    vi.useFakeTimers();
    const r = monterRecherche(() => Promise.resolve(null));
    r.messageSearchActive.value = true;
    r.messageSearch.value = "abc";
    await vi.advanceTimersByTimeAsync(HIGHLIGHT_DELAY_MS - 10);
    expect(r.messageSearchQ.value).toBe("");
    await vi.advanceTimersByTimeAsync(20);
    expect(r.messageSearchQ.value).toBe("abc");
    r.messageSearch.value = "  ";
    await vi.advanceTimersByTimeAsync(0);
    expect(r.messageSearchQ.value).toBe("");
    r.messageSearch.value = "xyz";
    r.resetMessageSearch();
    await vi.advanceTimersByTimeAsync(HIGHLIGHT_DELAY_MS * 2);
    expect(r.messageSearchQ.value).toBe("");
  });

  /** A search whose replies come when `reply` gives them. */
  function slowSearch(chats?: Ref<SavedChat[]>) {
    const waiting = new Map<string, (r: Response) => void>();
    const r = monterRecherche(
      (url) => new Promise((done) => waiting.set(decodeURIComponent(url.split("q=")[1] ?? ""), done)),
      undefined,
      undefined,
      chats,
    );
    const type = async (q: string, ms = SEARCH_DELAY_MS + 1): Promise<void> => {
      r.chatSearch.value = q;
      await vi.advanceTimersByTimeAsync(ms);
    };
    const reply = async (q: string, found: object[]): Promise<void> => {
      const items = found.map((c) => ({ updated_at: 1, archived: false, project_id: null, ...c }));
      waiting.get(q)?.(json({ items }));
      waiting.delete(q);
      await vi.advanceTimersByTimeAsync(0);
    };
    return { ...r, type, reply, asked: () => [...waiting.keys()] };
  }

  it("search: what the server finds joins the list once; only the last request counts, none once closed", async () => {
    vi.useFakeTimers();
    const r = slowSearch(ref([{ id: "a", title: "Contrat" }]));
    await r.type("co");
    // The reply to "co" comes while "con" waits for its turn.
    await r.type("con", 50);
    await r.reply("co", [{ id: "x", title: "Copie" }]);
    expect([r.chats.value.length, r.isSearchingChats.value]).toEqual([1, true]);
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS);
    await r.reply("con", [
      { id: "a", title: "Contrat" },
      { id: "b", title: "Conseil" },
    ]);
    expect(r.chats.value.map((c) => c.id)).toEqual(["a", "b"]);
    expect(r.isSearchingChats.value).toBe(false);
    await r.type("cons");
    r.closeChatSearch();
    await vi.advanceTimersByTimeAsync(0);
    expect(r.isSearchingChats.value).toBe(false);
    await r.reply("cons", [{ id: "z", title: "Conserve" }]);
    expect(r.chats.value).toHaveLength(2);
  });

  it("search: from two letters; the words found around go with the last reply, and leave with the input", async () => {
    vi.useFakeTimers();
    const r = slowSearch(ref([{ id: "a", title: "Contrat" }]));
    await r.type("b");
    expect([r.asked(), r.isSearchingChats.value]).toEqual([[], false]);
    await r.type("ba");
    await r.reply("ba", [
      { id: "a", title: "Contrat" },
      { id: "old", title: "Bail", archived: true, excerpt: ["le ", "ba", "il"] },
    ]);
    expect([...r.foundChats.value]).toEqual([
      ["a", undefined],
      ["old", ["le ", "ba", "il"]],
    ]);
    // Kept while the next reply is on its way.
    await r.type("bai");
    expect(r.foundChats.value.size).toBe(2);
    await r.reply("bai", []);
    expect(r.foundChats.value.size).toBe(0);
    await r.type("ba");
    await r.reply("ba", [{ id: "a", title: "Contrat" }]);
    await r.type("b");
    expect(r.foundChats.value.size).toBe(0);
  });

  it("search: asked again when the list is read again, no more once closed", async () => {
    vi.useFakeTimers();
    const r = slowSearch();
    r.openChatSearch();
    await r.type("con");
    await r.reply("con", [{ id: "b", title: "Conseil" }]);
    expect(r.asked()).toEqual([]);
    r.chats.value = [];
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS + 1);
    expect(r.asked()).toEqual(["con"]);
    r.closeChatSearch();
    // The rows come back while the search is still open: none of them animates.
    expect([r.chatSearch.value, r.searchOpen.value]).toEqual(["", true]);
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS + 1);
    expect(r.searchOpen.value).toBe(false);
    await r.reply("con", [{ id: "b", title: "Conseil" }]);
    expect(r.chats.value).toEqual([]);
  });

  it("a chat only the search lists: deleted, it leaves the list, stays out while its toast lasts, comes back when undone", async () => {
    vi.useFakeTimers();
    const old = { id: "old", title: "Ancienne" };
    const { api, refs, toasts } = monter({ items: [{ id: "c1", title: "A" }, old] });
    const r = slowSearch(refs.chats);
    const ids = (): string[] => refs.chats.value.map((c) => c.id);
    await r.type("anc");
    await r.reply("anc", [old]);
    expect(ids()).toEqual(["c1", "c2", "old"]);
    await api.deleteChat("old");
    expect(ids()).toEqual(["c1", "c2"]);
    // The server still has it: neither the list nor a search brings it back.
    await api.loadChatsList();
    await r.type("anci");
    await r.reply("anci", [old]);
    expect(ids()).toEqual(["c1"]);
    toasts.at(-1)?.options?.onAction?.();
    expect(ids()).toEqual(["c1", "old"]);
  });
});
