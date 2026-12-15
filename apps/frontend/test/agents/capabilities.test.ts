// SPDX-License-Identifier: MIT
/** apps/frontend/test/agents/capabilities.test.ts — page Agents : bande fixe de cinq cases (ordre, cadenas, absentes, lecteur d'écran), groupes, libellés et rangée du formulaire. */
import { describe, expect, it } from "vitest";

import {
  capabilityStrip,
  agentKindLabel,
  agentGroups,
  agentMeta,
  DETAIL_TABS,
  formRow,
} from "../../src/features/agents/page";
import type { AgentRow } from "../../src/features/settings/agents";
import { t } from "../../src/platform/i18n";

const etats = (b: ReturnType<typeof capabilityStrip>): string[] => b.cells.map((c) => `${c.key}:${c.state}`);

describe("bande de capacités", () => {
  it("cinq cases toujours dans l'ordre Lire, Modifier, Terminal, Git, Web", () => {
    const b = capabilityStrip({ name: "docs", shipped: false, categories: ["fs", "git"], readOnly: false });
    expect(b.cells.map((c) => c.label)).toEqual(["Lire", "Modifier", "Terminal", "Git", "Web"]);
    expect(etats(b)).toEqual(["lire:oui", "modifier:oui", "terminal:non", "git:oui", "web:non"]);
    expect(b.srText).toBe("Peut : Lire, Modifier, Git");
  });

  it("lecture seule : un cadenas remplace Modifier, Terminal est retiré, le lecteur le dit", () => {
    const b = capabilityStrip({
      name: "x",
      shipped: false,
      categories: ["fs", "shell", "git"],
      readOnly: true,
    });
    expect(etats(b)).toEqual(["lire:oui", "modifier:verrou", "terminal:non", "git:oui", "web:non"]);
    expect(b.cells[1]).toMatchObject({ icon: "ph-lock-simple", title: "Lecture seule : Modifier retiré" });
    expect(b.cells[2]?.title).toBe("Terminal : retiré par la lecture seule");
    expect(b.srText).toBe("Peut : Lire, Git ; lecture seule");
    expect(b.cells[3]?.title).toBe("Git : consultation seule, écritures retirées par la lecture seule");
  });

  it("lecture seule avec Git seul : la case Git dit que les écritures sont retirées, le lecteur aussi ; verify inchangé", () => {
    const b = capabilityStrip({ name: "x", shipped: false, categories: ["git"], readOnly: true });
    expect(etats(b)).toEqual(["lire:non", "modifier:non", "terminal:non", "git:oui", "web:non"]);
    expect(b.cells[3]?.title).toBe("Git : consultation seule, écritures retirées par la lecture seule");
    expect(b.srText).toBe("Peut : Git ; lecture seule");
    const v = capabilityStrip({ name: "verify", shipped: true, categories: ["git"], readOnly: true });
    expect(v.cells[3]?.title).toBe("Git : oui");
    expect(
      capabilityStrip({ name: "x", shipped: false, categories: ["git"], readOnly: false }).cells[3]?.title,
    ).toBe("Git : oui");
  });

  it("verify ne modifie jamais ; web accordé par la catégorie navigateur ; chaque case a une infobulle", () => {
    const b = capabilityStrip({
      name: "verify",
      shipped: true,
      categories: ["shell", "fs", "browser"],
      readOnly: false,
    });
    expect(etats(b)).toEqual(["lire:oui", "modifier:non", "terminal:oui", "git:non", "web:oui"]);
    expect(b.cells.every((c) => c.title.length > 0)).toBe(true);
  });

  it("catégories d'un livré inconnues : cinq cases absentes", () => {
    const b = capabilityStrip({
      name: "explore",
      shipped: true,
      categories: [],
      readOnly: false,
      unknown: true,
    });
    expect(b.cells.every((c) => c.state === "non")).toBe(true);
    expect(b.srText).toBe("Capacités inconnues");
  });

  it("icônes : graisse regular seulement", () => {
    const b = capabilityStrip({ name: "x", shipped: false, categories: ["fs"], readOnly: true });
    expect(b.cells.every((c) => /^ph-[a-z-]+$/u.test(c.icon) && !c.icon.endsWith("-fill"))).toBe(true);
  });
});

const rangee = (o: Partial<AgentRow>): AgentRow =>
  ({
    name: "a",
    template: false,
    _idx: -1,
    modified: false,
    max_iters: 0,
    thinking: "off",
    ...o,
  }) as AgentRow;

describe("libellés et groupes", () => {
  it("genre : Livré, Livré · personnalisé, Personnel", () => {
    expect(agentKindLabel({ template: true, modified: false })).toBe("Livré");
    expect(agentKindLabel({ template: true, modified: true })).toBe("Livré · personnalisé");
    expect(agentKindLabel({ template: false, modified: false })).toBe("Personnel");
  });

  it("budget et réflexion activée seulement", () => {
    expect(agentMeta({ max_iters: 60, thinking: "inherit" })).toBe("60 appels");
    expect(agentMeta({ max_iters: 60, thinking: "on" })).toBe("60 appels · réflexion");
    expect(agentMeta({ max_iters: 0, thinking: "off" })).toBe("Budget par défaut");
  });

  it("groupes Livrés puis « Personnels · n sur MAX »", () => {
    const g = agentGroups([rangee({ name: "explore", template: true }), rangee({ name: "docs" })], 1, 30);
    expect(g.map((x) => x.title)).toEqual(["Livrés", "Personnels · 1 sur 30"]);
    expect(g.map((x) => x.agents.map((a) => a.name))).toEqual([["explore"], ["docs"]]);
  });

  it("rangée du formulaire : un livré par son nom, un personnel par sa place, null pour un nouvel agent", () => {
    const banque = [rangee({ name: "explore", template: true, _idx: -1 }), rangee({ name: "docs", _idx: 2 })];
    const f = (o: object) => ({ _idx: -1, _template: false, name: "", ...o }) as never;
    expect(formRow(banque, f({ _template: true, name: "explore" }))?.name).toBe("explore");
    expect(formRow(banque, f({ _idx: 2, name: "docs" }))?.name).toBe("docs");
    expect(formRow(banque, f({ name: "neuf" }))).toBeNull();
    expect(formRow(banque, null)).toBeNull();
  });

  it("onglets : quatre mots, détail en infobulle", () => {
    expect(DETAIL_TABS.map((o) => t(o.label))).toEqual(["Général", "Outils", "Droits", "Instructions"]);
    expect(DETAIL_TABS.every((o) => t(o.hint).length > 0)).toBe(true);
  });
});
