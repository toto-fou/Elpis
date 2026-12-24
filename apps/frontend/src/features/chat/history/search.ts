// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/history/search.ts — search inside the conversation (deferred highlight) and in chat history (the list is filtered at once, a deferred request completes it, only the last one applies). */
import type * as Vue from "vue";
import type { Ref } from "vue";
import { z } from "zod";

import type { HttpClient } from "../../../platform/http/client";
import { t } from "../../../platform/i18n";
import { log } from "../../../platform/log";
import { captureSession } from "../../auth/session-guard";
import { chatsOf } from "./history";
import type { SavedChat } from "./history";

interface ChatSearchApi {
  messageSearch: Ref<string>;
  messageSearchActive: Ref<boolean>;
  messageSearchQ: Ref<string>;
  resetMessageSearch(): void;
  chatSearch: Ref<string>;
  isSearchingChats: Ref<boolean>;
  searchOpen: Ref<boolean>;
  chatSearchRef: Ref<HTMLInputElement | null>;
  openChatSearch(): void;
  closeChatSearch(): void;
}

/** What the ported factories receive from Vue (the single bridge instance, also the Node harness stub). */
export type SearchVueApi = Pick<typeof Vue, "ref" | "watch" | "nextTick">;

export const HIGHLIGHT_DELAY_MS = 250;
export const SEARCH_DELAY_MS = 300;

/** Title containing the input, case ignored, as the server searches; all of them do an empty one. */
export const titleMatches = (title: string, input: string): boolean =>
  title.toLocaleLowerCase().includes(input.trim().toLocaleLowerCase());

export function createChatSearch(
  vue: SearchVueApi,
  { chats }: { readonly chats: Ref<SavedChat[]> },
  ctx: {
    http: HttpClient;
    showToast(message: string, type?: string): void;
  },
): ChatSearchApi {
  const { ref, watch, nextTick } = vue;
  const { http, showToast } = ctx;
  const messageSearch = ref("");
  const messageSearchActive = ref(false);
  // Deferred mirror of the input: only it re-renders the rows; clearing is immediate.
  const messageSearchQ = ref("");
  let highlightTimer: ReturnType<typeof setTimeout> | undefined;
  watch(messageSearch, (val) => {
    clearTimeout(highlightTimer);
    const v = val == null ? "" : String(val);
    if (!v.trim()) {
      messageSearchQ.value = "";
      return;
    }
    highlightTimer = setTimeout(() => {
      messageSearchQ.value = v;
    }, HIGHLIGHT_DELAY_MS);
  });
  watch(messageSearchActive, (active) => {
    if (active) return;
    clearTimeout(highlightTimer);
    messageSearchQ.value = "";
  });

  function resetMessageSearch(): void {
    messageSearch.value = "";
    messageSearchActive.value = false;
  }

  const chatSearch = ref("");
  const isSearchingChats = ref(false);
  const searchOpen = ref(false);
  const chatSearchRef = ref<HTMLInputElement | null>(null);

  function openChatSearch(): void {
    searchOpen.value = true;
    void nextTick(() => chatSearchRef.value?.focus());
  }

  /** The rows come back first: the list does not animate while a search is open. */
  function closeChatSearch(): void {
    chatSearch.value = "";
    void nextTick(() => (searchOpen.value = false));
  }

  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  // Token: a slow reply to an overtaken request writes nothing and does not clear the indicator.
  let sequence = 0;

  // One message until a search succeeds again (a failing search would otherwise warn on every keystroke).
  let failureReported = false;
  function reportSearchFailure(cause: unknown, sessionActive: () => boolean): void {
    log.warn("[chat] chat search failed", cause);
    if (failureReported || !sessionActive()) return;
    failureReported = true;
    showToast(t("chat:history.search_failed"), "error");
  }

  async function search(q: string, seq: number): Promise<void> {
    const sessionActive = captureSession(http.session);
    const r = await http.request(
      "/api/saved/chats/search?q=" + encodeURIComponent(q),
      {},
      { schema: z.unknown() },
    );
    if (seq === sequence) {
      if (r.type === "ok") {
        failureReported = false;
        // The server also finds the chats beyond the cap of the list: they join it, every action works on them.
        const known = new Set(chats.value.map((c) => c.id));
        chats.value.push(...chatsOf(r.value).filter((c) => !known.has(c.id)));
      } else if (r.type !== "stale" && r.type !== "aborted") {
        reportSearchFailure(r.type, sessionActive);
      }
      isSearchingChats.value = false;
    }
  }

  // Again when the list is read again: it has lost what the search had added.
  watch([chatSearch, chats], ([val]) => {
    clearTimeout(searchTimer);
    // Each keystroke makes the request in flight stale: its reply writes nothing more.
    const seq = ++sequence;
    isSearchingChats.value = !!val.trim();
    if (isSearchingChats.value) searchTimer = setTimeout(() => void search(val, seq), SEARCH_DELAY_MS);
  });

  return {
    messageSearch,
    messageSearchActive,
    messageSearchQ,
    resetMessageSearch,
    chatSearch,
    isSearchingChats,
    searchOpen,
    chatSearchRef,
    openChatSearch,
    closeChatSearch,
  };
}
