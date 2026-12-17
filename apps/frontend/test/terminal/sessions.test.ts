// SPDX-License-Identifier: MIT
/** apps/frontend/test/terminal/sessions.test.ts — panneau de terminaux : ouverture (session créée, WS), fermeture confirmée par le serveur, fin de session, 50 cycles ouverture / libération sans terminal, socket, observateur ni minuterie restants. */
import { nextTick, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SessionManager } from "../../src/features/auth/session";
import { setupEditorTerminal } from "../../src/features/terminal/sessions";
import { bacMoi, clientSurFetch, COMPTE_A, json, sessionTerminal } from "../aides";

const alive = { terminals: 0, sockets: 0, observers: 0 };
const sizes: Array<(t: { rows: number; cols: number }) => void> = [];

vi.mock("../../src/features/terminal/xterm", () => ({
  loadXterm: () => Promise.resolve({}),
  createTerminal: () => {
    alive.terminals++;
    let released = false;
    const term = {
      rows: 24,
      cols: 80,
      open: () => undefined,
      onData: () => ({ dispose: () => undefined }),
      onResize: (callback: (t: { rows: number; cols: number }) => void) => {
        sizes.push(callback);
        return { dispose: () => undefined };
      },
      write: () => undefined,
      focus: () => undefined,
      refresh: () => undefined,
    };
    return {
      term,
      fitAddon: { fit: () => undefined },
      dispose: () => {
        if (!released) alive.terminals--;
        released = true;
      },
    };
  },
}));

class FakeWs {
  static latest: FakeWs[] = [];
  readyState = 0;
  binaryType = "";
  onopen: (() => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  onmessage: ((e: unknown) => void) | null = null;
  sent: unknown[] = [];
  url: string;
  constructor(url: string) {
    this.url = url;
    alive.sockets++;
    FakeWs.latest.push(this);
    queueMicrotask(() => {
      if (this.readyState !== 0) return;
      this.readyState = 1;
      this.onopen?.();
    });
  }
  send(d: unknown): void {
    this.sent.push(d);
  }
  close(): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    alive.sockets--;
    this.onclose?.({ code: 1000 });
  }
}

class FakeRO {
  observe(): void {
    alive.observers++;
  }
  disconnect(): void {
    alive.observers--;
  }
  unobserve(): void {}
}

/** Answers of the session routes: `null` is a network failure. */
interface Answers {
  remove?: () => Response | null;
  rename?: () => Response | null;
}

function world(o: Answers = {}) {
  const session = new SessionManager();
  session.open(COMPTE_A);
  let n = 0;
  const calls: string[] = [];
  const toasts: string[] = [];
  const fakeFetch = (url: string, init?: RequestInit): Promise<Response | null> => {
    const m = init?.method ?? "GET";
    calls.push(m + " " + url);
    if (url === "/api/sandbox/me") return Promise.resolve(json(bacMoi()));
    if (url === "/api/terminal/sessions" && m === "GET")
      return Promise.resolve(json({ sessions: [], max: 4 }));
    if (url === "/api/terminal/sessions" && m === "POST") {
      n++;
      return Promise.resolve(json({ ok: true, session: sessionTerminal("s" + n, "Terminal " + n), max: 4 }));
    }
    if (m === "DELETE") return Promise.resolve(o.remove ? o.remove() : json({ ok: true }));
    if (m === "PATCH") return Promise.resolve(o.rename ? o.rename() : json({ ok: true }));
    return Promise.resolve(json({}));
  };
  const t = setupEditorTerminal(
    session,
    { user: ref<unknown>({ id: 1 }), monacoRef: { instance: null } },
    { http: clientSurFetch(fakeFetch, session), showToast: (m) => toasts.push(m) },
    { checkDiskSoon: () => undefined, links: () => undefined, afterCommand: () => undefined },
  );
  return { session, t, calls, toasts };
}

/** Conteneurs `[data-term-sid]` que rend le gabarit pour chaque session. */
function renderContainers(sids: string[]): void {
  document.body.innerHTML = sids.map((s) => `<div data-term-sid="${s}"></div>`).join("");
}

