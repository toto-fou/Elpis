// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/message/turn-charts.ts — charts drawn by a tool of the turn that the final reply does not cite: drawn after it, the only place a chart is rendered. */
import type { ToolStep } from "../tools/types.ts";
import type { ThreadMessage } from "./timeline.ts";
import { log } from "../../../platform/log";

const REF = /^![0-9a-f]{12}$/i;

/** `!id` reference rendered by a `chart_*` tool, else an empty string. */
export function chartRef(s: ToolStep): string {
  if (!(s.name ?? "").startsWith("chart_")) return "";
  let r: unknown = s.result;
  if (typeof r === "string") {
    try {
      r = JSON.parse(r);
    } catch (err) {
      log.debug("[chat] chart result is not JSON", err);
      return "";
    }
  }
  const ref = r && typeof r === "object" ? (r as Record<string, unknown>)["ref"] : null;
  return typeof ref === "string" && REF.test(ref) ? ref : "";
}

/** References of the turn's charts that the final reply does not cite, in order and without duplicates; nothing while the turn is streaming. */
export function uncitedCharts(m: ThreadMessage): string[] {
  if (m.isStreaming) return [];
  const reply = (m.content ?? "").toLowerCase();
  const refs = (m.toolSteps ?? []).map(chartRef).filter((r) => r && !reply.includes(r.toLowerCase()));
  return [...new Set(refs)];
}
