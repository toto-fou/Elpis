// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/page/activity.ts — jump back to a thread line: `shell_job` step of a background job, scroll to the line with a brief highlight. */
import { reducedMotion } from "../../../platform/motion";
import type { ChatMessageData } from "../core/types";

const messagesChat = (m: readonly unknown[]): readonly ChatMessageData[] => m as readonly ChatMessageData[];

/** `shell_job` call that launched this job: its identifier appears in the tool result. */
export function callOfJob(messages: readonly unknown[], jobId: string): string | null {
  const list = messagesChat(messages);
  for (let i = list.length - 1; i >= 0; i--) {
    for (const s of list[i]?.toolSteps ?? []) {
      if (s.name !== "shell_job" || !s.callId) continue;
      const res = typeof s.result === "string" ? s.result : JSON.stringify(s.result ?? "");
      if (res.includes(jobId)) return s.callId;
    }
  }
  return null;
}

const HIGHLIGHT_MS = 1200;

/** Scrolls to the visible row of the step (itself or its collapsed group, `data-etapes`) and highlights it; false if absent. */
export function scrollToStep(callId: string | null | undefined): boolean {
  if (!callId) return false;
  const id = CSS.escape(callId);
  const visible = (sel: string): HTMLElement | null =>
    [...document.querySelectorAll<HTMLElement>(sel)].find((l) => !l.closest("[hidden]")) ?? null;
  const el = visible(`[data-etape="${id}"]`) ?? visible(`[data-etapes~="${id}"]`);
  if (!el) return false;
  const reduced = reducedMotion();
  el.scrollIntoView({ block: "center", behavior: reduced ? "auto" : "smooth" });
  if (!reduced && typeof el.animate === "function") {
    el.animate([{ boxShadow: "0 0 0 3px var(--accent-ring)" }, { boxShadow: "0 0 0 0 transparent" }], {
      duration: HIGHLIGHT_MS,
      easing: "ease-out",
    });
  } else {
    el.style.outline = "2px solid var(--accent-ring)";
    setTimeout(() => (el.style.outline = ""), HIGHLIGHT_MS);
  }
  return true;
}
