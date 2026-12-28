// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/history/opening.ts — opening a conversation: the row being opened, the read started on press, resume on click, and the last guarded reads for a return without waiting. */
import { ref } from "vue";
import type { Ref } from "vue";

import type { HttpClient } from "../../../platform/http/client";
import type { ApiResult } from "../../../platform/http/result";

/** Lifetime of a read started on press and never resumed (press released elsewhere, click too late). */
export const PRELOAD_DELAY_MS = 2000;

/** Conversation being opened: the clicked row is marked, the thread being left stays on screen but inert. */
export const openingChat: Ref<string | null> = ref(null);

/** Last conversation that failed to open while it may still exist (network, server error). */
export const failedChat: Ref<string | null> = ref(null);

/** Conversations deleted here, whose "Undo" is still offered: the server has them until it ends. */
export const pendingDeletes = new Set<string>();

interface Preload {
  readonly id: string;
  readonly generation: number;
  readonly reply: Promise<ApiResult<string>>;
  readonly timer: ReturnType<typeof setTimeout>;
}

let current: Preload | null = null;

export const chatUrl = (id: string): string => "/api/saved/chats/" + id;

/** Frees the pending read: its reply, if it arrives, is taken by nobody. */
export function forgetPreload(): void {
  const p = current;
  if (!p) return;
  current = null;
  clearTimeout(p.timer);
}

/** Starts reading a conversation (no server-side effect) before the click opens it; its failure is seen by whoever resumes it. */
export function preload(http: HttpClient, id: string, generation: number): void {
  if (current && current.id === id && current.generation === generation) return;
  forgetPreload();
  current = {
    id,
    generation,
    reply: http.text(chatUrl(id)),
    timer: setTimeout(forgetPreload, PRELOAD_DELAY_MS),
  };
}

/** Main mouse button press on a panel row: the read starts, the click will open it with its reply. */
export function rowPress(
  e: PointerEvent,
  id: string,
  panel: {
    readonly chatSelectMode: boolean;
    readonly currentChatId: string | null;
    preloadChat(id: string): void;
  },
): void {
  if (e.pointerType !== "mouse" || e.button !== 0 || !e.isPrimary) return;
  // The browser opens the link elsewhere.
  if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
  if (panel.chatSelectMode || id === panel.currentChatId) return;
  panel.preloadChat(id);
}

/** Resumes the read started for this conversation (once only), or nothing. */
export function resumePreload(id: string, generation: number): Promise<ApiResult<string>> | null {
  const p = current;
  if (!p || p.id !== id || p.generation !== generation) return null;
  current = null;
  clearTimeout(p.timer);
  return p.reply;
}

/** Last conversations read, kept in memory only (reply text): count and size bounded. */
export const KEPT_MAX = 5;
export const KEPT_CHARS_MAX = 8_000_000;

interface Kept {
  readonly generation: number;
  readonly text: string;
  readonly updated: number;
}

const kept = new Map<string, Kept>();

/** Keeps the read of a conversation (most recent last); the oldest and those of another session go out. */
export function keepChat(id: string, generation: number, text: string, updated: number): void {
  kept.delete(id);
  for (const [key, g] of kept) if (g.generation !== generation) kept.delete(key);
  if (text.length > KEPT_CHARS_MAX) return;
  kept.set(id, { generation, text, updated });
  let total = 0;
  for (const g of kept.values()) total += g.text.length;
  for (const [key, g] of kept) {
    if (kept.size <= KEPT_MAX && total <= KEPT_CHARS_MAX) break;
    kept.delete(key);
    total -= g.text.length;
  }
}

/** Guarded read of this session, if the list does not say it is overtaken (`updated` null: date unknown to the list). */
export function keptChat(id: string, generation: number, updated: number | null): string | null {
  const g = kept.get(id);
  if (!g) return null;
  kept.delete(id);
  if (g.generation !== generation || (updated !== null && updated !== g.updated)) return null;
  kept.set(id, g);
  return g.text;
}

/** Forgets the kept read of one conversation, or all. */
export function forgetChat(id?: string): void {
  if (id === undefined) kept.clear();
  else kept.delete(id);
}
