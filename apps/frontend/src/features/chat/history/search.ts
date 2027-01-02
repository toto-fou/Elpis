// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/history/search.ts — search inside the conversation (deferred highlight) and among the chats: the titles of the list answer at once, a deferred request adds what the server finds in the texts and the archives, only the last one applies. */
import { schemaFoundChats } from "@elpis/contracts";
import type { FoundChat } from "@elpis/contracts";
import type * as Vue from "vue";
import type { Ref } from "vue";

import type { HttpClient } from "../../../platform/http/client";
import { t } from "../../../platform/i18n";
import { log } from "../../../platform/log";
import { chatTitle } from "../../../utils/chat-title";
import { foldText } from "../../../utils/pure-utils";
import { captureSession } from "../../auth/session-guard";
import { chatsOf } from "./history";
import type { SavedChat } from "./history";

/** Chats the server found, by id, with the text around the place found when it is not the title. */
type FoundChats = ReadonlyMap<string, FoundChat["excerpt"]>;

interface ChatSearchApi {
  messageSearch: Ref<string>;
  messageSearchActive: Ref<boolean>;
  messageSearchQ: Ref<string>;
  resetMessageSearch(): void;
  searchMessages(words: string): Promise<void>;
  chatSearch: Ref<string>;
  foundChats: Ref<FoundChats>;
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
/** A single letter is in nearly every text. */
const MIN_CHARS = 2;
/** Most recent chats the sidebar always lists. */
const RECENT_ROWS = 100;

/** Title containing every word of the input, case and accents ignored, as the server searches; all of them do an empty one. */
export function titleMatches(title: string, input: string): boolean {
  const plain = foldText(title);
  return foldText(input)
    .trim()
    .split(/\s+/)
    .every((word) => plain.includes(word));
}

/** Rows of the sidebar, newest first: the active chats but the older ones of a project, when its page lists them (`projectPages`); during a search, those whose title matches, then the others the server found. */
export function listedChats(
  chats: readonly SavedChat[],
  input: string,
  found: FoundChats,
  projectPages = true,
): (SavedChat & Pick<FoundChat, "excerpt">)[] {
  const rows = chats.toSorted((a, b) => Number(b.updated_at) - Number(a.updated_at));
  const active = rows.filter((c) => !c.archived);
  if (!input.trim())
    return active.filter((c, i) => !projectPages || i < RECENT_ROWS || (c.project_id ?? null) === null);
  const titled = new Set(active.filter((c) => titleMatches(chatTitle(c.title), input)));
  const others = rows.filter((c) => !titled.has(c) && found.has(c.id));
  return [...titled, ...others.map((c) => ({ ...c, excerpt: found.get(c.id) }))];
}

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

  /** Opens the search of the displayed chat on words it has: its bar goes to the first place. */
  async function searchMessages(words: string): Promise<void> {
    resetMessageSearch();
    await nextTick();
    messageSearch.value = messageSearchQ.value = words;
    messageSearchActive.value = true;
  }

  const chatSearch = ref("");
  const foundChats = ref<FoundChats>(new Map());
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
    const r = await http.get("/api/saved/chats/search?q=" + encodeURIComponent(q), schemaFoundChats);
    if (seq === sequence) {
      if (r.type === "ok") {
        failureReported = false;
        // The archived ones join the list of the known chats: every action works on them.
        const known = new Set(chats.value.map((c) => c.id));
        chats.value.push(...chatsOf(r.value).filter((c) => !known.has(c.id)));
        foundChats.value = new Map(r.value.items.map((c) => [c.id, c.excerpt]));
      } else if (r.type !== "stale" && r.type !== "aborted") {
        reportSearchFailure(r.type, sessionActive);
      }
      isSearchingChats.value = false;
    }
  }

  // Again when the list changes: a chat was written, archived or restored.
  watch([chatSearch, chats], ([val]) => {
    clearTimeout(searchTimer);
    // Each keystroke makes the request in flight stale: its reply writes nothing more. The rows found so far stay until the next ones.
    const seq = ++sequence;
    isSearchingChats.value = val.trim().length >= MIN_CHARS;
    if (isSearchingChats.value) searchTimer = setTimeout(() => void search(val, seq), SEARCH_DELAY_MS);
    else foundChats.value = new Map();
  });

  return {
    messageSearch,
    messageSearchActive,
    messageSearchQ,
    resetMessageSearch,
    searchMessages,
    chatSearch,
    foundChats,
    isSearchingChats,
    searchOpen,
    chatSearchRef,
    openChatSearch,
    closeChatSearch,
  };
}
