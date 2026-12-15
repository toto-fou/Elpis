// SPDX-License-Identifier: MIT
/** apps/frontend/test/skills/tree.test.ts — arbre des skills : domaines, sous-skills, fichiers, filtre, frontmatter, slug. */
import type { ResumeSkill } from "@elpis/contracts";
import { describe, expect, it } from "vitest";

import {
  expandableKeys,
  buildTrees,
  descendants,
  childrenOf,
  breadcrumb,
  filterInventory,
  emptyInventory,
  scopeLabel,
  partOfScope,
  stripFrontmatter,
  clientSlug,
} from "../../src/features/skills/tree";

function skill(id: string, extra: Partial<ResumeSkill> = {}): ResumeSkill {
  const nom = id.split("/").pop() ?? id;
  return {
    name: nom,
    description: `d-${nom}`,
    tags: [],
    source: "user",
    domain: "",
    path: null,
    body_preview: "",
    origin: "",
    body_length: 0,
    is_folder: false,
    skill_dir: null,
    files: [],
    license: "",
    compatibility: "",
    metadata: {},
    allowed_tools: "",
    id,
    parent_id: id.includes("/") ? id.split("/").slice(0, -1).join("/") : null,
    depth: 0,
    ...extra,
  };
}

describe("arbre des skills", () => {
  it("range sous-skills et fichiers, regroupe par domaine, remonte le package homonyme", () => {
    const inv = emptyInventory();
    inv.user = [
      skill("jenkins", { domain: "jenkins", files: ["run.sh"] }),
      skill("jenkins/deploy", { domain: "jenkins" }),
      skill("a", { domain: "ops" }),
      skill("b", { domain: "ops" }),
      skill("libre"),
    ];
    const arbre = buildTrees(inv).user;
    expect(arbre.map((n) => [n.kind, n.label])).toEqual([
      ["skill", "jenkins"],
      ["domain", "ops"],
      ["skill", "libre"],
    ]);
    const jenkins = arbre[0];
    expect(jenkins?.childSkillCount).toBe(1);
    expect(jenkins?.children.map((c) => [c.kind, c.label])).toEqual([
      ["skill", "deploy"],
      ["file", "run.sh"],
    ]);
    expect(arbre[1]?.children).toHaveLength(2);
  });

  it("liste les clés dépliables", () => {
    const inv = emptyInventory();
    inv.global = [skill("p"), skill("p/c")];
    expect([...expandableKeys(buildTrees(inv).global)]).toEqual(["global:p"]);
  });

  it("filtre sur nom, description, domaine et tags", () => {
    const inv = emptyInventory();
    inv.user = [skill("x", { tags: ["deploy"] }), skill("y", { domain: "ops" })];
    expect(filterInventory(inv, "deploy").user.map((s) => s.id)).toEqual(["x"]);
    expect(filterInventory(inv, " OPS ").user.map((s) => s.id)).toEqual(["y"]);
    expect(filterInventory(inv, "").user).toHaveLength(2);
  });

  it("descendants, enfants et fil d'Ariane", () => {
    const inv = emptyInventory();
    inv.user = [skill("p"), skill("p/c"), skill("p/c/d")];
    expect(descendants(inv, "user", "p").map((s) => s.id)).toEqual(["p/c", "p/c/d"]);
    expect(childrenOf(inv, inv.user[0] ?? null).map((s) => s.id)).toEqual(["p/c"]);
    expect(breadcrumb(inv, inv.user[2] ?? null).map((s) => s.id)).toEqual(["p", "p/c"]);
    expect(breadcrumb(inv, inv.user[0] ?? null)).toEqual([]);
  });

  it("retire le frontmatter, calcule le slug, libelle la portée", () => {
    expect(stripFrontmatter("---\nname: x\n---\n\n# Titre")).toBe("# Titre");
    expect(stripFrontmatter("# Sans")).toBe("# Sans");
    expect(clientSlug("  Déploiement Été ! ")).toBe("deploiement-ete");
    expect(scopeLabel("user")).toBe("perso");
    expect(scopeLabel("global")).toBe("global");
  });
});

describe("parties de l'onglet", () => {
  it("Global porte l'instance et ses brouillons, Perso le compte", () => {
    expect(partOfScope("global")).toBe("global");
    expect(partOfScope("learned")).toBe("global");
    expect(partOfScope("user")).toBe("perso");
    expect(partOfScope("")).toBe("perso");
  });
});
