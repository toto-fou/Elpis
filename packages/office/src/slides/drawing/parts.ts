// SPDX-License-Identifier: MIT
/** packages/office/src/slides/drawing/parts.ts — what is too long for one slide cut into parts of about the same height. */

/** A piece that is not cut; the space above it counts when another one stands over it. */
export interface Block {
  before?: number;
  height: number;
}

function cut<B extends Block>(blocks: readonly B[], most: number): B[][] {
  const parts: B[][] = [];
  let used = Infinity;
  for (const block of blocks) {
    const under = used + (block.before ?? 0) + block.height;
    if (under <= most) parts.at(-1)?.push(block);
    else parts.push([block]);
    used = under <= most ? under : block.height;
  }
  return parts;
}

/** Blocks in as few parts as it takes to hold in `room`, none much longer than the others. */
export function evenParts<B extends Block>(blocks: readonly B[], room: number): B[][] {
  let parts = cut(blocks, room);
  for (let most = room * 0.95; parts.length > 1 && most > 0; most -= room * 0.05) {
    const closer = cut(blocks, most);
    if (closer.length > parts.length) break;
    parts = closer;
  }
  return parts;
}
