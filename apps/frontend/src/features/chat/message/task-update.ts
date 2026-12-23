// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/message/task-update.ts — one call of the task list as a line of the chat: its label, its subject, the list at that moment. */
import { t } from "../../../platform/i18n";
import { countTasks } from "../page/chips";
import type { SessionTask, ToolStep } from "../tools/types";
import { outcome } from "./effects";

interface TaskUpdate {
  label: string;
  subject: string;
  running: boolean;
  error: boolean;
  tasks: SessionTask[];
}

const STATUSES = ["pending", "in_progress", "completed", "cancelled"];

/** The list as the server kept it (`1. [status] content`), else as the model sent it. */
function tasksOf(step: ToolStep, checklist: unknown): SessionTask[] {
  if (typeof checklist === "string")
    return checklist.split(/\n(?=\d+\. \[\w+\] )/u).flatMap((line) => {
      const m = /^\d+\. \[(\w+)\] (.*)$/su.exec(line);
      return m ? [{ status: m[1]!, content: m[2]! }] : [];
    });
  const sent: unknown = step.args?.["todos"];
  if (!Array.isArray(sent)) return [];
  return sent.flatMap((x: unknown) => {
    const { content, status } = (typeof x === "string" ? { content: x } : (x ?? {})) as Record<
      string,
      unknown
    >;
    if (typeof content !== "string") return [];
    return [{ content, status: STATUSES.includes(String(status)) ? String(status) : "pending" }];
  });
}

/** `first`: first call of the turn, which creates the list when nothing is done yet. */
export function taskUpdate(step: ToolStep, first: boolean): TaskUpdate {
  const result = outcome(step);
  const running = step.status === "running";
  const error = !running && (!!step._is_error || step.status === "stopped" || result?.["ok"] === false);
  const tasks = tasksOf(step, result?.["checklist"]);
  const { done, total, inProgress } = countTasks(tasks);
  const line = (label: string, subject = ""): TaskUpdate => ({ label, subject, running, error, tasks });
  if (running) return line(t("chat:message.tasks.updating"));
  if (error) return line(t("chat:message.tasks.failed"));
  if (!total) return line(t("chat:message.tasks.cleared"));
  if (tasks.every((x) => x.status === "completed" || x.status === "cancelled"))
    return line(t("chat:message.tasks.finished"), `${done}/${total}`);
  if (first && !done)
    return line(t("chat:message.tasks.created"), t("chat:message.tasks.count", { count: total }));
  return line(t("chat:page.composer_chips.tasks_count", { done, total }), inProgress);
}
