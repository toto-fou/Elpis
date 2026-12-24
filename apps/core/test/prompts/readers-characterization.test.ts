// SPDX-License-Identifier: MIT
/** apps/core/test/prompts/readers-characterization.test.ts — which category and skill identifier forms the capability and attached-skill blocks read. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  buildCapabilityBlock,
  buildSkillsBlock,
  capabilityWantsRuntimeContext,
  setPromptSettingsForTests,
} from "../../src/prompts/system";

let dossier = "";
let remettre: () => void = () => undefined;

beforeAll(() => {
  dossier = mkdtempSync(join(tmpdir(), "elpis-prompts-char-"));
  mkdirSync(join(dossier, "system_prompts"));
  writeFileSync(join(dossier, "system_prompts", "FRAGMENT_NONE.md"), "NONE-FRAGMENT\n");
  writeFileSync(join(dossier, "system_prompts", "FRAGMENT_FIVE.md"), "FIVE-FRAGMENT\n");
  writeFileSync(join(dossier, "system_prompts", "FRAGMENT_TRUE.md"), "TRUE-FRAGMENT\n");
  writeFileSync(join(dossier, "system_prompts", "FRAGMENT_FS.md"), "FS-FRAGMENT\n");
  remettre = setPromptSettingsForTests({
    shippedFolder: () => join(dossier, "system_prompts"),
    manifestFragments: () =>
      new Map([
        ["none", "FRAGMENT_NONE"],
        ["5", "FRAGMENT_FIVE"],
        ["true", "FRAGMENT_TRUE"],
        ["fs", "FRAGMENT_FS"],
      ]),
  });
});
afterAll(() => {
  remettre();
  rmSync(dossier, { recursive: true, force: true });
});

describe("categories of the capability block", () => {
  // categories -> block
  const FORMS: [string, string[], string | null][] = [
    ["text", ["fs"], "FS-FRAGMENT"],
    ["text, case and padding", [" FS "], "FS-FRAGMENT"],
    ["blank text", ["", "  "], null],
  ];
  it.each(FORMS)("%s", async (_name, categories, block) => {
    expect(await buildCapabilityBlock(categories)).toBe(block);
  });

  it("a category that is not text is refused with a TypeError, not spelled as text", async () => {
    await expect(buildCapabilityBlock([5] as unknown as string[])).rejects.toThrow(TypeError);
    expect(() => capabilityWantsRuntimeContext([null] as unknown as string[])).toThrow(TypeError);
  });

  it("the runtime context follows the file, shell and git categories", () => {
    expect(capabilityWantsRuntimeContext([" Shell "])).toBe(true);
    expect(capabilityWantsRuntimeContext(["chart"])).toBe(false);
  });
});

describe("skill identifiers of the attached-skill block", () => {
  it("blank names attach nothing: the block is the index alone", async () => {
    const seul = await buildSkillsBlock(null, []);
    expect(await buildSkillsBlock(null, [" ", ""])).toBe(seul);
    expect(seul ?? "").not.toContain("## Attached procedure");
  });
});
