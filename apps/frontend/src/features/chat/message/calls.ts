// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/message/calls.ts — a turn grouped by model call (its reasoning, its text, what it did), for the "Block" layout. */
import type { ThreadBlock } from "./timeline.ts";

type ReasoningBlock = Extract<ThreadBlock, { k: "reflexion" }>;
type TextBlock = Extract<ThreadBlock, { k: "texte" }>;
type BlockAction = Exclude<ThreadBlock, ReasoningBlock | TextBlock>;

export interface TurnCall {
  key: string;
  thinking: ReasoningBlock | null;
  text: TextBlock | null;
  actions: BlockAction[];
}

/** Calls in order: a call opens on its reasoning, or on its text when it has none. */
export function turnCalls(blocks: readonly ThreadBlock[]): TurnCall[] {
  const out: TurnCall[] = [];
  const openCall = (key: string): TurnCall => {
    const a: TurnCall = { key, thinking: null, text: null, actions: [] };
    out.push(a);
    return a;
  };
  for (const b of blocks) {
    const cur = out[out.length - 1];
    if (b.k === "reflexion") openCall(b.key).thinking = b;
    else if (b.k === "texte") (cur && !cur.text && !cur.actions.length ? cur : openCall(b.key)).text = b;
    else (cur ?? openCall(b.key)).actions.push(b);
  }
  return out;
}
