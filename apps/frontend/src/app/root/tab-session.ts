// SPDX-License-Identifier: MIT
/** apps/frontend/src/app/root/tab-session.ts — resume after a tab reload (a snapshot of the chat per account) and the return to an OAuth authorization. */
import { schemaMetaOutils } from "@elpis/contracts";
import type { Ref } from "vue";

import { validOAuthNext } from "../../features/auth/sso";
import { copyImageFields } from "../../features/images/formats";
import { restoredCaptures } from "../../features/chat/history/history";
import { toolSegments } from "../../features/chat/tools/segments";
import type { UnsentMessage } from "../../features/chat/core/state";
import type { ChatMessageData } from "../../features/chat/core/types";
import { t } from "../../platform/i18n";
import { safely, safelyOrWarn, log } from "../../platform/log";
import { sessionKey } from "./tab-purge";
import type { TabAccount } from "./tab-purge";

const MAX_AGE_MS = 3600000;

/** What the resume reads and rewrites in the chat. */
interface TabChat {
  readonly currentChatTitle?: Ref<string>;
  readonly todoList?: Ref<unknown[]>;
  activeToolCats?(): unknown;
  applyChatTools?(cats: unknown[]): unknown;
  scrollToBottom?(force?: boolean): unknown;
  loadChat?(id: string, opts?: { force?: boolean; resumed?: boolean }): unknown;
  /** Messages the server has not accepted, of any chat. */
  unsent?(): readonly UnsentMessage[];
  restoreUnsent?(left: readonly UnsentMessage[]): void;
  giveBack?(chatId: string): void;
}

interface TabSessionDeps {
  readonly user: Ref<TabAccount | null>;
  readonly messages: Ref<ChatMessageData[]>;
  readonly currentChatId: Ref<string | null>;
  showToast(message: string, type?: string): void;
  chat(): TabChat | null;
}

// Same keep rule as the persistence: what the snapshot loses would be erased in the database on the next turn.
function worthKeeping(m: ChatMessageData): boolean {
  return !!(
    m.role &&
    (m.role === "notice" ||
      m.content ||
      (Array.isArray(m.images) && m.images.length) ||
      (Array.isArray(m.tool_history) && m.tool_history.length) ||
      (m.image_error && typeof m.image_error === "object"))
  );
}

/** A message whose photos the browser has no room for: each comes back as a file that did not leave, which is said. */
const withoutPhotos = (d: UnsentMessage): UnsentMessage => ({
  ...d,
  files: d.files.map((x) => (x.isImage ? { name: x.name, file: new File([], x.name) } : x)),
});

