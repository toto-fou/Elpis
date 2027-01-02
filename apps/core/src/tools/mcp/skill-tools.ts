// SPDX-License-Identifier: MIT
/** apps/core/src/tools/mcp/skill-tools.ts — what the `skill` tools publish to the model: text, hints and result; their arguments are described where they are read. */
import {
  boolean,
  choice,
  integer,
  list,
  maybe,
  outcome,
  published,
  publishedTool,
  results,
  success,
  text,
} from "@elpis/mcp-tools";
import type { ToolFamily } from "@elpis/mcp-tools";

import {
  skillDeleteArgumentsSchema,
  skillGetArgumentsSchema,
  skillReadFileArgumentsSchema,
  skillSaveArgumentsSchema,
} from "./skill-arguments-schema";

const SKILL: ToolFamily = {
  famille: "skill",
  category: { name: "skill", label: "Skills", icon: "ph-graduation-cap", color: "violet", hidden: true },
};
const POLICY = { serial: true, replay_safe: false, deny_for: ["routine", "subagent"] };

export const skillSaveTool = publishedTool({
  ...SKILL,
  name: "skill_save",
  arguments: skillSaveArgumentsSchema,
  description: `Create, update or restore one of YOUR personal skills: a reusable procedure only you see.

Save one after working out a non-trivial procedure likely to recur (deploy, build, configure…); not for one-off answers or plain facts.
- mode='create' (default): a new skill; description and body are required, a taken name is refused.
- mode='update': change a skill; omitted fields are kept. On a shared skill it creates your own version over it. The replaced version is kept.
- mode='restore': swap back the kept version (after an update or skill_delete).
\`files\` writes bundled files (content) or removes them (content: null), e.g. scripts/run.sh, references/notes.md: read them with skill_read_file, run scripts with skill_run_script.
The skill appears in your skills index from the next message.`,
  hints: [],
  policy: { ...POLICY, confirm: { rule: "memory_skills", when: { mode: ["update", "restore"] } } },
  result: results(
    success("Result of skill_save.", {
      name: text().describe("Id of the skill, as skill_get takes it."),
      mode: choice("create", "update", "restore").describe("What was done."),
      description: text().optional().describe("Its description."),
      domain: text().optional().describe("Its domain, '' if none."),
      tags: published(
        { items: { type: "string" }, type: "array", description: "Its tags." },
        list(text()),
      ).optional(),
      files: published(
        { items: { type: "string" }, type: "array", description: "Its bundled files." },
        list(text()),
      ).optional(),
      previous_kept: boolean()
        .optional()
        .describe("True when the replaced version was kept for mode='restore'."),
      note: text().optional().describe("What to know next."),
    }),
  ),
});

export const skillDeleteTool = publishedTool({
  ...SKILL,
  name: "skill_delete",
  arguments: skillDeleteArgumentsSchema,
  description:
    "Delete one of YOUR personal skills (its files and sub-skills too). Its last version is kept: skill_save(name, mode='restore') brings it back. A shared skill cannot be deleted here; when your personal skill overrode a shared one, the shared one applies again.",
  hints: ["destructive"],
  policy: { ...POLICY, confirm: { rule: "memory_skills" } },
  result: results(
    success("Result of skill_delete.", {
      name: text().describe("Id of the deleted skill."),
      deleted: outcome(true),
      note: text().optional().describe("How to bring it back."),
    }),
  ),
});

export const skillGetTool = publishedTool({
  ...SKILL,
  name: "skill_get",
  arguments: skillGetArgumentsSchema,
  description:
    "Load a skill: its procedure (body) and what it ships. Call it BEFORE acting when a skill of the index fits the task, then follow the body; never rebuild a procedure from memory. A package lists its sub-skills in `note`: load the one you need the same way.",
  hints: ["readOnly", "idempotent"],
  result: results(
    success("Result of skill_get.", {
      name: text().describe("Id of the skill."),
      description: text().optional().describe("Its description."),
      domain: text().optional().describe("Its domain, '' if none."),
      tags: published(
        { items: { type: "string" }, type: "array", description: "Its tags." },
        list(text()),
      ).optional(),
      source: choice("user", "global").optional().describe("user (personal) or global (shared)."),
      body: text().describe("The procedure to follow."),
      files: published(
        {
          items: { type: "string" },
          type: "array",
          description:
            "Bundled files, paths relative to the skill folder (not in /work): read one with skill_read_file, run a script with skill_run_script.",
        },
        list(text()),
      ).optional(),
      note: maybe(text(), "Sub-skills and how to use the files, when any."),
    }),
  ),
});

export const skillReadFileTool = publishedTool({
  ...SKILL,
  name: "skill_read_file",
  arguments: skillReadFileArgumentsSchema,
  description:
    "Read one bundled file of a skill (a reference, template or script source), listed in the `files` of skill_get. Skill files are not in /work: only this tool reads them.",
  hints: ["readOnly", "idempotent"],
  result: results(
    success("Result of skill_read_file.", {
      name: text().describe("Id of the skill."),
      path: text().describe("The file path, relative to the skill folder."),
      content: text().describe("UTF-8 text of the file."),
      size: integer().describe("File size in bytes."),
      truncated: boolean().optional().describe("True when the content stops at the read limit (256 KiB)."),
    }),
  ),
});
