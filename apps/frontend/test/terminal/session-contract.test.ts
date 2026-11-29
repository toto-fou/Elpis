// SPDX-License-Identifier: MIT
/** apps/frontend/test/terminal/session-contract.test.ts — contract of the terminal client read from sessions.ts: closing after server confirmation, lost keystrokes reported, terminal output without quota refresh, keystrokes sent at once over WebSocket. */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const js = readFileSync(join(import.meta.dirname, "../../src/features/terminal/sessions.ts"), "utf8");

describe("terminal client (sessions.ts)", () => {
  it("waits for the server confirmation before removing the tab", () => {
    const body = js.slice(
      js.indexOf("async function termCloseSession("),
      js.indexOf("async function termCloseSession(") + 2000,
    );
    expect(body, "deletion is fire-and-forget again: a phantom row eats the quota").toContain(
      "await _apiDeleteSession(sid)",
    );
    expect(body).toContain("_unmountSessionPane");
    expect(body.indexOf("await _apiDeleteSession(sid)")).toBeLessThan(
      body.indexOf("_unmountSessionPane(sid)"),
    );
  });

  it("reports lost keystrokes", () => {
    const i = js.indexOf("function _sendInputFor(");
    const body = js.slice(i, i + 2200);
    expect(body).toContain("inputDropWarned");
    expect(body).toContain("state.term.write");
  });

  it("terminal output no longer triggers the quota refresh", () => {
    const marker = "state.term.write(octets)";
    const positions = [...js.matchAll(new RegExp(marker.replace(/[().]/g, "\\$&"), "g"))].map((m) => m.index);
    expect(positions.length, "terminal output not found (WS and SSE)").toBeGreaterThanOrEqual(2);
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

  it("keystrokes go out immediately over WebSocket", () => {
    const i = js.indexOf("term.onData((data) => {");
    const body = js.slice(i, i + 1400);
    expect(body).toContain("wsReady");
    expect(body).toContain("_sendInputFor(state, data)");
    expect(body, "burst coalescing is gone").toContain("_TERM_INPUT_COALESCE_MS");
  });
});
