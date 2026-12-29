// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/render/stream-holder.ts — display carrier of a message being streamed: object outside reactivity, one shallow reference per part (body, narration, reasoning), updated each frame without replacing the message. */
import { markRaw, shallowRef } from "vue";
import type { ShallowRef } from "vue";

export interface RenderedBlock {
  i: number;
  html: string;
}

/** Frozen blocks and active-block HTML of a stream part. */
export interface BlockDisplay {
  readonly blocks: readonly RenderedBlock[] | null;
  readonly active: string;
}

export interface StreamHolder {
  readonly body: ShallowRef<BlockDisplay>;
  readonly narration: ShallowRef<BlockDisplay>;
  readonly thinking: ShallowRef<string>;
}

/** Message fields the carrier mirrors. */
interface HolderSource {
  thinking?: string | null;
  _mdBlocks?: readonly RenderedBlock[] | null;
  _mdActiveHtml?: string | null;
  _ppBlocks?: readonly RenderedBlock[] | null;
  _ppActiveHtml?: string | null;
}

const EMPTY: BlockDisplay = Object.freeze({ blocks: null, active: "" });

export function createHolder(): StreamHolder {
  return markRaw({ body: shallowRef(EMPTY), narration: shallowRef(EMPTY), thinking: shallowRef("") });
}

function setBlocks(
  ref: ShallowRef<BlockDisplay>,
  blocks: readonly RenderedBlock[] | null,
  active: string,
): void {
  const v = ref.value;
  if (v.blocks !== blocks || v.active !== active) ref.value = blocks || active ? { blocks, active } : EMPTY;
}

/** Copies the message's display fields into the carrier: only the references whose value changes notify their components. */
export function syncHolder(p: StreamHolder, m: HolderSource): void {
  setBlocks(p.body, m._mdBlocks ?? null, m._mdActiveHtml ?? "");
  setBlocks(p.narration, m._ppBlocks ?? null, m._ppActiveHtml ?? "");
  const t = m.thinking ?? "";
  if (p.thinking.value !== t) p.thinking.value = t;
}
