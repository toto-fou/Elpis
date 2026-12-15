// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/page/message-search.ts — results of the in-conversation search: ranks of the messages containing the text, next and previous stepping in a loop. */

/** Ranks of the messages whose text contains the query (case ignored). */
export function foundRanks(messages: readonly unknown[], request: string): number[] {
  const q = request.trim().toLowerCase();
  if (!q) return [];
  const out: number[] = [];
  messages.forEach((m, i) => {
    const content = (m as { content?: unknown } | null)?.content;
    if (typeof content === "string" && content.toLowerCase().includes(q)) out.push(i);
  });
  return out;
}

/** Next (+1) or previous (-1) position in the list, in a loop; -1 if the list is empty. */
export function neighborPosition(position: number, total: number, step: 1 | -1): number {
  if (total <= 0) return -1;
  if (position < 0) return step === 1 ? 0 : total - 1;
  return (position + step + total) % total;
}
