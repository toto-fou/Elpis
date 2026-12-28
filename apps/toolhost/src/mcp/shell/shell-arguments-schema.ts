// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/shell/shell-arguments-schema.ts — what `execute_shell` and `shell_job` accept from the model, and publish to it; the handlers receive the parsed values. */
import { boolean, choice, integer, list, map, maybe, text } from "@elpis/mcp-tools";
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
  on_timeout: choice("kill", "detach_and_wake")
    .default("kill")
    .describe(
      "kill (default): stop the command at timeout_sec. detach_and_wake: run it as a background job; if it outlives timeout_sec it keeps running and wakes you when it exits.",
    ),
});
export type ExecuteShellArguments = z.output<typeof executeShellArgumentsSchema>;

export const shellJobArgumentsSchema = z.strictObject({
  action: choice("start", "status", "logs", "kill", "list").describe("start | status | logs | kill | list."),
  command: text().default("").describe("start: the command, passed verbatim to bash -c."),
  cwd: maybe(text(), "start: working directory, relative to /work."),
  env: map(text())
    .default(() => ({}))
    .describe("start: extra environment variables (same rules as execute_shell)."),
  label: text()
    .default("")
    .describe("start: short name, 60 characters max (default: the start of the command)."),
  wake_on: list(text())
    .default(() => ["exit"])
    .describe("start: up to 6 triggers that wake you; exit is always armed."),
  resume_note: text()
    .default("")
    .describe(
      "start: note to yourself, 600 characters max, given back when you are woken (what to do next).",
    ),
  wake: boolean()
    .default(true)
    .describe(
      "start: false = never start a new turn for this job; its events are still delivered, attached to your next tool result or to the user's next message.",
    ),
  job_id: text()
    .default("")
    .describe("status, logs, kill: the job (status without it: every job of this conversation)."),
  tail: integer().default(40).describe("logs: last N lines, 200 max."),
  grep: text().default("").describe("logs: lines containing this text instead of the tail."),
  signal: choice("TERM", "KILL", "INT")
    .default("TERM")
    .describe("kill: signal sent to the whole process group; KILL follows after 5 s."),
});
export type ShellJobArguments = z.output<typeof shellJobArgumentsSchema>;
