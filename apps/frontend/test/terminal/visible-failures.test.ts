// SPDX-License-Identifier: MIT
/** apps/frontend/test/terminal/visible-failures.test.ts — history terminal: a keystroke request that fails is announced once in the terminal itself, never lost silently. */
import { ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SessionManager } from "../../src/features/auth/session";
import { setupEditorTerminal } from "../../src/features/terminal/sessions";
import { clientSurFetch, COMPTE_A } from "../aides";

let response: () => Response | null;

function mount() {
  const session = new SessionManager();
  session.open(COMPTE_A);
  const t = setupEditorTerminal(
    session,
    { user: ref<unknown>({ id: 1 }), monacoRef: { instance: null } },
    { http: clientSurFetch(() => response(), session), showToast: () => undefined },
    { checkDiskSoon: () => undefined, links: () => undefined, afterCommand: () => undefined },
  );
  const written: string[] = [];
  const state = {
    sid: "__legacy__",
    transport: "sse",
    term: { write: (t: string) => written.push(t) },
    sse: { readyState: 1 },
    inputDropWarned: false as boolean | undefined,
    sseWatchdog: null as ReturnType<typeof setTimeout> | null,
  };
  return { t, state, written };
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe("history terminal input", () => {
  it.each([
    ["a 500 response", () => new Response("{}", { status: 500 })],
    ["no response", () => null],
  ])("%s is announced once in the terminal", async (_name, rep) => {
    response = rep;
    const v = mount();
    v.t._sendInputFor(v.state as never, "a");
    v.t._sendInputFor(v.state as never, "b");
    await vi.waitFor(() => expect(v.written).toHaveLength(1));
    expect(v.written[0]).toContain("connexion au terminal perdue");
    if (v.state.sseWatchdog) clearTimeout(v.state.sseWatchdog);
  });

  it("a successful request clears the warning so a later outage is announced again", async () => {
    response = () => new Response("{}", { status: 500 });
    const v = mount();
    v.t._sendInputFor(v.state as never, "a");
    await vi.waitFor(() => expect(v.written).toHaveLength(1));
    response = () => new Response("{}", { status: 200 });
    v.t._sendInputFor(v.state as never, "b");
    await vi.waitFor(() => expect(v.state.inputDropWarned).toBe(false));
    response = () => null;
    v.t._sendInputFor(v.state as never, "c");
    await vi.waitFor(() => expect(v.written).toHaveLength(2));
    if (v.state.sseWatchdog) clearTimeout(v.state.sseWatchdog);
  });
});

describe("lost keystrokes message", () => {
  it("promises a reconnection only while one will happen", async () => {
    response = () => new Response("{}", { status: 200 });
    const v = mount();
    const named = (sid: string) => ({
      sid,
      transport: "sse",
      term: { write: (t: string) => v.written.push(t) },
      inputDropWarned: false as boolean | undefined,
    });
    v.t._sendInputFor(named("s1") as never, "a");
    expect(v.written.at(-1)).toContain("Reconnexion en cours");
    v.t.termSessionStatus.value = { s2: "closed" };
    v.t._sendInputFor(named("s2") as never, "a");
    expect(v.written.at(-1)).not.toContain("Reconnexion en cours");
    expect(v.written.at(-1)).toContain("Rouvrez le terminal");
  });
});

describe("terminal list failure", () => {
  function mountList(rep: () => Response | null, opened = true) {
    const session = new SessionManager();
    session.open(COMPTE_A);
    const calls: string[] = [];
    const toasts: Array<[string, string | undefined]> = [];
    const t = setupEditorTerminal(
      session,
      { user: ref<unknown>({ id: 1 }), monacoRef: { instance: null } },
      {
        http: clientSurFetch((url, init) => {
          calls.push((init?.method ?? "GET") + " " + url);
          return rep();
        }, session),
        showToast: (m, ty) => toasts.push([m, ty]),
      },
      { checkDiskSoon: () => undefined, links: () => undefined, afterCommand: () => undefined },
    );
    if (!opened) session.end("expired");
    return { t, calls, toasts };
  }

  it.each([
    ["a 500 response", () => new Response("{}", { status: 500 })],
    ["no response", () => null],
  ])("%s is not an empty list: a toast, and no session is created", async (_name, rep) => {
    const v = mountList(rep);
    await v.t._initTerminalPanel();
    expect(v.toasts).toEqual([
      [
        "Liste des terminaux indisponible. Réessayez, ou demandez à votre administrateur si le problème persiste.",
        "error",
      ],
    ]);
    expect(v.calls.some((a) => a.startsWith("POST"))).toBe(false);
    expect(v.t.termSessions.value).toEqual([]);
  });

  it("after a logout no toast is shown", async () => {
    const v = mountList(() => null, false);
    await v.t._initTerminalPanel();
    expect(v.toasts).toEqual([]);
    expect(v.calls.some((a) => a.startsWith("POST"))).toBe(false);
  });
});
