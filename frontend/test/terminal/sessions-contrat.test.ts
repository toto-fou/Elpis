// SPDX-License-Identifier: MIT
/** frontend/test/terminal/sessions-contrat.test.ts — contrat du client des terminaux lu dans sessions.ts : fermeture après confirmation du serveur, frappes perdues signalées, sortie du terminal sans rafraîchissement du quota, frappe envoyée tout de suite en WebSocket. */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const js = readFileSync(join(import.meta.dirname, "../../src/features/terminal/sessions.ts"), "utf8");

describe("client des terminaux (sessions.ts)", () => {
  it("attend la confirmation du serveur avant de retirer l'onglet", () => {
    const corps = js.slice(
      js.indexOf("async function termCloseSession("),
      js.indexOf("async function termCloseSession(") + 2000,
    );
    expect(corps, "suppression redevenue fire-and-forget : ligne fantôme qui consomme le quota").toContain(
      "await _apiDeleteSession(sid)",
    );
    expect(corps).toContain("_unmountSessionPane");
    expect(corps.indexOf("await _apiDeleteSession(sid)")).toBeLessThan(
      corps.indexOf("_unmountSessionPane(sid)"),
    );
  });

  it("signale les frappes perdues", () => {
    const i = js.indexOf("function _sendInputFor(");
    const corps = js.slice(i, i + 2200);
    expect(corps).toContain("inputDropWarned");
    expect(corps).toContain("state.term.write");
  });

  it("la sortie du terminal ne déclenche plus le rafraîchissement du quota", () => {
    const marqueur = "state.term.write(octets)";
    const positions = [...js.matchAll(new RegExp(marqueur.replace(/[().]/g, "\\$&"), "g"))].map(
      (m) => m.index,
    );
    expect(positions.length, "sortie du terminal introuvable (WS et SSE)").toBeGreaterThanOrEqual(2);
    for (const i of positions) {
      const code = js
        .slice(i, i + 1400)
        .split("\n")
        .filter((l) => !l.trimStart().startsWith("//"))
        .join("\n");
      expect(code).not.toContain("scheduleQuotaRefresh()");
      expect(code).not.toContain("chargerQuota");
    }
  });

  it("la frappe part immédiatement en WebSocket", () => {
    const i = js.indexOf("term.onData((data) => {");
    const corps = js.slice(i, i + 1400);
    expect(corps).toContain("wsReady");
    expect(corps).toContain("_sendInputFor(state, data)");
    expect(corps, "la coalescence des salves a disparu").toContain("_TERM_INPUT_COALESCE_MS");
  });
});
