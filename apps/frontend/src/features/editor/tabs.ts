// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/tabs.ts — pure editor tab rules: two-part label, same-name hints, pinning, reordering, menu position. */

export interface EditorTab {
  path: string;
  name: string;
  pinned?: boolean;
  [key: string]: unknown;
}

export interface FileMeta {
  icon: string;
  color: string;
}

/** Head (cut with an ellipsis at the cap) and tail kept whole (extension and a few characters). */
export function labelParts(name: unknown): { head: string; tail: string } {
  const s = String(name ?? "");
  if (s.length <= 12) return { head: s, tail: "" };
  const point = s.lastIndexOf(".");
  const ext = point > 0 && s.length - point <= 8 ? s.length - point : 0;
  const keep = Math.min(s.length - 4, ext ? ext + 4 : 5);
  return { head: s.slice(0, s.length - keep), tail: s.slice(s.length - keep) };
}

/** For same-named tabs, the shortest folder suffix that tells them apart ("/" at the root). */
export function homonymHints(tabs: readonly EditorTab[]): Record<string, string> {
  const byName = new Map<string, string[]>();
  for (const t of tabs) {
    const list = byName.get(t.name);
    if (list) list.push(t.path);
    else byName.set(t.name, [t.path]);
  }
  const hints: Record<string, string> = {};
  const folderOf = (p: string, n: number): string => p.split("/").slice(0, -1).slice(-n).join("/");
  for (const paths of byName.values()) {
    if (paths.length < 2) continue;
    for (const p of paths) {
      const folders = p.split("/").slice(0, -1);
      let n = 1;
      let hint = folders.slice(-1).join("/");
      while (n < folders.length && paths.some((q) => q !== p && folderOf(q, n) === hint)) {
        n++;
        hint = folders.slice(-n).join("/");
      }
      hints[p] = hint || "/";
    }
  }
  return hints;
}

/** Toggles the pin: pinned → end of the pinned group, unpinned → start of the others. Null if absent. */
export function togglePin<T extends EditorTab>(tabs: readonly T[], path: string): T[] | null {
  const list = tabs.slice();
  const i = list.findIndex((t) => t.path === path);
  if (i < 0) return null;
  const current = list[i] as T;
  const tab = { ...current, pinned: !current.pinned };
  list.splice(i, 1);
  const pinnedEnd = list.reduce((n, t, k) => (t.pinned ? k + 1 : n), 0);
  list.splice(pinnedEnd, 0, tab);
  return list;
}

/** Drops `source` on `target` (behind it if it was after), bounded to its pin group. Null if nothing changes. */
export function moveTab<T extends EditorTab>(tabs: readonly T[], source: string, target: string): T[] | null {
  if (!source || source === target) return null;
  const list = tabs.slice();
  const from = list.findIndex((t) => t.path === source);
  if (from < 0) return null;
  const moved = list.splice(from, 1)[0] as T;
  let to = list.findIndex((t) => t.path === target);
  if (to < 0) return null;
  if (from <= to) to += 1;
  const pinnedCount = list.filter((t) => t.pinned).length;
  to = moved.pinned ? Math.min(to, pinnedCount) : Math.max(to, pinnedCount);
  to = Math.min(to, list.length);
  list.splice(to, 0, moved);
  return list;
}

/** Position of the context menu, bounded to the window (menu of 220 × 380 px). */
export function positionMenu(
  x: number,
  y: number,
  windowWidth: number,
  windowHeight: number,
): { x: number; y: number } {
  return { x: Math.min(x, windowWidth - 220 - 8), y: Math.min(y, windowHeight - 380 - 8) };
}