export function createTabSession(dep: TabSessionDeps) {
  function saveSession(): void {
    if (!dep.user.value) return;
    const key = sessionKey(dep.user.value);
    try {
      const chat = dep.chat();
      const unsent = chat?.unsent?.() ?? [];
      const msgs = dep.messages.value.filter(worthKeeping);
      if (!msgs.length && !unsent.length) {
        sessionStorage.removeItem(key);
        return;
      }
      const todos = chat?.todoList?.value;
      const snapshot = {
        chatId: dep.currentChatId.value,
        title: chat?.currentChatTitle ? chat.currentChatTitle.value : "",
        // Tool toggles and tasks: the resume bypasses loadChat, which therefore does not replay them.
        tools: chat?.activeToolCats ? chat.activeToolCats() : null,
        todos: Array.isArray(todos) ? todos : [],
        savedAt: Date.now(),
      };
      const messages = msgs.map((m) => ({
        role: m.role,
        content: m.content,
        images: m.images,
        files: m.files,
        displayContent: m.displayContent,
        thinking: m.thinking,
        isError: m.isError,
        errorMessage: m.errorMessage,
        errorDetail: m.errorDetail,
        errorKind: m.errorKind,
        tool_meta: m.tool_meta,
        _thinkingMs: m._thinkingMs,
        metrics: m.metrics,
        tool_history: m.tool_history,
        tool_history_delta: m.tool_history_delta,
        taskRuns: m.taskRuns,
        isTruncated: m.isTruncated,
        kind: m.kind,
        ts: m.ts,
        round: m.round,
        tokens_after: m.tokens_after,
        summary: m.summary,
        files_changed: m.files_changed,
        origin: m.origin,
        wake: m.wake,
        ...copyImageFields(m),
      }));
      // Too large with its photos: the server has the thread, this page alone has what was not sent.
      for (const kept of [
        { messages, unsent },
        { messages: [], unsent },
        { messages: [], unsent: unsent.map(withoutPhotos) },
      ])
        try {
          sessionStorage.setItem(key, JSON.stringify({ ...snapshot, ...kept }));
          return;
        } catch (err) {
          log.debug("[app] tab session snapshot too large", err);
        }
    } catch (err) {
      log.debug("[app] tab session snapshot not stored", err);
    }
  }

  /** Shows a recent snapshot (under an hour old) when the thread is empty, then reads the chat again: it may have gone on or been deleted elsewhere. Another chat asked for by the address wins. */
  function restoreSession(asked: string | null = null): void {
    const key = sessionKey(dep.user.value);
    try {
      const raw = sessionStorage.getItem(key);
      if (!raw) return;
      const data = JSON.parse(raw) as {
        chatId?: string | null;
        title?: string;
        tools?: unknown;
        todos?: unknown;
        messages?: ChatMessageData[];
        unsent?: UnsentMessage[];
        savedAt?: number;
      } | null;
      if (!data?.messages) return;
      const recent = Date.now() - (data.savedAt ?? 0) <= MAX_AGE_MS;
      if (recent) dep.chat()?.restoreUnsent?.(data.unsent ?? []);
      if (!recent || (asked !== null && data.chatId !== asked)) {
        sessionStorage.removeItem(key);
        return;
      }
      if (dep.messages.value.length > 0) return;
      const chat = dep.chat();
      dep.currentChatId.value = data.chatId || null;
      if (chat?.currentChatTitle) chat.currentChatTitle.value = data.title || "";
      // Tool toggles first: the panel does not take the empty start-up state for a choice to save.
      safely("[app] saved tool selection not applied", () => {
        if (Array.isArray(data.tools) && chat?.applyChatTools) chat.applyChatTools(data.tools);
      });
      // Tasks: a fully settled list does not come back.
      safely("[app] saved task list unreadable", () => {
        const td: unknown[] = Array.isArray(data.todos) ? data.todos : [];
        const open = td.some((t) => {
          const s = t && typeof t === "object" ? (t as { status?: unknown }).status : undefined;
          return !!t && s !== "completed" && s !== "cancelled";
        });
        if (chat?.todoList) chat.todoList.value = open ? td : [];
      });
      // Interleaved text/tools view rebuilt from tool_history, as when a chat loads.
      let previousHistory: unknown[] | null = null;
      // A page without a chat holds nothing but messages that have not left: they go back to the composer.
      dep.messages.value = (data.chatId ? data.messages : []).map((m) => {
        const msg: ChatMessageData = {
          ...m,
          events: [],
          thinkingOpen: false,
          isStreaming: false,
          isTruncated: !!m.isTruncated,
        };
        // Snapshot read back from the browser: the steps' meta is validated again, as when a chat loads.
        const parsed = m.role === "assistant" && m.tool_meta ? schemaMetaOutils.safeParse(m.tool_meta) : null;
        const meta = parsed?.success ? parsed.data : null;
        if (meta) msg.tool_meta = meta;
        else delete msg.tool_meta;
        safelyOrWarn("[app] tab session restored without tool segments", () => {
          if (m.role === "assistant" && Array.isArray(m.tool_history) && m.tool_history.length) {
            const segs = toolSegments.parseToolHistorySegments(m.tool_history, {
              prevHistory: previousHistory,
              delta: !!m.tool_history_delta,
              finalContent: (typeof m.content === "string" ? m.content : "") || "",
              meta,
            });
            if (segs?.toolSteps.length) {
              // Rebuilt steps: same shape as the stream's (EtapeChat), typed separately by the parser.
              msg.toolSteps = segs.toolSteps as unknown as ChatMessageData["toolSteps"];
              msg.segTexts = segs.segTexts;
              // Screenshots read again from the server, as when the chat loads (the live blobs are lost).
              const captures = meta
                ? restoredCaptures(segs.toolSteps as unknown as Record<string, unknown>[], meta)
                : [];
              if (captures.length)
                msg.webScreenshots = captures as unknown as ChatMessageData["webScreenshots"];
            }
            previousHistory = m.tool_history;
          }
        });
        return msg;
      });
      sessionStorage.removeItem(key);
      setTimeout(() => {
        void dep.chat()?.scrollToBottom?.(true);
      }, 200);
      if (data.chatId) void chat?.loadChat?.(data.chatId, { force: true, resumed: true });
      else chat?.giveBack?.("");
    } catch (err) {
      log.warn("[app] tab session snapshot unreadable", err);
      safely("[app] unreadable tab session snapshot not purged", () => sessionStorage.removeItem(key));
      dep.showToast(t("shell:tab_session.restore_failed"), "error");
    }
  }

  /** Goes back to `/oauth/authorize?…` of this origin once signed in (never an open redirect). */
  function resumeOAuth(): boolean {
    if (!dep.user.value) return false;
    const next = validOAuthNext(window.location.search);
    if (next === "") return false;
    window.location.replace(next);
    return true;
  }

  return { saveSession, restoreSession, resumeOAuth };
}
