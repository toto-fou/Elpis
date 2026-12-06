// SPDX-License-Identifier: MIT
/** apps/frontend/test/terminal/visible-failures.test.ts — history terminal: a keystroke request that fails is announced once in the terminal itself, never lost silently. */
import { ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GestionnaireSession } from "../../src/features/auth/session";
import { setupEditorTerminal } from "../../src/features/terminal/sessions";
import { clientSurFetch, COMPTE_A } from "../aides";

let reponse: () => Response | null;

function monter() {
  const session = new GestionnaireSession();
  session.ouvrir(COMPTE_A);
  const t = setupEditorTerminal(
    session,
    { user: ref<unknown>({ id: 1 }), monacoRef: { instance: null } },
    { http: clientSurFetch(() => reponse(), session), showToast: () => undefined },
    { verifierDisqueBientot: () => undefined, liens: () => undefined, apresCommande: () => undefined },
  );
  const ecrit: string[] = [];
  const etat = {
    sid: "__legacy__",
    transport: "sse",
    term: { write: (t: string) => ecrit.push(t) },
    sse: { readyState: 1 },
    inputDropWarned: false as boolean | undefined,
    sseWatchdog: null as ReturnType<typeof setTimeout> | null,
  };
  return { t, etat, ecrit };
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe("history terminal input", () => {
  it.each([
    ["a 500 response", () => new Response("{}", { status: 500 })],
    ["no response", () => null],
  ])("%s is announced once in the terminal", async (_nom, rep) => {
    reponse = rep;
    const v = monter();
    v.t._sendInputFor(v.etat as never, "a");
    v.t._sendInputFor(v.etat as never, "b");
    await vi.waitFor(() => expect(v.ecrit).toHaveLength(1));
    expect(v.ecrit[0]).toContain("connexion au terminal perdue");
    if (v.etat.sseWatchdog) clearTimeout(v.etat.sseWatchdog);
  });

  it("a successful request clears the warning so a later outage is announced again", async () => {
    reponse = () => new Response("{}", { status: 500 });
    const v = monter();
    v.t._sendInputFor(v.etat as never, "a");
    await vi.waitFor(() => expect(v.ecrit).toHaveLength(1));
    reponse = () => new Response("{}", { status: 200 });
    v.t._sendInputFor(v.etat as never, "b");
    await vi.waitFor(() => expect(v.etat.inputDropWarned).toBe(false));
    reponse = () => null;
    v.t._sendInputFor(v.etat as never, "c");
    await vi.waitFor(() => expect(v.ecrit).toHaveLength(2));
    if (v.etat.sseWatchdog) clearTimeout(v.etat.sseWatchdog);
  });
});

describe("lost keystrokes message", () => {
  it("promises a reconnection only while one will happen", async () => {
    reponse = () => new Response("{}", { status: 200 });
    const v = monter();
    const nomme = (sid: string) => ({
      sid,
      transport: "sse",
      term: { write: (t: string) => v.ecrit.push(t) },
      inputDropWarned: false as boolean | undefined,
    });
    v.t._sendInputFor(nomme("s1") as never, "a");
    expect(v.ecrit.at(-1)).toContain("Reconnexion en cours");
    v.t.termSessionStatus.value = { s2: "closed" };
    v.t._sendInputFor(nomme("s2") as never, "a");
    expect(v.ecrit.at(-1)).not.toContain("Reconnexion en cours");
    expect(v.ecrit.at(-1)).toContain("Rouvrez le terminal");
  });
});

describe("terminal list failure", () => {
  function monterListe(rep: () => Response | null, ouvert = true) {
    const session = new GestionnaireSession();
    session.ouvrir(COMPTE_A);
    const appels: string[] = [];
    const toasts: Array<[string, string | undefined]> = [];
    const t = setupEditorTerminal(
      session,
      { user: ref<unknown>({ id: 1 }), monacoRef: { instance: null } },
      {
        http: clientSurFetch((url, init) => {
          appels.push((init?.method ?? "GET") + " " + url);
          return rep();
        }, session),
        showToast: (m, ty) => toasts.push([m, ty]),
      },
      { verifierDisqueBientot: () => undefined, liens: () => undefined, apresCommande: () => undefined },
    );
    if (!ouvert) session.fermer("expiration");
    return { t, appels, toasts };
  }

  it.each([
    ["a 500 response", () => new Response("{}", { status: 500 })],
    ["no response", () => null],
  ])("%s is not an empty list: a toast, and no session is created", async (_nom, rep) => {
    const v = monterListe(rep);
    await v.t._initTerminalPanel();
    expect(v.toasts).toEqual([
      [
        "Liste des terminaux indisponible. Réessayez, ou demandez à votre administrateur si le problème persiste.",
        "error",
      ],
    ]);
    expect(v.appels.some((a) => a.startsWith("POST"))).toBe(false);
    expect(v.t.termSessions.value).toEqual([]);
  });

  it("after a logout no toast is shown", async () => {
    const v = monterListe(() => null, false);
    await v.t._initTerminalPanel();
    expect(v.toasts).toEqual([]);
    expect(v.appels.some((a) => a.startsWith("POST"))).toBe(false);
  });
});
