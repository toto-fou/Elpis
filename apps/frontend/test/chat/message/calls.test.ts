// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/message/calls.test.ts — regroupement du tour par appel du modèle : ouverture sur la réflexion, sinon sur le texte, actions rattachées à l'appel en cours. */
import { describe, expect, it } from "vitest";

import { turnCalls } from "../../../src/features/chat/message/calls";
import type { TurnCall } from "../../../src/features/chat/message/calls";
import { turnTimeline } from "../../../src/features/chat/message/timeline";
import type { ToolStep } from "../../../src/features/chat/tools/types";

const lit = (path: string, seg: number, extra: Partial<ToolStep> = {}): ToolStep => ({
  name: "read_file",
  status: "done",
  args: { path },
  durationMs: 1,
  seg,
  ...extra,
});
/** Clés de chaque appel : réflexion, texte, actions. */
const forme = (appels: TurnCall[]) =>
  appels.map((a) => [a.thinking?.key ?? null, a.text?.key ?? null, a.actions.map((b) => b.key)]);

describe("appelsDuTour", () => {
  it("réflexion, texte et actions d'un même appel ; la réflexion finale ouvre un dernier appel", () => {
    const blocs = turnTimeline({
      segTexts: ["Je lis.", "Je teste."],
      toolSteps: [
        lit("a", 0, { thinking: "d'abord", callId: "a" }),
        { name: "execute_shell", status: "done", seg: 1, args: { command: "npm test" }, callId: "c" },
      ],
      thinking: "je conclus",
    });
    expect(forme(turnCalls(blocs))).toEqual([
      ["r:0", "t:0", ["e:0"]],
      [null, "t:1", ["e:1"]],
      ["r:fin", null, []],
    ]);
  });

  it("un texte après des actions ouvre un nouvel appel ; juste après une réflexion, il la rejoint", () => {
    const blocs = turnTimeline({
      segTexts: ["Premier.", "Entre-deux.", "Troisième."],
      toolSteps: [lit("a", 0), lit("b", 2, { thinking: "plus tard" })],
    });
    expect(forme(turnCalls(blocs))).toEqual([
      [null, "t:0", ["e:0"]],
      [null, "t:1", []],
      ["r:1", "t:2", ["e:1"]],
    ]);
  });

  it("des actions sans texte ni réflexion avant elles ouvrent leur propre appel ; tour vide : aucun appel", () => {
    const blocs = turnTimeline({ segTexts: [], toolSteps: [lit("a", 0)] });
    expect(forme(turnCalls(blocs))).toEqual([[null, null, ["e:0"]]]);
    expect(turnCalls([])).toEqual([]);
  });
});
