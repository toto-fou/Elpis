// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/message/turn-charts.test.ts — graphique tracé par un outil que la réponse finale ne cite pas : tracé à sa suite une fois le tour fini ; libellé « Trace » des outils chart_*. */
import { describe, expect, it } from "vitest";

import { uncitedCharts, chartRef } from "../../../src/features/chat/message/turn-charts";
import type { ToolStep } from "../../../src/features/chat/tools/types";
import { stepText } from "../../../src/features/chat/tools/verbs";

const REF = "!9dba45deb90f";
const graphique = (extra: Partial<ToolStep> = {}): ToolStep => ({
  name: "chart_bar",
  status: "done",
  seg: 0,
  args: { title: "Budget du week-end" },
  result: JSON.stringify({ ok: true, ref: REF, chart_id: REF.slice(1) }),
  ...extra,
});

describe("graphiques non cités", () => {
  it("référence lue dans le résultat (texte ou objet) d'un outil chart_* seulement", () => {
    expect(chartRef(graphique())).toBe(REF);
    expect(chartRef(graphique({ result: { ref: REF } }))).toBe(REF);
    expect(chartRef(graphique({ result: "pas du json" }))).toBe("");
    expect(chartRef(graphique({ name: "read_file" }))).toBe("");
  });

  it("tour fini : références que la réponse finale ne cite pas, une fois chacune ; citée par la réponse ou tour en cours : rien", () => {
    const m = { segTexts: ["Je trace le budget."], content: "Le budget est prêt.", toolSteps: [graphique()] };
    expect(uncitedCharts(m)).toEqual([REF]);
    expect(uncitedCharts({ ...m, segTexts: [`Je trace ${REF}.`] })).toEqual([REF]);
    expect(uncitedCharts({ ...m, toolSteps: [graphique(), graphique()] })).toEqual([REF]);
    expect(uncitedCharts({ ...m, content: `Voici le budget :\n\n${REF}` })).toEqual([]);
    expect(uncitedCharts({ ...m, isStreaming: true })).toEqual([]);
  });

  it("libellé de l'étape : « Trace » et le titre du graphique", () => {
    expect(stepText(graphique())).toBe("Trace Budget du week-end");
    expect(stepText(graphique({ args: {} }))).toBe("Trace un graphique");
  });
});
