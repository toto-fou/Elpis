// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/shell/shell-arguments-schema.ts — what `execute_shell` and `shell_job` accept from the model, as `shell.golden.json` publishes it; the handlers receive the parsed values. */
import { boolean, choice, integer, list, map, text } from "@elpis/mcp-tools";
import { z } from "zod";

export const executeShellArgumentsSchema = z.strictObject({
  command: text(),
  cwd: text().nullable().default(null),
  timeout_sec: integer().nullable().default(null),
  stdin: text().default(""),
  stdin_b64: text().default(""),
  env: map(text()).default(() => ({})),
  save_stdout: text().default(""),
  background: boolean().default(false),
  strict: boolean().default(false),
  on_timeout: choice("kill", "detach_and_wake").default("kill"),
});
export type ExecuteShellArguments = z.output<typeof executeShellArgumentsSchema>;

export const shellJobArgumentsSchema = z.strictObject({
  action: choice("start", "status", "logs", "kill", "list"),
  command: text().default(""),
  cwd: text().nullable().default(null),
  env: map(text()).default(() => ({})),
  label: text().default(""),
  wake_on: list(text()).default(() => ["exit"]),
  resume_note: text().default(""),
  wake: boolean().default(true),
  job_id: text().default(""),
  tail: integer().default(40),
  grep: text().default(""),
  signal: choice("TERM", "KILL", "INT").default("TERM"),
});
export type ShellJobArguments = z.output<typeof shellJobArgumentsSchema>;
