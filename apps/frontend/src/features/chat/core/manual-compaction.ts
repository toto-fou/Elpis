// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/core/manual-compaction.ts — manual compaction (/compact command, button near the gauge) and compaction state of the displayed chat (ported from `app-chat.js`). */
import { nextTick, watch } from "vue";
import { z } from "zod";

import { compactionSkipLabel } from "./formats.ts";
import type { ChatCore } from "./links.ts";
import type { Dict } from "./types.ts";
import { failureMessage } from "../../../platform/http/result";
import { t } from "../../../platform/i18n";
import { log } from "../../../platform/log";

const schemaBody = z.unknown();

interface CompactionOutcome {
  ok?: boolean;
  after?: number;
  summary?: string;
  reason?: string;
}

const isObject = (v: unknown): v is Dict => !!v && typeof v === "object" && !Array.isArray(v);

export function createManualCompaction(c: ChatCore) {
  const { r, ctx, e, f, l } = c;
  let noticeTimer: ReturnType<typeof setTimeout> | null = null;

  async function refreshCompressionState(): Promise<void> {
    const id = r.currentChatId.value;
    if (!id) {
      e.compressionState.value = null;
      e.compressionCapped.value = null;
      return;
    }
    const res = await ctx.http.request(
      "/api/chat/" + encodeURIComponent(id) + "/compression-state",
      {},
      { schema: schemaBody },
    );
    if (String(r.currentChatId.value) !== String(id)) return;
    if (res.type === "ok") {
      const d = res.value;
      e.compressionState.value = isObject(d) ? d : null;
      e.compressionCapped.value =
        isObject(d) && d["reason"] === "max_reached"
          ? { round: Number(d["round"]) || 0, max: Number(d["max"]) || 0 }
          : null;
    } else {
      e.compressionState.value = null;
      e.compressionCapped.value = null;
    }
  }

  // Compaction line scoped to the chat that starts it; success becomes a persisted notice in the thread.
  async function manualCompress(): Promise<void> {
    const id = r.currentChatId.value;
    if (!id) {
      ctx.showToast(t("chat:core.compaction.nothing"), "info");
      return;
    }
    if (e.manualCompressBusy.value) return;
    e.manualCompressBusy.value = true;
    e.manualCompressChatId.value = id;
    const t0 = Date.now();
    if (noticeTimer) {
      clearTimeout(noticeTimer);
      noticeTimer = null;
    }
    let estimatedMs = 10000;
    try {
      estimatedMs = l.estimateCompressionMs("self") || 10000;
    } catch (err) {
      log.debug("[chat] compression estimate unavailable", err);
    }
    e.compactionNotice.value = { state: "running", chatId: id, pct: 0 };
    const startPct = Date.now();
    // Progress driven by JS (under reduced motion, CSS animations are cut).
    const pctTimer = setInterval(() => {
      const cn = e.compactionNotice.value;
      if (!cn || cn.state !== "running" || cn.chatId !== id) {
        clearInterval(pctTimer);
        return;
      }
      const elapsed = Date.now() - startPct;
      const pct =
        elapsed <= estimatedMs
          ? Math.round((elapsed / estimatedMs) * 70)
          : Math.min(88, 70 + Math.round(((elapsed - estimatedMs) / estimatedMs) * 18));
      e.compactionNotice.value = { ...cn, pct };
    }, 350);
    void nextTick(() => l.scrollToBottom());
    const conclude = (v: CompactionOutcome): void => {
      clearInterval(pctTimer);
      if (v.ok) {
        e.compactionNotice.value = null;
        if (r.currentChatId.value === id) {
          r.messages.value.push(
            Object.freeze({
              role: "notice",
              kind: "compaction",
              ts: Date.now() / 1000,
              tokens_after: v.after || 0,
              summary: v.summary || "",
              content: "",
            }),
          );
          void nextTick(() => l.scrollToBottom());
        }
      } else
        e.compactionNotice.value = {
          state: "skip",
          chatId: id,
          reason: v.reason || t("chat:core.compaction.failed"),
        };
    };
    try {
      const res = await ctx.http.request(
        "/api/chat/" + encodeURIComponent(id) + "/compress",
        { method: "POST" },
        {
          json: { model: e.selectedModel.value || null, connector_id: e.selectedConnector.value || null },
          schema: schemaBody,
        },
      );
      const raw: unknown = res.type === "ok" ? res.value : "error" in res ? res.error.raw : null;
      const d = isObject(raw) ? raw : null;
      if (res.type === "ok" && d && d["compressed"]) {
        const st = isObject(d["stats"]) ? d["stats"] : {};
        try {
          l.recordCompressionDuration(String(st["path"] || "self"), Date.now() - t0);
        } catch (err) {
          log.debug("[chat] compression duration not recorded", err);
        }
        if (r.currentChatId.value === id) {
          // The last measure describes the pre-compaction history: the gauge restarts hidden.
          f.lastCtxUsed = 0;
          e.ctxRealPct.value = 0;
          e.ctxUsage.value = null;
        }
        conclude({
          ok: true,
          after: Number(st["tokens_after"]) || 0,
          summary: String(st["summary_xml"] || ""),
        });
      } else if (res.type === "conflict") {
        const reason = String((d && (d["detail"] || d["reason"] || d["error"])) || "");
        conclude({
          reason: reason.includes("generation")
            ? t("chat:core.compaction.generating")
            : reason.includes("chat_modified")
              ? t("chat:core.compaction.chat_changed")
              : t("chat:core.compaction.already_running"),
        });
      } else if (d && d["reason"]) conclude({ reason: compactionSkipLabel(d["reason"]) });
      else if (res.type === "stale" || res.type === "expired")
        conclude({ reason: t("chat:core.compaction.failed") });
      else
        conclude({
          reason:
            failureMessage(res, t("chat:core.compaction.failed_retry")) ?? t("chat:core.compaction.failed"),
        });
    } catch (err) {
      log.warn("[chat] compression result not shown", err);
      conclude({ reason: t("chat:core.compaction.failed") });
    } finally {
      e.manualCompressBusy.value = false;
      e.manualCompressChatId.value = null;
      if (e.compactionNotice.value && e.compactionNotice.value.state === "skip")
        noticeTimer = setTimeout(() => {
          e.compactionNotice.value = null;
        }, 6000);
      if (r.currentChatId.value === id) void refreshCompressionState();
    }
  }

  // Conversation change: voice follows the displayed thread (not at the birth of the new chat id).
  watch(r.currentChatId, (_next, previous) => {
    if (previous)
      try {
        l.voice().cancelVoice();
      } catch (err) {
        log.debug("[chat] voice cancel on chat switch", err);
      }
    e.compressionCapped.value = null;
    e.compressionState.value = null;
    f.lastCtxUsed = 0;
    e.ctxRealPct.value = 0;
    e.ctxUsage.value = null;
    void refreshCompressionState();
  });

  return { refreshCompressionState, manualCompress };
}
