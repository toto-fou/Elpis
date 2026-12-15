// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/message/editing.ts — editing a sent message: history truncation, kept attachments, regeneration (ported from `chat/_message_edit.js`). */
import type * as Vue from "vue";
import type { Ref } from "vue";

import { revokeCaptures } from "./web-captures.ts";
import { t } from "../../../platform/i18n";
import { log } from "../../../platform/log";

type VueEdition = Pick<typeof Vue, "ref" | "nextTick">;

export interface EditableMessage {
  role?: string;
  content?: unknown;
  images?: unknown;
  files?: unknown;
  image_request?: unknown;
  [key: string]: unknown;
}

export interface EditingRefs {
  messages: Ref<EditableMessage[]>;
  isStreaming: Ref<boolean>;
  isUserScrolling: Ref<boolean>;
}

interface CtxEdition {
  scrollToBottom(force?: boolean): void;
  generateResponse(): Promise<void>;
  openConfirm?: (
    title: string,
    text: string,
    danger?: boolean,
    ok?: string,
    cancel?: string,
  ) => Promise<boolean>;
  resetDiffCardState?: () => void;
  sweepOrphanCharts?: () => void;
}

export function setupChatMessageEdit(vue: VueEdition, refs: EditingRefs, ctx: CtxEdition) {
  const { ref, nextTick } = vue;
  const { messages, isStreaming, isUserScrolling } = refs;
  const editingMessageIndex = ref<number | null>(null);
  const editMessageText = ref("");

  function startEditMessage(index: number): void {
    if (isStreaming.value) return;
    editingMessageIndex.value = index;
    const c = messages.value[index]?.content;
    editMessageText.value = typeof c === "string" ? c : "";
    void nextTick(() => {
      const el = document.querySelector<HTMLTextAreaElement>("[data-edit-message-input]");
      if (!el) return;
      el.focus();
      try {
        el.setSelectionRange(el.value.length, el.value.length);
      } catch (err) {
        log.debug("[chat] selection range unsupported", err);
      }
    });
  }

  function cancelEditMessage(): void {
    editingMessageIndex.value = null;
    editMessageText.value = "";
  }

  // The first message asks for confirmation: everything after it is regenerated.
  async function submitEditMessage(index: number): Promise<void> {
    if (isStreaming.value) return;
    const text = editMessageText.value.trim();
    if (!text) {
      cancelEditMessage();
      return;
    }
    const lost = messages.value.length - index - 1;
    if (index === 0 && lost > 0 && typeof ctx.openConfirm === "function") {
      const ok = await ctx.openConfirm(
        t("chat:message.edit.confirm_title"),
        t("chat:message.edit.confirm_body", { count: lost }),
        false,
        t("chat:message.edit.confirm_ok"),
        t("common:actions.cancel"),
      );
      if (!ok) return;
    }
    const orig = messages.value[index] || {};
    const images = Array.isArray(orig.images) ? (orig.images as unknown[]).slice() : null;
    const files = Array.isArray(orig.files) ? (orig.files as unknown[]).slice() : null;
    revokeCaptures(messages.value.slice(index));
    messages.value.splice(index);
    ctx.resetDiffCardState?.();
    if (typeof ctx.sweepOrphanCharts === "function") {
      const sweep = ctx.sweepOrphanCharts;
      void nextTick(() => sweep());
    }
    const edited: EditableMessage = { role: "user", content: text };
    if (images && images.length) edited.images = images;
    if (files && files.length) edited.files = files;
    if (orig.image_request && typeof orig.image_request === "object")
      edited.image_request = { ...(orig.image_request as Record<string, unknown>) };
    messages.value.push(edited);
    cancelEditMessage();
    isUserScrolling.value = false;
    void nextTick(() => ctx.scrollToBottom(true));
    await ctx.generateResponse();
  }

  return {
    editingMessageIndex,
    editMessageText,
    startEditMessage,
    cancelEditMessage,
    submitEditMessage,
  };
}
