// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/tools/result-actions.test.ts — actions « Ouvrir dans Routines » et « Ouvrir dans Agents » sous un routine_save ou un agent_save réussi, absentes sur échec, en cours ou autre outil. */
import { describe, expect, it, vi } from "vitest";

import {
  resultAction,
  triggerAction,
  EVT_OPEN_AGENT,
  EVT_OPEN_ROUTINE,
} from "../../../src/features/chat/tools/result-actions";

describe("actionResultat", () => {
  it("routine_save réussi : ouvre la routine créée", () => {
    const a = resultAction({
      name: "routine_save",
      status: "done",
      result: JSON.stringify({ ok: true, id: 7 }),
    });
    expect(a?.label).toBe("Ouvrir dans Routines");
    const ecoute = vi.fn();
    window.addEventListener(EVT_OPEN_ROUTINE, ecoute);
    triggerAction(a!);
    window.removeEventListener(EVT_OPEN_ROUTINE, ecoute);
    expect((ecoute.mock.calls[0]?.[0] as CustomEvent).detail).toEqual({ id: 7 });
  });

  it("agent_save réussi : ouvre l'agent enregistré dans la page Agents ; échec : rien", () => {
    const a = resultAction({
      name: "agent_save",
      status: "done",
      result: JSON.stringify({ ok: true, name: "revue-sql", enabled: false }),
    });
    expect(a?.label).toBe("Ouvrir dans Agents");
    const ecoute = vi.fn();
    window.addEventListener(EVT_OPEN_AGENT, ecoute);
    triggerAction(a!);
    window.removeEventListener(EVT_OPEN_AGENT, ecoute);
    expect((ecoute.mock.calls[0]?.[0] as CustomEvent).detail).toEqual({ name: "revue-sql" });
    const echec = JSON.stringify({ ok: false, error: "agent_exists" });
    expect(resultAction({ name: "agent_save", status: "done", result: echec })).toBeNull();
  });

  it("aucune action sur échec, en cours, JSON illisible ou autre outil", () => {
    const echec = JSON.stringify({ ok: false, error: "invalid_argument" });
    expect(resultAction({ name: "routine_save", status: "done", result: echec })).toBeNull();
    expect(resultAction({ name: "routine_save", status: "running", result: "" })).toBeNull();
    expect(resultAction({ name: "routine_save", status: "done", result: "pas du json" })).toBeNull();
    expect(
      resultAction({ name: "read_file", status: "done", result: JSON.stringify({ ok: true, id: 1 }) }),
    ).toBeNull();
  });
});