async function open(m: ReturnType<typeof world>): Promise<void> {
  renderContainers(["__legacy__"].concat(Array.from({ length: 120 }, (_, i) => "s" + (i + 1))));
  await m.t.toggleTerminal();
  await vi.waitFor(() => expect(m.t.termSessionState(m.t.termActiveSid.value ?? "")).toBe("open"));
}

beforeEach(() => {
  vi.stubGlobal("WebSocket", FakeWs);
  vi.stubGlobal("ResizeObserver", FakeRO);
  FakeWs.latest = [];
  alive.terminals = 0;
  alive.sockets = 0;
  alive.observers = 0;
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("panneau de terminaux", () => {
  it("première ouverture : session créée côté serveur, WebSocket ouvert, taille envoyée", async () => {
    const m = world();
    await open(m);
    expect(m.t.termSessions.value.map((s) => s.id)).toEqual(["s1"]);
    expect(FakeWs.latest[0]?.url).toMatch(/\/ws\/terminal\/s1$/);
    expect(FakeWs.latest[0]?.sent[0]).toBe(JSON.stringify({ op: "resize", rows: 24, cols: 80 }));
    await m.t._destroyAllTerminals();
  });

  it("redimensionnement : le shell ne reçoit que la taille finale, une fois le geste posé", async () => {
    const m = world();
    await open(m);
    const ws = FakeWs.latest[0];
    const before = ws?.sent.length ?? 0;
    const resized = sizes.at(-1);
    for (const rows of [25, 26, 27, 28]) resized?.({ rows, cols: 80 });
    expect(ws?.sent.length).toBe(before);
    await new Promise((r) => setTimeout(r, 160));
    expect(ws?.sent.slice(before)).toEqual([JSON.stringify({ op: "resize", rows: 28, cols: 80 })]);
    await m.t._destroyAllTerminals();
  });

  it("fermeture refusée par le serveur : l'onglet et son terminal restent", async () => {
    const m = world({ remove: () => json({ detail: "invalid sid" }, 400) });
    await open(m);
    await m.t.termCloseSession("s1");
    expect(m.t.termSessions.value).toHaveLength(1);
    expect(alive.terminals).toBe(1);
    expect(m.toasts[0]).toMatch(/Fermeture impossible/);
    await m.t._destroyAllTerminals();
  });

  it("close or rename failures: a server failure is unconfirmed, a lost network says so", async () => {
    const cases: [() => Response | null, string[]][] = [
      [
        () => json({ detail: "trace" }, 500),
        [
          "Fermeture non confirmée : vérifiez la liste ou demandez à votre administrateur.",
          "Renommage non confirmé : vérifiez la liste ou demandez à votre administrateur.",
        ],
      ],
      [() => null, ["Erreur réseau", "Erreur réseau"]],
    ];
    for (const [answer, toasts] of cases) {
      const m = world({ remove: answer, rename: answer });
      await open(m);
      await m.t.termCloseSession("s1");
      m.t.termRenamingSid.value = "s1";
      m.t.termRenameValue.value = "Nouveau";
      await m.t.termCommitRename();
      expect(m.t.termSessions.value.map((x) => x.name)).toEqual(["Terminal 1"]);
      expect(m.toasts).toEqual(toasts);
      await m.t._destroyAllTerminals();
    }
  });

  it("fin de session : socket fermée sans reconnexion", async () => {
    vi.useFakeTimers();
    try {
      const m = world();
      await open(m);
      m.session.end("expired");
      expect(alive.sockets).toBe(0);
      await vi.advanceTimersByTimeAsync(5000);
      expect(FakeWs.latest).toHaveLength(1);
      await m.t._destroyAllTerminals();
    } finally {
      vi.useRealTimers();
    }
  });

  it("50 cycles ouverture, nouvel onglet, libération : aucun terminal, socket ni observateur restant", async () => {
    const m = world();
    for (let i = 0; i < 50; i++) {
      await open(m);
      await m.t.termNewSession();
      await nextTick();
      expect(alive.terminals).toBe(2);
      await m.t._destroyAllTerminals();
      expect(alive).toEqual({ terminals: 0, sockets: 0, observers: 0 });
      expect(m.t.termSessions.value).toEqual([]);
      expect(m.t.showTerminal.value).toBe(false);
    }
  });
});
