// SPDX-License-Identifier: MIT
/** frontend/test/terminal/visible-failures.test.ts — history terminal: a keystroke request that fails is announced once in the terminal itself, never lost silently. */
import { ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GestionnaireSession } from "../../src/features/auth/session";
import { setupEditorTerminal } from "../../src/features/terminal/sessions";
import { COMPTE_A } from "../aides";

let reponse: () => Response | null;

function monter() {
  const session = new GestionnaireSession();
  session.ouvrir(COMPTE_A);
  const t = setupEditorTerminal(
    session,
    { user: ref<unknown>({ id: 1 }), monacoRef: { instance: null } },
    { fetchAuth: () => Promise.resolve(reponse()), showToast: () => undefined },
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
