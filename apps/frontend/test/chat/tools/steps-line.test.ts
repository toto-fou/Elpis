// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/tools/steps-line.test.ts — line of the steps of a turn: a call waiting for approval, in front of those that run with it, one the user refused, and the instruction given instead, to the call or to a connection of its command. */
import { afterEach, describe, expect, it } from "vitest";

import StepsLine from "../../../src/components/chat/tools/StepsLine.vue";
import { demonter, monter } from "../page/montage";

afterEach(demonter);

const text = (el: Element | null | undefined): string => el?.textContent?.replace(/\s+/g, " ").trim() ?? "";

function line(steps: Record<string, unknown>[], open = false): HTMLElement {
  return monter(StepsLine, [], {
    props: {
      steps: steps.map((s, i) => ({
        flat: i,
        number: i + 1,
        step: { name: "execute_shell", status: "done", args: { command: "ls" }, durationMs: 1200, ...s },
      })),
      open,
      detail: null,
      now: 0,
      compactOpen: false,
    },
  });
}
const instructions = (h: HTMLElement): string[] => [...h.querySelectorAll("[data-instruction]")].map(text);

describe("steps and approvals", () => {
  it("waiting, then refused, in place of the duration", () => {
    expect(text(line([{ status: "running", approvalPending: true }]))).toContain("En attente");
    demonter();
    for (const error of ["denied_by_user", "denied_by_settings", "approval_required"]) {
      const refused = line([{ _is_error: true, result: JSON.stringify({ error }) }]);
      expect(text(refused)).toContain("Refusé");
      expect(instructions(refused)).toEqual([]);
      demonter();
    }
  });

  it("of calls made together, the one that waits is in front, then one that runs; each that is over says so", () => {
    const running = (command: string, o = {}): Record<string, unknown> => ({
      status: "running",
      args: { command },
      startedAt: 0,
      durationMs: undefined,
      ...o,
    });
    const over = (durationMs: number, o = {}): Record<string, unknown> => ({
      status: "done",
      durationMs,
      ...o,
    });
    const together = [
      running("curl a", over(800)),
      running("curl b", { approvalPending: true }),
      running("curl c"),
      running("curl d", over(2000, { _is_error: true })),
      running("curl e", over(0, { _is_error: true, denied: true })),
    ];
    const h = line(together, true);
    expect(text(h.querySelector("[data-ligne-etapes]"))).toContain("curl b");
    expect([...h.querySelectorAll("li")].map(text)).toEqual([
      expect.stringMatching(/curl a0,8\ss$/u),
      expect.stringMatching(/curl bEn attente$/u),
      expect.stringMatching(/curl c/u),
      expect.stringMatching(/curl d2\ss$/u),
      expect.stringMatching(/curl eRefusé$/u),
    ]);
    expect([...h.querySelectorAll("li i[aria-label]")].map((i) => i.getAttribute("aria-label"))).toEqual([
      "Terminée",
      "En attente",
      "En cours",
      "Échec",
      "Échec",
    ]);
    demonter();
    const allowed = line([...together.slice(0, 1), running("curl b"), ...together.slice(3)]);
    expect(text(allowed.querySelector("[data-ligne-etapes]"))).toContain("curl b");
  });

  it("the instruction given instead of a call, or of a connection, shows under the line even folded", () => {
    const h = line([
      { _is_error: true, result: JSON.stringify({ error: "denied_by_user", instruction: "use staging" }) },
      { result: JSON.stringify({ stdout: "", network: ["refused"], instruction: "use the mirror" }) },
    ]);
    expect(instructions(h)).toEqual(["Instruction : use staging", "Instruction : use the mirror"]);
  });

  it("a tool's own « instruction », or a result cut, is no answer of the user", () => {
    const h = line([
      { result: JSON.stringify({ instruction: "mix for 3 minutes" }) },
      { result: '{"error": "denied_by_user", "instruction": "cu' },
    ]);
    expect(instructions(h)).toEqual([]);
  });
});
