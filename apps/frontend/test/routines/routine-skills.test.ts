// SPDX-License-Identifier: MIT
/** apps/frontend/test/routines/routine-skills.test.ts — skills attachables : arbre du sélecteur, ids orphelins, élagage du payload. */
import type { ResumeSkill } from "@elpis/contracts";
import { describe, expect, it } from "vitest";

import {
  skillTree,
  domainBadge,
  pruneSkills,
  knownIds,
  skillTooltip,
  leafLabel,
  descendantCount,
} from "../../src/features/routines/routine-skills";

function skill(id: string, extra: Partial<ResumeSkill> = {}): ResumeSkill {
  return {
    name: id.split("/").pop() ?? id,
    description: `d-${id}`,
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

const LISTE = [
  skill("deploy"),
  skill("deploy/x"),
  skill("seul"),
  skill("orphelin/y", { parent_id: "orphelin" }),
];

describe("skills de routine", () => {
  it("range les descendants sous leur racine et garde les orphelins à plat", () => {
    const arbre = skillTree(LISTE);
    expect(arbre.map((n) => [n.skill.id, n.children.map((c) => c.id)])).toEqual([
      ["deploy", ["deploy/x"]],
      ["seul", []],
      ["orphelin/y", []],
    ]);
  });

  it("élague les ids inconnus seulement une fois la liste chargée", () => {
    expect(pruneSkills(["deploy", "fantome", " ", 3], false, [])).toEqual(["deploy", "fantome"]);
    expect(pruneSkills(["deploy", "fantome"], true, LISTE)).toEqual(["deploy"]);
    expect(knownIds(LISTE).has("x")).toBe(true);
  });

  it("libellés, descendants, badge et infobulle", () => {
    expect(leafLabel(skill("deploy/x"), skill("deploy"))).toBe("x");
    expect(descendantCount("deploy", true, LISTE)).toBe(1);
    expect(descendantCount("deploy", false, LISTE)).toBe(0);
    expect(domainBadge({ domain: "jenkins", id: "jenkins/deploy", name: "deploy" })).toBe("");
    expect(domainBadge({ domain: "ops", id: "deploy", name: "deploy" })).toBe("ops");
    expect(skillTooltip("seul", true, LISTE)).toBe("d-seul");
    expect(skillTooltip("ghost", true, LISTE)).toContain("introuvable");
    expect(skillTooltip("ghost", false, LISTE)).toBe("");
  });
});
