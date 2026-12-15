// SPDX-License-Identifier: MIT
/** apps/frontend/src/app/root/tab-session.ts — resume after a tab reload (a snapshot of the chat per account) and the return to an OAuth authorization. */
import { schemaEtatGeneration, schemaMetaOutils } from "@elpis/contracts";
import type { Ref } from "vue";

import { validOAuthNext } from "../../features/auth/sso";
import { copyImageFields } from "../../features/images/formats";
import { restoredCaptures } from "../../features/chat/history/history";
import { toolSegments } from "../../features/chat/tools/segments";
import type { ChatMessageData } from "../../features/chat/core/types";
import type { HttpClient } from "../../platform/http/client";
import { t } from "../../platform/i18n";
import { log } from "../../platform/log";

const SESSION_KEY = "elpis_chat_session";
const MAX_AGE_MS = 3600000;

interface SessionAccount {
  id?: unknown;
  user_id?: unknown;
  username?: unknown;
}

/** What the resume reads and rewrites in the chat. */
interface TabChat {
  readonly currentChatTitle?: Ref<string>;
  readonly todoList?: Ref<unknown[]>;
  activeToolCats?(): unknown;
  applyChatTools?(cats: unknown[]): unknown;
  scrollToBottom?(force?: boolean): unknown;
  loadChat?(id: string, opts?: { force?: boolean }): unknown;
  readonly secretsChat?: { reload(chatId: string): unknown };
}

interface TabSessionDeps {
  readonly user: Ref<SessionAccount | null>;
  readonly messages: Ref<ChatMessageData[]>;
  readonly currentChatId: Ref<string | null>;
  readonly http: HttpClient;
  showToast(message: string, type?: string): void;
  chat(): TabChat | null;
}

/** Key of an account's snapshot (another account in the same tab does not take it). */
export function sessionKey(u: SessionAccount | null | undefined): string {
  const uid = (u && (u.id ?? u.user_id ?? u.username)) || "anon";
  return SESSION_KEY + ":" + String(uid as string);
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

export function createTabSession(dep: TabSessionDeps) {
  function saveSession(): void {
    if (!dep.user.value) return;
    const key = sessionKey(dep.user.value);
    try {
      const msgs = dep.messages.value.filter(worthKeeping);
      if (!msgs.length) {
        sessionStorage.removeItem(key);
        return;
      }
      const chat = dep.chat();
      const todos = chat?.todoList?.value;
      sessionStorage.setItem(
        key,
        JSON.stringify({
          chatId: dep.currentChatId.value,
          title: chat?.currentChatTitle ? chat.currentChatTitle.value : "",
          // Tool toggles and tasks: the resume bypasses loadChat, which therefore does not replay them.
          tools: chat?.activeToolCats ? chat.activeToolCats() : null,
          todos: Array.isArray(todos) ? todos : [],
          messages: msgs.map((m) => ({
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
          })),
          savedAt: Date.now(),
        }),
      );
    } catch (err) {
      log.debug("[app] tab session snapshot not stored", err);
    }
  }

  /** Resumes a recent snapshot (under an hour old) when the thread is empty; a run still going is reattached. */
  function restoreSession(): void {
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
        savedAt?: number;
      } | null;
      if (!data?.messages?.length) return;
      if (Date.now() - (data.savedAt ?? 0) > MAX_AGE_MS) {
        sessionStorage.removeItem(key);
        return;
      }
      if (dep.messages.value.length > 0) return;
      const chat = dep.chat();
      dep.currentChatId.value = data.chatId || null;
      if (chat?.currentChatTitle) chat.currentChatTitle.value = data.title || "";
      // Tool toggles first: the panel does not take the empty start-up state for a choice to save.
      try {
        if (Array.isArray(data.tools) && chat?.applyChatTools) chat.applyChatTools(data.tools);
      } catch (err) {
        log.debug("[app] saved tool selection not applied", err);
      }
      // Tasks: a fully settled list does not come back.
      try {
        const td: unknown[] = Array.isArray(data.todos) ? data.todos : [];
        const open = td.some((t) => {
          const s = t && typeof t === "object" ? (t as { status?: unknown }).status : undefined;
          return !!t && s !== "completed" && s !== "cancelled";
        });
        if (chat?.todoList) chat.todoList.value = open ? td : [];
      } catch (err) {
        log.debug("[app] saved task list unreadable", err);
      }
      // Interleaved text/tools view rebuilt from tool_history, as when a chat loads.
      let previousHistory: unknown[] | null = null;
      dep.messages.value = data.messages.map((m) => {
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
        try {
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
        } catch (err) {
          log.warn("[app] tab session restored without tool segments", err);
        }
        return msg;
      });
      sessionStorage.removeItem(key);
      setTimeout(() => {
        void dep.chat()?.scrollToBottom?.(true);
      }, 200);
      // Reload during a turn: if the run is still going, the chat is read again from the database to reattach.
      const id = data.chatId;
      if (id) void chat?.secretsChat?.reload(id);
      if (id && chat?.loadChat) {
        void dep.http
          .request(
            "/api/chat/" + encodeURIComponent(id) + "/generation-status",
            {},
            { schema: schemaEtatGeneration },
          )
          .then((r) => {
            if (
              r.type === "ok" &&
              r.value.generation_running &&
              String(dep.currentChatId.value) === String(id)
            )
              void chat.loadChat?.(id, { force: true });
          });
      }
    } catch (err) {
      log.warn("[app] tab session snapshot unreadable", err);
      try {
        sessionStorage.removeItem(key);
      } catch (errPurge) {
        log.debug("[app] unreadable tab session snapshot not purged", errPurge);
      }
      dep.showToast(t("shell:tab_session.restore_failed"), "error");
    }
  }

  /** Purges the outgoing account's snapshot and the account-less historical key. */
  function purgeSession(account: SessionAccount | null | undefined): void {
    try {
      sessionStorage.removeItem(sessionKey(account));
    } catch (err) {
      log.debug("[app] tab session snapshot not purged", err);
    }
    try {
      sessionStorage.removeItem(SESSION_KEY);
    } catch (err) {
      log.debug("[app] legacy tab session snapshot not purged", err);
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

  return { saveSession, restoreSession, purgeSession, resumeOAuth };
}
