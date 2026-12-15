// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/core/assistants.test.ts — descripteurs des assistants de création (skill, routine, apparence, agent) : champs, lignes du cadrage envoyé, valeurs initiales. */
import { describe, expect, it } from "vitest";

import {
  ASSISTANTS,
  FEATURE_PREFIX,
  framingLines,
  initialValues,
} from "../../../src/features/chat/core/assistants";
import { t } from "../../../src/platform/i18n";

describe("assistants", () => {
  it("le cadrage skill garde les libellés historiques et saute les champs vides", () => {
    const d = ASSISTANTS["skill"]!;
    const l = framingLines(d, { sujet: " Déployer ", objectif: "", domaine: "ops", scripts: "oui" });
    expect(l.slice(0, 4)).toEqual([
      "Je veux créer un nouveau skill. Voici le cadrage initial :",
      "**Sujet :** Déployer",
      "**Domaine :** ops",
      "**Scripts à embarquer :** oui",
    ]);
    expect(d.categories).toEqual(["fs"]);
    expect(d.missing).toBeUndefined();
    expect(d.skill.name).toBe("create-a-skill");
  });

  it("le cadrage routine exige l'objectif et épingle create-a-routine", () => {
    const d = ASSISTANTS["routine"]!;
    expect(d.fields.filter((c) => c.required).map((c) => c.key)).toEqual(["objectif"]);
    expect(d.categories).toBeUndefined();
    expect(Object.keys(d.missing ?? {})).toEqual(["reglage:routine_tool_enabled"]);
    expect(d.skill.name).toBe("create-a-routine");
    expect(framingLines(d, { objectif: "Veille", quand: "lundi 8 h" })).toContain("**Quand :** lundi 8 h");
  });

  it("le cadrage apparence n'ouvre aucune catégorie (les skills sont natifs) et épingle le skill appearance", () => {
    const d = ASSISTANTS["apparence"]!;
    expect(d.fields.filter((c) => c.required).map((c) => c.key)).toEqual(["ambiance"]);
    expect(d.categories).toBeUndefined();
    expect(d.missing).toBeUndefined();
    expect(d.skill.name).toBe("appearance");
    const l = framingLines(d, { ambiance: "Carnet", couleurs: "", base: "sombre" });
    expect(l).toContain("**Base :** sombre");
    expect(l.join("\n")).not.toContain("Couleurs");
  });

  it("le cadrage agent exige nom et mission, épingle create-an-agent et prévient si les sous-agents sont coupés", () => {
    const d = ASSISTANTS["agent"]!;
    expect(t(d.title)).toBe("Créer un agent avec l'assistant");
    expect(d.fields.map((c) => [c.key, c.type, !!c.required])).toEqual([
      ["nom", "input", true],
      ["mission", "textarea", true],
      ["outils", "input", false],
      ["contraintes", "textarea", false],
    ]);
    expect(d.categories).toBeUndefined();
    expect(Object.keys(d.missing ?? {})).toEqual([`${FEATURE_PREFIX}agents`]);
    expect(d.skill.name).toBe("create-an-agent");
    expect(t(d.instruction)).toContain("ask_user");
    const l = framingLines(d, { nom: "revue-sql", mission: "Relire les migrations", contraintes: "" });
    expect(l.slice(0, 3)).toEqual([
      "Je veux créer un nouvel agent personnel. Voici le cadrage initial :",
      "**Nom :** revue-sql",
      "**Mission :** Relire les migrations",
    ]);
  });

  it("initialValues prérempli seulement les clés connues", () => {
    expect(initialValues(ASSISTANTS["routine"]!, { objectif: "x", autre: "y" })).toEqual({
      objectif: "x",
      quand: "",
      resultat: "",
    });
  });
});
