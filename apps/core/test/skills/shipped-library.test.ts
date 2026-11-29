// SPDX-License-Identifier: MIT
/** apps/core/test/skills/shipped-library.test.ts — global skills: the read-only shipped library under the instance library, origins, saves and deletes. */
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  deleteGlobalSkill,
  discoverSkills,
  discoverSkillsBySource,
  findGlobalEntry,
  invalidateSkillsScanCache,
  promoteLearnedSkill,
  resumeSkill,
  saveGlobalSkill,
  saveLearnedSkill,
  SkillSaveError,
} from "../../src/skills/bibliotheque";
import { ecrireArbre, empreinteArbre, poserEnv } from "./arbre";

let root = "";
let restoreEnv: () => void = () => undefined;

const skillMd = (name: string, body: string): string =>
  `---\nname: ${name}\ndescription: ${name} skill\n---\n${body}\n`;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "elpis-shipped-skills-"));
  await ecrireArbre(path.join(root, "shipped"), {
    "appearance/SKILL.md": skillMd("appearance", "Shipped body"),
    "appearance/assets/apercu.html": "<p></p>",
    "create-a-skill/SKILL.md": skillMd("create-a-skill", "Shipped creation"),
    "README.md": "# not a skill",
  });
  await ecrireArbre(path.join(root, "instance"), {
    "create-a-skill/SKILL.md": skillMd("create-a-skill", "Instance creation"),
    "deploy/SKILL.md": skillMd("deploy", "Instance only"),
    "learned/draft/SKILL.md": skillMd("draft", "Draft"),
  });
  restoreEnv = poserEnv({
    APP_SHIPPED_SKILLS_DIR: path.join(root, "shipped"),
    APP_SKILLS_DIR: path.join(root, "instance"),
    SKILLS_LOCK_PATH: path.join(root, ".skills.lock"),
  });
  invalidateSkillsScanCache();
});

afterEach(async () => {
  restoreEnv();
  invalidateSkillsScanCache();
  await rm(root, { recursive: true, force: true });
});

const origins = async (): Promise<[string, string, string][]> =>
  (await discoverSkillsBySource("global")).map((s) => [s.id, s.origin, s.body]);

describe("shipped library under the instance library", () => {
  it("global skills merge both, the instance copy wins, each with its origin; learned drafts stay apart", async () => {
    expect(await origins()).toEqual([
      ["appearance", "shipped", "Shipped body"],
      ["create-a-skill", "modified", "Instance creation"],
      ["deploy", "instance", "Instance only"],
    ]);
    const all = await discoverSkills(null, { includeLearned: false });
    expect(all.map((s) => [s.id, s.source])).toEqual([
      ["appearance", "global"],
      ["create-a-skill", "global"],
      ["deploy", "global"],
    ]);
    expect((await discoverSkillsBySource("learned")).map((s) => s.id)).toEqual(["draft"]);
    expect(resumeSkill(all[0]!)["origin"]).toBe("shipped");
    expect((await findGlobalEntry("appearance"))?.origin).toBe("shipped");
    expect((await findGlobalEntry("create-a-skill"))?.origin).toBe("modified");
    expect((await findGlobalEntry("deploy"))?.origin).toBe("instance");
    expect(await findGlobalEntry("none")).toBeNull();
  });

  it("editing a shipped skill saves an instance copy that shadows it; the shipped folder is never written", async () => {
    const before = await empreinteArbre(path.join(root, "shipped"));
    const dest = await saveGlobalSkill("appearance", "Edited", "Edited body");
    expect(dest).toBe(path.join(root, "instance", "appearance", "SKILL.md"));
    expect((await origins())[0]).toEqual(["appearance", "modified", "Edited body"]);
    expect(await empreinteArbre(path.join(root, "shipped"))).toEqual(before);
  });

  it("deleting removes the instance copy (the shipped skill shows again); a shipped skill alone is refused in French", async () => {
    expect(await deleteGlobalSkill("create-a-skill")).toBe(true);
    expect((await origins())[1]).toEqual(["create-a-skill", "shipped", "Shipped creation"]);
    await expect(deleteGlobalSkill("appearance")).rejects.toMatchObject({
      name: "SkillSaveError",
      message: "skill livré avec l'application : il ne peut pas être supprimé",
      en: "skill shipped with the application: it cannot be deleted",
    });
    expect(await readdir(path.join(root, "shipped", "appearance"))).toEqual(["SKILL.md", "assets"]);
    expect(await deleteGlobalSkill("none")).toBe(false);
  });

  it("a learned draft may not take a shipped name; promotion lands in the instance library", async () => {
    await expect(saveLearnedSkill("appearance", "d", "b")).rejects.toBeInstanceOf(SkillSaveError);
    const dest = await promoteLearnedSkill("draft");
    expect(dest).toBe(path.join(root, "instance", "draft"));
    expect(await readFile(path.join(dest, "SKILL.md"), "utf-8")).toContain("Draft");
    expect((await findGlobalEntry("draft"))?.origin).toBe("instance");
  });
});
