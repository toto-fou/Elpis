// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/render/chat-render.ts — conversation-side render (ported from `chat/_rendering.js`): the page's Markdown engine, click, export, enrichment of blocks outside components, composer height. */
import type * as Vue from "vue";
import type { Ref } from "vue";
import { z } from "zod";

import type { HttpClient } from "../../../platform/http/client";

import { t } from "../../../platform/i18n.ts";
import { parsePath } from "../../../utils/pure-utils.ts";
import { exportChat } from "../export.ts";
import type { ExportFormat, ExportedMessage } from "../export.ts";
import { scheduleSweep } from "./highlighting.ts";
import { sweepCharts, markdownClick, configureEnrichment, clearCharts } from "./enrichment.ts";
import type { MarkdownEngine } from "./markdown.ts";

export interface ChatRenderRefs {
  messages: Ref<readonly ExportedMessage[]>;
  currentChatId: Ref<string | null>;
  user: Ref<{ username?: string } | null>;
  settings: Ref<{ assistant_name?: string }>;
  inputRef: Ref<HTMLTextAreaElement | null>;
  chatContainer: Ref<HTMLElement | null>;
  currentChatTitle: Ref<string>;
}

interface ChatRenderContext {
  http?: HttpClient;
  openInEditor?: (path: string, line?: number | null, column?: number | null) => void;
}

export function createChatRender(
  engine: MarkdownEngine,
  vue: Pick<typeof Vue, "ref" | "nextTick">,
  refs: ChatRenderRefs,
  ctx: ChatRenderContext | null,
) {
  const { ref } = vue;
  const { messages, currentChatId, user, settings, inputRef, currentChatTitle } = refs;
  const http = ctx?.http;
  if (http) {
    configureEnrichment({
      // A server refusal returns its body (`{ok: false, detail}`): the reference shows this detail.
      readJson: async (url) => {
        const r = await http.request(url, {}, { schema: z.unknown() });
        if (r.type === "ok") return r.value;
        if ("error" in r && r.error.raw !== null && typeof r.error.raw === "object") return r.error.raw;
        throw new Error("chart reference not loaded: " + r.type);
      },
      currentChat: () => currentChatId.value || "",
    });
  } else configureEnrichment({ currentChat: () => currentChatId.value || "" });

  function handleMarkdownClick(event: Event): void {
    markdownClick(event, {
      ...(ctx && typeof ctx.openInEditor === "function" ? { openInEditor: ctx.openInEditor } : {}),
      parsePath,
    });
  }

  // The views that set this HTML themselves (modals, routines, skills, editor) have no component to schedule the highlighting.
  function renderMarkdown(text: string | null | undefined): string {
    const html = engine.renderMarkdown(text);
    scheduleSweep();
    return html;
  }

  let imageSize = 0;
  // One-line floor (two on the new-chat page, through ZoneSaisie's min-height): the bar grows up to 150 px; one measure per frame, not a forced layout per keystroke.
  function autoResize(): void {
    if (imageSize) return;
    imageSize = requestAnimationFrame(() => {
      imageSize = 0;
      const el = inputRef.value;
      if (!el) return;
      el.style.height = "auto";
      el.style.height = Math.max(40, Math.min(el.scrollHeight, 150)) + "px";
    });
  }

  const showExportFormatMenu = ref(false);

  function exportChatAs(format: ExportFormat): void {
    showExportFormatMenu.value = false;
    exportChat(format, {
      messages: messages.value,
      titre: currentChatTitle.value || t("chat:render.export_title"),
      chatId: currentChatId.value || "export",
      utilisateur: user.value?.username || t("chat:page.account_menu.role_user"),
      assistant: settings.value.assistant_name || t("chat:list.assistant"),
    });
  }

  return {
    renderMarkdown,
    renderMarkdownHighlight: engine.renderMarkdownHighlight,
    renderStreamingActive: engine.renderStreamingActive,
    renderMarkdownLive: engine.renderMarkdownLive,
    handleMarkdownClick,
    clearMarkdownCache: engine.clearMarkdownCache,
    clearChartInstances: clearCharts,
    sweepOrphanCharts: sweepCharts,
    autoResize,
    showExportFormatMenu,
    exportChatAs,
  };
}
