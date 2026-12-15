// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/page/chips.ts — labels of the composer status chips (context, session tasks) and the shortened model name. */
import { formatNumber } from "../../../platform/format";
import { t } from "../../../platform/i18n";
import type { SessionTask } from "../tools/types";
import type { ContextUsage, LiveStats } from "./types";

export interface ContextChip {
  pct: number;
  /** Precise share of the window (0 to 1): gauge width. */
  part: number;
  title: string;
}

/** "Context 38 %": during the turn (tokens/s and duration in the tooltip), otherwise the occupancy of the last turn. */
export function contextChip(direct: LiveStats | null, last: ContextUsage | null): ContextChip | null {
  const live = direct
    ? [
        direct.tokPerSec !== null ? t("chat:page.chips.rate", { rate: direct.tokPerSec }) : "",
        direct.secLabel,
      ].filter(Boolean)
    : [];
  if (direct && direct.ctxLabel)
    return {
      pct: Math.round(direct.pct),
      part: direct.part ?? direct.pct / 100,
      title: [t("chat:page.chips.context", { ctx: direct.ctxLabel }), ...live].join(" · "),
    };
  if (last && last.total > 0) {
    const end = t(last.persisted ? "chat:page.chips.context_end_saved" : "chat:page.chips.context_end", {
      used: formatNumber(last.used),
      total: formatNumber(last.total),
    });
    return {
      pct: Math.round(last.pct),
      part: Math.min(1, last.used / last.total),
      title: [end, ...live].join(" · "),
    };
  }
  return null;
}

/** Threshold from which the context chip carries the warning sign. */
export const CONTEXT_THRESHOLD = 80;

interface TaskCount {
  done: number;
  total: number;
  inProgress: string;
}

export function countTasks(tasks: readonly SessionTask[]): TaskCount {
  return {
    done: tasks.filter((task) => task.status === "completed").length,
    total: tasks.length,
    inProgress: tasks.find((task) => task.status === "in_progress")?.content ?? "",
  };
}

/** "qwen3-coder-30b" becomes "qwen3-coder": path and extension removed, first two segments, 14 characters at most. */
export function shortenModelName(name: string): string {
  const base = (name.split("/").pop() ?? name).replace(/\.gguf$/i, "");
  const short = base.split("-").slice(0, 2).join("-") || base;
  return short.length > 14 ? short.slice(0, 13) + "…" : short;
}
