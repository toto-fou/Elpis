// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/history/search.ts — search inside the conversation (deferred highlight) and in chat history (panel titles filtered at once, a deferred request completes them, only the last one applies). */
import type * as Vue from "vue";
import type { Ref } from "vue";
import { z } from "zod";

import type { HttpClient } from "../../../platform/http/client";
import { t } from "../../../platform/i18n";
import { log } from "../../../platform/log";
import { captureSession } from "../../auth/session-guard";

/** Search reply: the list is read field by field below, an unexpected body gives an empty list. */
const schemaSearch = z.unknown();

interface SearchResult {
  id?: string;
  title?: string;
  [key: string]: unknown;
}

interface ChatSearchApi {
  messageSearch: Ref<string>;
  messageSearchActive: Ref<boolean>;
  messageSearchQ: Ref<string>;
  resetMessageSearch(): void;
  chatSearch: Ref<string | null>;
  chatSearchResults: Ref<SearchResult[]>;
  isSearchingChats: Ref<boolean>;
  searchOpen: Ref<boolean>;
  chatSearchRef: Ref<HTMLInputElement | null>;
  openChatSearch(): void;
  closeChatSearch(): void;
  cancelPendingSearch(): void;
}

/** What the ported factories receive from Vue (the single bridge instance, also the Node harness stub). */
export type SearchVueApi = Pick<typeof Vue, "ref" | "watch" | "nextTick">;

export const HIGHLIGHT_DELAY_MS = 250;
export const SEARCH_DELAY_MS = 300;

function readResults(body: unknown): SearchResult[] {
  const items = body && typeof body === "object" ? (body as { items?: unknown }).items : null;
  return Array.isArray(items) ? items.filter((x): x is SearchResult => !!x && typeof x === "object") : [];
}

type FoundRow = { readonly id?: unknown; readonly title?: unknown };

/** Title containing the input, case ignored (the server search runs on titles). */
export function titleMatches(title: unknown, input: string): boolean {
  const q = input.trim().toLocaleLowerCase();
  const text = String(title ?? "").toLocaleLowerCase();
  return !!q && text.includes(q);
}

/** Displayed results: panel titles first, in their order, then those the server adds after. */
export function mergeResults<C extends FoundRow, S extends FoundRow>(
  input: string,
  known: readonly C[],
  server: readonly S[],
): (C | S)[] {
  const out: (C | S)[] = known.filter((c) => titleMatches(c.title, input));
  const seen = new Set(out.map((c) => String(c.id)));
  for (const r of server) {
    if (seen.has(String(r.id))) continue;
    seen.add(String(r.id));
    out.push(r);
  }
  return out;
}

/** Same contract as the former `setupChatSearch(vue, refs, { http })` in chat/_search.js. */
export function createChatSearch(
  vue: SearchVueApi,
  _refs: unknown,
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

  const chatSearch = ref<string | null>("");
  const chatSearchResults = ref<SearchResult[]>([]);
  const isSearchingChats = ref(false);
  const searchOpen = ref(false);
  const chatSearchRef = ref<HTMLInputElement | null>(null);

  function openChatSearch(): void {
    searchOpen.value = true;
    void nextTick(() => chatSearchRef.value?.focus());
  }

  function closeChatSearch(): void {
    chatSearch.value = "";
    searchOpen.value = false;
  }

  let searchTimer: ReturnType<typeof setTimeout> | null = null;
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
      { schema: schemaSearch },
    );
    if (seq === sequence) {
      if (r.type === "ok") {
        failureReported = false;
        chatSearchResults.value = readResults(r.value);
      } else if (r.type !== "stale" && r.type !== "aborted") {
        reportSearchFailure(r.type, sessionActive);
      }
      isSearchingChats.value = false;
    }
  }

  watch(chatSearch, (val) => {
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = null;
    // Each keystroke makes the request in flight stale: its reply writes nothing more.
    const seq = ++sequence;
    if (!val || !String(val).trim()) {
      chatSearchResults.value = [];
      isSearchingChats.value = false;
      return;
    }
    // Previous reply kept for what still matches: nothing flickers between two keystrokes.
    const kept = chatSearchResults.value.filter((r) => titleMatches(r.title, String(val)));
    if (kept.length !== chatSearchResults.value.length) chatSearchResults.value = kept;
    isSearchingChats.value = true;
    searchTimer = setTimeout(() => {
      searchTimer = null;
      void search(String(val), seq);
    }, SEARCH_DELAY_MS);
  });

  function cancelPendingSearch(): void {
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = null;
    sequence++;
    isSearchingChats.value = false;
  }

  return {
    messageSearch,
    messageSearchActive,
    messageSearchQ,
    resetMessageSearch,
    chatSearch,
    chatSearchResults,
    isSearchingChats,
    searchOpen,
    chatSearchRef,
    openChatSearch,
    closeChatSearch,
    cancelPendingSearch,
  };
}
