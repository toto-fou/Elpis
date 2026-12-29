// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/render/live.ts — what a reply in stream shows: its finished blocks, then the active one; each text goes on from the previous one. */
import type { MarkdownEngine } from "../../../src/features/chat/render/markdown";
import type { BlockStreamState } from "../../../src/features/chat/render/stream-blocks";

export function liveRender(m: MarkdownEngine): (text: string) => string {
  let state: BlockStreamState | null = null;
  return (text) => {
    const r = m.advanceStream(text, state);
    state = r.state;
    return r.state.blocks.map((b) => b.html).join("") + r.activeHtml;
  };
}
