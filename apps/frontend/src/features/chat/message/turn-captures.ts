// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/message/turn-captures.ts — browser captures attached to the turn's steps: step number and label, readable source, viewer items. */
import { t } from "../../../platform/i18n.ts";
import { stepLabel } from "../tools/verbs.ts";
import { turnTimeline } from "./timeline.ts";
import type { ThreadMessage } from "./timeline.ts";
import type { WebCapture, ViewerImage } from "./types.ts";

interface TurnCapture {
  /** Position of the step in `toolSteps`, -1 if unknown. */
  flat: number;
  number: number;
  title: string;
  /** Local blob, else the capture's server address. */
  url: string;
  pending: boolean;
}

interface ViewerCaptures {
  items: (ViewerImage & { prompt: string })[];
  /** Step (`flat`) → rank of its first capture in `items`. */
  byStep: ReadonlyMap<number, number>;
}

/** Displayable source of a capture: local blob, else the server address (same origin). */
function sourceCapture(c: WebCapture): string {
  if (c.blobUrl) return c.blobUrl;
  const u = c.serverUrl ?? "";
  return u.startsWith("/api/playwright/screenshot/") ? u : "";
}

/** Captures of the message in arrival order, each titled by its step ("Step 2 · Acts on …"). */
export function turnCaptures(
  m: ThreadMessage & { webScreenshots?: readonly WebCapture[] | null },
): TurnCapture[] {
  const caps = m.webScreenshots ?? [];
  if (!caps.length) return [];
  const numbers = new Map<number, number>();
  for (const b of turnTimeline(m))
    if (b.k === "etapes") for (const e of b.steps) numbers.set(e.flat, e.number);
  const steps = m.toolSteps ?? [];
  return caps.map((c, k) => {
    const flat = typeof c.stepIdx === "number" ? c.stepIdx : -1;
    const number = numbers.get(flat) ?? 0;
    const s = steps[flat];
    const l = s ? stepLabel(s) : null;
    const what = l ? [l.verb ?? l.tool, l.object].filter(Boolean).join(" ") : "";
    return {
      flat,
      number,
      title: number
        ? what
          ? t("chat:message.captures.step_what", { number, what })
          : t("chat:message.captures.step", { number })
        : t("chat:message.captures.capture", { n: k + 1 }),
      url: sourceCapture(c),
      pending: !!c.pending && !c.blobUrl,
    };
  });
}

/** Captures ready for the viewer, and the rank of the first capture of each step. */
export function viewerCaptures(caps: readonly TurnCapture[]): ViewerCaptures {
  const items: ViewerCaptures["items"] = [];
  const byStep = new Map<number, number>();
  caps.forEach((c, k) => {
    if (!c.url || c.pending) return;
    if (c.flat >= 0 && !byStep.has(c.flat)) byStep.set(c.flat, items.length);
    items.push({ id: "capture:" + k, url: c.url, prompt: c.title });
  });
  return { items, byStep };
}
