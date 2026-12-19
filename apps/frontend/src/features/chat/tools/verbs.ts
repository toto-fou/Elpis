// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/tools/verbs.ts — verb and object of a tool step label. */
import { t } from "../../../platform/i18n";
import type { TextKey } from "../../../platform/i18n";
import { toolKeyArg } from "../core/formats.ts";
import type { ToolStep } from "./types.ts";

const VERBS: Readonly<Record<string, TextKey>> = {
  read_file: "chat:tools.verbs.read_file",
  write_file: "chat:tools.verbs.write_file",
  edit_file: "chat:tools.verbs.edit_file",
  list_files: "chat:tools.verbs.list_files",
  manage_files: "chat:tools.verbs.manage_files",
  code: "chat:tools.verbs.code",
  execute_shell: "chat:tools.verbs.execute_shell",
  shell_job: "chat:tools.verbs.shell_job",
  git_inspect: "chat:tools.verbs.git_inspect",
  git_query: "chat:tools.verbs.git_query",
  git_commit: "chat:tools.verbs.git_commit",
  git_clone: "chat:tools.verbs.git_clone",
  pw_page: "chat:tools.verbs.pw_page",
  pw_act: "chat:tools.verbs.pw_act",
  pw_find: "chat:tools.verbs.pw_find",
  pw_expect: "chat:tools.verbs.pw_expect",
  pw_wait: "chat:tools.verbs.pw_wait",
  pw_observe: "chat:tools.verbs.pw_observe",
  pw_visual: "chat:tools.verbs.pw_visual",
  memory: "chat:tools.verbs.memory",
  ask_user: "chat:tools.verbs.ask_user",
  routine_save: "chat:tools.verbs.routine_save",
  agent_save: "chat:tools.verbs.agent_save",
  generate_image: "chat:tools.verbs.generate_image",
  edit_image: "chat:tools.verbs.edit_image",
  view_image: "chat:tools.verbs.view_image",
  task_status: "chat:tools.verbs.task_status",
  task_wait: "chat:tools.verbs.task_wait",
  task_send: "chat:tools.verbs.task_send",
};

interface StepLabel {
  /** Localized verb, or `null` for a third-party tool (the tool name is then shown as is). */
  verb: string | null;
  object: string;
  /** Technical tool name, for the tooltip. */
  tool: string;
}

function command(step: ToolStep): string {
  const a = step.args;
  const c = String((a && (a["command"] || a["cmd"])) || "")
    .trim()
    .replace(/\s+/g, " ");
  return c.length > 60 ? c.slice(0, 60) + "…" : c;
}

/** Verb and object of a step (e.g. "Run" · "npm test"). */
export function stepLabel(step: ToolStep): StepLabel {
  const tool = step.name || t("chat:tools.verbs.tool");
  // Chart: its verb and title.
  if (tool.startsWith("chart_")) {
    const title = String(step.args?.["title"] ?? "").trim();
    return {
      verb: t("chat:tools.verbs.chart"),
      object: title.length > 60 ? title.slice(0, 60) + "…" : title || t("chat:tools.verbs.a_chart"),
      tool,
    };
  }
  const verbKey = Object.hasOwn(VERBS, tool) ? VERBS[tool] : undefined;
  const verb = verbKey ? t(verbKey) : null;
  const object = tool === "execute_shell" || tool === "shell_job" ? command(step) : toolKeyArg(step);
  return { verb, object, tool };
}

/** One line of text: "Run npm test", or "tool_name object" for a third-party tool. */
export function stepText(step: ToolStep): string {
  const l = stepLabel(step);
  return [l.verb ?? l.tool, l.object].filter(Boolean).join(" ");
}
