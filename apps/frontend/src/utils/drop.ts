// SPDX-License-Identifier: MIT
/** apps/frontend/src/utils/drop.ts — timestamp of the last handled drop: a drop on a tree folder or a dedicated zone is not handled again by the parent zone. */

let lastDropAt = 0;

export function markDropHandled(): void {
  lastDropAt = Date.now();
}

/** True if a drop was handled less than `ms` milliseconds ago. */
export function wasDropHandled(ms: number): boolean {
  return lastDropAt > 0 && Date.now() - lastDropAt < ms;
}
