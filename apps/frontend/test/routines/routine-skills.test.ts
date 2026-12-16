// SPDX-License-Identifier: MIT
/** apps/frontend/test/routines/routine-skills.test.ts — skills attachable to a routine: picker tree, orphan ids, payload pruning. */
import type { ResumeSkill } from "@elpis/contracts";
import { describe, expect, it } from "vitest";

import {
  skillTree,
  domainBadge,
  pruneSkills,
  knownIds,
  leafLabel,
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

const LIST = [skill("deploy"), skill("deploy/x"), skill("alone"), skill("orphan/y", { parent_id: "orphan" })];

describe("routine skills", () => {
  it("files descendants under their root and keeps orphans flat", () => {
    const tree = skillTree(LIST);
    expect(tree.map((n) => [n.skill.id, n.children.map((c) => c.id)])).toEqual([
      ["deploy", ["deploy/x"]],
      ["alone", []],
      ["orphan/y", []],
    ]);
  });

  it("prunes unknown ids only once the list is loaded", () => {
    expect(pruneSkills(["deploy", "ghost", " ", 3], false, [])).toEqual(["deploy", "ghost"]);
    expect(pruneSkills(["deploy", "ghost"], true, LIST)).toEqual(["deploy"]);
    expect(knownIds(LIST).has("x")).toBe(true);
  });

  it("leaf label and domain badge", () => {
    expect(leafLabel(skill("deploy/x"), skill("deploy"))).toBe("x");
    expect(domainBadge({ domain: "jenkins", id: "jenkins/deploy", name: "deploy" })).toBe("");
    expect(domainBadge({ domain: "ops", id: "deploy", name: "deploy" })).toBe("ops");
  });
});
