// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/message/timeline.ts — a turn as an ordered list, in arrival order: reasoning, text, consecutive steps grouped and numbered over the turn, sub-agents, background tasks, task list, memory, compaction; same list vivante and on reload. */
import type { ToolStep, SubAgentRun } from "../tools/types.ts";
import { isMemoryWrite, isTasks } from "./effects.ts";
import { isJobLaunch } from "./background-tasks.ts";

export interface NumberedStep {
  step: ToolStep;
  /** Position in `toolSteps` (open detail, captures). */
  flat: number;
  /** Rank of the step over the whole turn ("Step 3"). */
  number: number;
}

interface TurnAgent {
  step: ToolStep;
  flat: number;
  /** Index of the run in `taskRuns`, or -1 if not known yet. */
  ri: number;
}

export type ThreadBlock =
  | { k: "texte"; key: string; text: string }
  | { k: "reflexion"; key: string; text: string; ms: number | null; live: boolean }
  | { k: "etapes"; key: string; steps: NumberedStep[] }
  | { k: "agents"; key: string; agents: TurnAgent[] }
  | { k: "job"; key: string; step: ToolStep; flat: number }
  | { k: "taches"; key: string; step: ToolStep; first: boolean }
  | { k: "memoire"; key: string; indexes: number[] }
  | { k: "compression"; key: string; step: ToolStep; flat: number };

export interface ThreadMessage {
  toolSteps?: readonly ToolStep[] | null;
  segTexts?: readonly string[] | null;
  taskRuns?: readonly (SubAgentRun & { callId?: string | null })[] | null;
  thinking?: string | null;
  isStreaming?: boolean;
  content?: string | null;
  _pendingPreContent?: string | null;
  _thinkingMs?: number;
  _thinkingStartedAt?: number;
  _thinkingEndedAt?: number;
}

const isAgent = (s: ToolStep): boolean => s._kind === "task" || s.name === "task";

function finalReasoningMs(m: ThreadMessage, now: number): number | null {
  if (typeof m._thinkingMs === "number") return m._thinkingMs;
  if (!m._thinkingStartedAt) return null;
  return Math.max(0, (m._thinkingEndedAt ?? now) - m._thinkingStartedAt);
}

/** Blocks of an assistant message's turn, in the order they arrived. */
export function turnTimeline(m: ThreadMessage, now = Date.now()): ThreadBlock[] {
  const steps = m.toolSteps ?? [];
  const texts = m.segTexts ?? [];
  const runs = m.taskRuns ?? [];
  const blocks: ThreadBlock[] = [];
  let nextSeg = 0;
  let number = 0;
  let memoryRank = 0;
  let agentIndex = 0;
  let lastReasoning = "";
  // Position of the text block of each placed segment.
  const textPos = new Map<number, number>();
  // Texts of the segments up to `seg` included, once each, in order.
  const textsUpTo = (seg: number): void => {
    for (; nextSeg <= seg && nextSeg < texts.length; nextSeg++) {
      const t = (texts[nextSeg] ?? "").trim();
      if (!t) continue;
      textPos.set(nextSeg, blocks.length);
      blocks.push({ k: "texte", key: "t:" + nextSeg, text: texts[nextSeg] ?? "" });
    }
  };
  steps.forEach((s, flat) => {
    const seg = Math.max(0, s.seg ?? 0);
    textsUpTo(seg - 1);
    // A reasoning block is shown only once; if it comes after its call's text (tool not listed before it), it precedes it.
    if (s.thinking && s.thinking !== lastReasoning) {
      const block: ThreadBlock = {
        k: "reflexion",
        key: "r:" + flat,
        text: s.thinking,
        ms: s.thinkingMs ?? null,
        live: false,
      };
      const pos = textPos.get(seg);
      // Task lists without reasoning, called in the same go, do not separate it from its text.
      const sameCall = (b: ThreadBlock): boolean => b.k === "taches" && !b.step.thinking;
      if (pos !== undefined && blocks.slice(pos + 1).every(sameCall)) blocks.splice(pos, 0, block);
      else blocks.push(block);
      lastReasoning = s.thinking;
    }
    textsUpTo(seg);
    const last = blocks[blocks.length - 1];
    if (isAgent(s)) {
      const perCall = s.callId ? runs.findIndex((r) => r.callId === s.callId) : -1;
      const ri = perCall >= 0 ? perCall : agentIndex < runs.length ? agentIndex : -1;
      agentIndex++;
      const agent = { step: s, flat, ri };
      if (last?.k === "agents") last.agents.push(agent);
      else blocks.push({ k: "agents", key: "a:" + flat, agents: [agent] });
    } else if (isJobLaunch(s)) blocks.push({ k: "job", key: "j:" + flat, step: s, flat });
    else if (isTasks(s))
      blocks.push({ k: "taches", key: "l:" + flat, step: s, first: !blocks.some((b) => b.k === "taches") });
    else if (isMemoryWrite(s)) {
      if (last?.k === "memoire") last.indexes.push(memoryRank++);
      else blocks.push({ k: "memoire", key: "m:" + flat, indexes: [memoryRank++] });
    } else if (s._kind === "compression") blocks.push({ k: "compression", key: "c:" + flat, step: s, flat });
    else {
      const e = { step: s, flat, number: ++number };
      if (last?.k === "etapes") last.steps.push(e);
      else blocks.push({ k: "etapes", key: "e:" + flat, steps: [e] });
    }
  });
  textsUpTo(texts.length - 1);
  if (m.thinking && m.thinking !== lastReasoning) {
    const live = !!m.isStreaming && !m.content && !m._pendingPreContent;
    blocks.push({
      k: "reflexion",
      key: "r:fin",
      text: m.thinking,
      ms: finalReasoningMs(m, now),
      live,
    });
  }
  return blocks;
}

/** Texts of the turn in order (narrations then reply), for "Copy". */
export function turnTexts(m: ThreadMessage): string {
  const texts = (m.segTexts ?? []).map((t) => t.trim()).filter(Boolean);
  const end = (m.content ?? "").trim();
  if (end && texts[texts.length - 1] !== end) texts.push(end);
  return texts.join("\n\n");
}
