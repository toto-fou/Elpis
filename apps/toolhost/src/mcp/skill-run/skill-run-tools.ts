// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/skill-run/skill-run-tools.ts — what the `skill_run` tools publish to the model: text, hints and result; their arguments are described where they are read. */
import { boolean, integer, maybe, publishedTool, results, text } from "@elpis/mcp-tools";
import type { ToolFamily } from "@elpis/mcp-tools";
import { z } from "zod";

import { skillRunScriptArgumentsSchema } from "./skill-run-arguments-schema";

const SKILL_RUN: ToolFamily = {
  famille: "skill_run",
  category: { name: "skill", label: "Skills", icon: "ph-graduation-cap", color: "violet", hidden: true },
};

export const skillRunScriptTool = publishedTool({
  ...SKILL_RUN,
  name: "skill_run_script",
  arguments: skillRunScriptArgumentsSchema,
  description: `Run a script bundled with a skill in your sandbox (a path from the skill's \`files\`, see skill_get).

It runs from /work: pass your files in \`args\` as you see them there ('data.csv', '/work/src/'); what it writes with relative paths lands in /work. The skill's own files are in $SKILL_DIR (outside /work, removed afterwards). \`env\` sets the variables the skill documents. Interpreters: .py python3, .sh/.bash bash, .js node, .pl perl.

A long output is saved whole under /work/.tool-output/ (\`saved_to\`) and shown as its head and tail: read the rest with read_file(path=saved_to, grep="...") or a shell when you have them, instead of running the script again.`,
  hints: [],
  policy: { serial: true, replay_safe: false, timeout_s: 330 },
  result: results(
    z
      .looseObject({
        ok: boolean().default(true).describe("True iff the script exited 0 (rc==0)."),
        name: text().describe("Skill name."),
        script: text().describe("Bundled script path executed (relative to the skill directory)."),
        returncode: integer().describe("Script exit code (0 = success)."),
        stdout: text()
          .default("")
          .describe("Standard output; a long one is shortened to its head and tail (whole in saved_to)."),
        stderr: text().default("").describe("Standard error; a long one is shortened like stdout."),
        truncated: boolean().default(false).describe("True if stdout or stderr is not shown whole."),
        note: maybe(text(), "What the exit code means (timeout, staging failure), else null."),
        saved_to: maybe(text(), "Sandbox file holding the whole output, when it is long or binary."),
        saved_bytes: maybe(integer(), "Bytes written to saved_to."),
        hint: maybe(text(), "How to read saved_to."),
      })
      .describe("Result of skill_run_script — execution of a bundled script in the sandbox container."),
  ),
});
