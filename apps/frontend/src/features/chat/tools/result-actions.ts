// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/tools/result-actions.ts — registry of actions offered under the result of a successful tool (e.g. open the created routine or agent); each entry = one tool, one action. */
import { t } from "../../../platform/i18n";
import { asObject } from "./output";
import type { ToolStep } from "./types";

interface ActionOutcome {
  label: string;
  iconClass: string;
  /** Window event handled by the root. */
  event: string;
  detail: Record<string, unknown>;
}

export const EVT_OPEN_ROUTINE = "elpis:ouvrir-routine";
export const EVT_OPEN_AGENT = "elpis:ouvrir-agent";

const ACTIONS: Readonly<Record<string, (r: Record<string, unknown>) => ActionOutcome | null>> = {
  routine_save: (r) =>
    r["ok"] === true && typeof r["id"] === "number"
      ? {
          label: t("chat:tools.actions.open_routine"),
          iconClass: "ph-clock-countdown",
          event: EVT_OPEN_ROUTINE,
          detail: { id: r["id"] },
        }
      : null,
  agent_save: (r) =>
    r["ok"] === true && typeof r["name"] === "string"
      ? {
          label: t("chat:tools.actions.open_agent"),
          iconClass: "ph-robot",
          event: EVT_OPEN_AGENT,
          detail: { name: r["name"] },
        }
      : null,
};

/** Action under the result of a finished step, `null` if the tool has none or failed. */
export function resultAction(step: ToolStep): ActionOutcome | null {
  const factory = ACTIONS[step.name];
  if (!factory || step.status === "running" || step._is_error) return null;
  const r = asObject(step.result);
  return r ? factory(r) : null;
}

export function triggerAction(a: ActionOutcome): void {
  window.dispatchEvent(new CustomEvent(a.event, { detail: a.detail }));
}
