// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/tools/bilan-sous-agent.test.ts — bloc du harnais d'un sous-agent : lecture validée, libellés français, détails de la fenêtre de l'agent (fichiers et autre agent en même temps, git, lecture seule, reste à faire, cause, avertissements, index). */
import type { BilanTache } from "@elpis/contracts";
import { createApp, h } from "vue";
import type { App, Component } from "vue";
import { afterEach, describe, expect, it } from "vitest";

import DetailsSousAgent from "../../../src/components/chat/tools/DetailsSousAgent.vue";
import {
  classeStatutTache,
  libelleArretTache,
  libelleStatutTache,
  lireBilanTache,
} from "../../../src/features/chat/tools/bilan-tache";

const BILAN: BilanTache = {
  status: "budget_exhausted",
  tool_calls: 95,
  tool_calls_total: 95,
  iterations: 95,
  resumed: false,
  duration_s: 72,
  files_changed: [
    { path: "src/a.ts", change: "modified", added: 4, removed: 1 },
    { path: "src/b.ts", change: "created", added: 10 },
  ],
  concurrent: true,
  git: { branch: "feat/x", commits: ["abc1234 Ajout"] },
  errors: 2,
  read_only: true,
  remaining_work: "Brancher la route et écrire les tests.",
  report_chars: 1200,
};

let app: App | null = null;
afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

function monter(composant: Component, props: Record<string, unknown>) {
  const hote = document.createElement("div");
  document.body.appendChild(hote);
  app = createApp({ render: () => h(composant, props) });
  app.mount(hote);
  return hote;
}

describe("bloc du harnais : lecture et libellés", () => {
  it("valide le bloc, ignore une clé inconnue, rend null s'il est absent ou illisible", () => {
    expect(lireBilanTache(BILAN)).toEqual(BILAN);
    expect(lireBilanTache({ ...BILAN, plus_tard: 1 })).toEqual(BILAN);
    expect(lireBilanTache({ ...BILAN, git: { ...BILAN.git, pr_url: "http://forge/o/r/pulls/4" } })).toEqual(
      BILAN,
    );
    expect(lireBilanTache(undefined)).toBeNull();
    expect(lireBilanTache({ status: "done" })).toBeNull();
    expect(lireBilanTache({ ...BILAN, status: "inconnu" })).toBeNull();
  });

  it("statuts en français et tons du badge", () => {
    const statuts = [
      "done",
      "partial",
      "blocked",
      "budget_exhausted",
      "timeout",
      "unavailable",
      "error",
      "cancelled",
    ] as const;
    expect(statuts.map(libelleStatutTache)).toEqual([
      "terminé",
      "partiel",
      "bloqué",
      "budget épuisé",
      "délai dépassé",
      "indisponible",
      "erreur",
      "annulé",
    ]);
    expect(statuts.map(classeStatutTache)).toEqual([
      "is-ok",
      "is-warn",
      "is-warn",
      "is-warn",
      "is-warn",
      "is-error",
      "is-error",
      "is-neutral",
    ]);
  });
});

describe("détails du bilan (fenêtre de l'agent)", () => {
  it("budget épuisé : fichiers et autre agent en même temps, git, lecture seule, reste à faire", () => {
    const hote = monter(DetailsSousAgent, { bilan: BILAN });
    const fichiers = [...hote.querySelectorAll("[data-task-bilan-file]")].map((l) =>
      [...l.children].map((c) => c.textContent?.trim()),
    );
    expect(fichiers).toEqual([
      ["src/a.ts", "modifié", "+4", "−1"],
      ["src/b.ts", "créé", "+10"],
    ]);
    expect([...hote.querySelectorAll("dt")].map((d) => d.textContent?.trim()).slice(0, 2)).toEqual([
      "Fichiers modifiés (2)",
      "Git",
    ]);
    expect(hote.querySelector("[data-task-bilan-concurrent]")?.textContent).toContain(
      "Un autre agent du compte tournait en même temps",
    );
    expect(hote.querySelector("[data-task-bilan-commit]")?.textContent?.trim()).toBe("abc1234 Ajout");
    expect(hote.querySelector("[data-task-bilan-ro]")?.textContent).toContain("Lecture seule");
    expect(hote.querySelector("[data-task-bilan-reste]")?.textContent).toContain("Brancher la route");
  });

  it("N6/N7 : arrêt sur budget, cause en français et avertissements", () => {
    const arret: BilanTache = {
      ...BILAN,
      status: "partial",
      stop_reason: "budget_wrap_up",
      tool_calls: 8,
      budget_warnings: [
        { at: 5, text: "Tool-iteration budget: 5/10 used, 5 left. Plan the remaining work to fit." },
        { at: 8, text: "Tool-iteration budget: 8/10 used — only 2 left. Wrap up." },
      ],
    };
    expect(lireBilanTache(arret)).toEqual(arret);
    const hote = monter(DetailsSousAgent, { bilan: arret });
    expect(hote.querySelector("[data-task-bilan-cause]")?.textContent?.trim()).toBe(
      "arrêt sur budget : conclu après l'avertissement de fin de budget",
    );
    const avertissements = [...hote.querySelectorAll("[data-task-bilan-avertissement]")].map((l) =>
      l.textContent?.replace(/\s+/gu, " ").trim(),
    );
    expect(avertissements).toEqual([
      "après 5 appels Tool-iteration budget: 5/10 used, 5 left. Plan the remaining work to fit.",
      "après 8 appels Tool-iteration budget: 8/10 used — only 2 left. Wrap up.",
    ]);
    expect(libelleArretTache("steps")).toBe("budget d'appels atteint");
    expect(libelleArretTache("autre_cause")).toBe("autre_cause");
  });

  it("index git modifié sans fichier ni commit : chemins indexés (`.` : toutes les modifications)", () => {
    const indexe: BilanTache = {
      ...BILAN,
      status: "done",
      files_changed: [],
      concurrent: undefined,
      git: { commits: [], index_changed: true, staged: ["app.py", "."] },
      read_only: false,
      remaining_work: undefined,
    };
    const hote = monter(DetailsSousAgent, { bilan: indexe });
    expect(hote.querySelector("[data-task-bilan-index]")?.textContent?.replace(/\s+/g, " ").trim()).toBe(
      "Index modifié : app.py, toutes les modifications",
    );
    expect(hote.querySelector("[data-task-bilan-reste]")).toBeNull();
  });
});
