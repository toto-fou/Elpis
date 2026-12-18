// SPDX-License-Identifier: MIT
/** apps/frontend/test/desktop/targets.test.ts — desktop machines of Settings › Tools: list and active machine read through the contract schemas, change confirmed by the server, failures shown. */
import { describe, expect, it } from "vitest";

import { createDesktopTargets } from "../../src/features/desktop/targets";
import { faireClient, json } from "../aides";

type Answers = Parameters<typeof faireClient>[0];

const TARGETS = { targets: [{ name: "vm1", os: "windows", default: true }], count: 1 };

function mount(answers: Answers) {
  const toasts: [string, string | undefined][] = [];
  const client = faireClient(answers);
  const desktop = createDesktopTargets(client.http, (message, type) => void toasts.push([message, type]));
  return { desktop, toasts, calls: client.appels };
}

describe("desktop targets", () => {
  it("loads the machines and the active one once", async () => {
    const { desktop, calls, toasts } = mount({
      "/api/desktop/targets": json(TARGETS),
      "/api/desktop/active-target": json({ target: "vm1" }),
    });
    await desktop.ensureDesktopTargets();
    await desktop.ensureDesktopTargets();
    expect(desktop.desktopTargets.value.map((x) => x.name)).toEqual(["vm1"]);
    expect(desktop.desktopActiveTarget.value).toBe("vm1");
    expect(calls.map((c) => c.url)).toEqual(["/api/desktop/targets", "/api/desktop/active-target"]);
    expect(toasts).toEqual([]);
  });

  it("no active machine: the default one", async () => {
    const { desktop } = mount({
      "/api/desktop/targets": json(TARGETS),
      "/api/desktop/active-target": json({ target: null }),
    });
    await desktop.ensureDesktopTargets();
    expect(desktop.desktopActiveTarget.value).toBe("");
  });

  it("a failed or off-contract read is shown, and read again on the next opening", async () => {
    const { desktop, calls, toasts } = mount({
      "/api/desktop/targets": [json({ detail: "down" }, 500), json({ targets: "vm1" }), json(TARGETS)],
      "/api/desktop/active-target": [json({ target: 3 }), json({ target: "vm1" })],
    });
    await desktop.ensureDesktopTargets();
    await desktop.ensureDesktopTargets();
    expect(desktop.desktopTargets.value).toEqual([]);
    await desktop.ensureDesktopTargets();
    await desktop.ensureDesktopTargets();
    expect(desktop.desktopTargets.value.map((x) => x.name)).toEqual(["vm1"]);
    expect(desktop.desktopActiveTarget.value).toBe("vm1");
    expect(toasts).toEqual([
      ["Impossible de charger les cibles", "error"],
      ["Impossible de charger les cibles", "error"],
      ["Impossible de charger les cibles", "error"],
    ]);
    expect(calls.filter((c) => c.url === "/api/desktop/targets")).toHaveLength(3);
  });

  it("a change is sent to the server and confirmed", async () => {
    const { desktop, calls, toasts } = mount({
      "POST /api/desktop/active-target": json({ ok: true, target: "vm1" }),
    });
    await desktop.setDesktopActiveTarget("vm1");
    await desktop.setDesktopActiveTarget("");
    expect(calls.map((c) => [c.init?.method, JSON.parse(String(c.init?.body))])).toEqual([
      ["POST", { target: "vm1" }],
      ["POST", { target: "" }],
    ]);
    expect(desktop.desktopActiveTarget.value).toBe("");
    expect(toasts).toEqual([
      ["Cible active : vm1", undefined],
      ["Cible : défaut", undefined],
    ]);
  });

  it("a refused change goes back to the confirmed machine and says so", async () => {
    const { desktop, toasts } = mount({
      "/api/desktop/targets": json(TARGETS),
      "/api/desktop/active-target": json({ target: "vm1" }),
      "POST /api/desktop/active-target": json({ detail: "unknown target" }, 400),
    });
    await desktop.ensureDesktopTargets();
    await desktop.setDesktopActiveTarget("vm2");
    expect(desktop.desktopActiveTarget.value).toBe("vm1");
    expect(toasts).toEqual([["Échec changement de cible", "error"]]);
  });

  it("forgets the machines of the account that signed out", async () => {
    const { desktop, calls } = mount({
      "/api/desktop/targets": json(TARGETS),
      "/api/desktop/active-target": json({ target: "vm1" }),
    });
    await desktop.ensureDesktopTargets();
    desktop.clearDesktopTargets();
    expect(desktop.desktopTargets.value).toEqual([]);
    expect(desktop.desktopActiveTarget.value).toBe("");
    await desktop.ensureDesktopTargets();
    expect(calls).toHaveLength(4);
  });
});
