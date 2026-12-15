// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/list/grouping.ts — background-task wake-ups grouped at display: each wake-up row and the reply that follows continue the bubble of the agent before (storage and model context unchanged). */

export interface GroupableMessage {
  role?: string;
  origin?: string | null;
  isError?: boolean;
}

type List = readonly (GroupableMessage | null | undefined)[];

export const isWake = (m: GroupableMessage | null | undefined): boolean =>
  m?.role === "user" && m.origin === "job_wake";

const isReply = (m: GroupableMessage | null | undefined): boolean => m?.role === "assistant" && !m.isError;

// A bubble stays open after `k` if, going back through the wake-ups, we reach an agent reply.
function isOpen(msgs: List, k: number): boolean {
  for (; k >= 0; k--) {
    if (isReply(msgs[k])) return true;
    if (!isWake(msgs[k])) return false;
  }
  return false;
}

/** Message `i` continues the previous bubble: a wake-up, or a reply to a wake-up, after an agent reply. */
export function absorbs(msgs: List, i: number): boolean {
  if (i <= 0) return false;
  const local = isWake(msgs[i]) || (isWake(msgs[i - 1]) && isReply(msgs[i]));
  return local && isOpen(msgs, i - 1);
}

/** Head of the bubble of message `i`, walking back only through the bubble itself (not the whole list). */
export function bubbleHead(msgs: List, i: number): number {
  while (i > 0 && i < msgs.length && absorbs(msgs, i)) i--;
  return i;
}

/** Bubble head of each message: its own index, or that of the agent reply it continues. */
export function bubbleHeads(msgs: List): number[] {
  const heads = new Array<number>(msgs.length);
  for (let i = 0; i < msgs.length; i++) heads[i] = absorbs(msgs, i) ? (heads[i - 1] ?? i) : i;
  return heads;
}

/** Number of displayed bubbles where at least one message passes `guard`. */
export function countBubbles<T extends GroupableMessage>(
  msgs: readonly T[],
  guard: (m: T) => boolean,
): number {
  const heads = bubbleHeads(msgs);
  const seen = new Set<number>();
  msgs.forEach((m, i) => {
    if (guard(m)) seen.add(heads[i] ?? i);
  });
  return seen.size;
}
