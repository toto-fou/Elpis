// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/core/send.ts — sending a message (ported from `app-chat.js`): open "/" menu, sealed plan mode, attachments, request of a past image turn, pre-configured chats (skill, routine, skin and agent assistants, document), copying a reply. */
import { restaurerMarqueursTour } from "@elpis/common/marqueurs-tour";
import { recordedRun } from "@elpis/common/thread-runs";
import { t } from "../../../platform/i18n";
import type { TextKey } from "../../../platform/i18n";
import { log } from "../../../platform/log";
import { nextTick } from "vue";

import { ASSISTANTS, framingLines, FEATURE_PREFIX, initialValues, SETTING_PREFIX } from "./assistants.ts";
import { answerText } from "../interrupted.ts";
import type { ChatCore } from "./links.ts";
import type { Draft } from "./state.ts";
import type { ChatMessageData, Dict } from "./types.ts";
import type { Skill } from "../composer/catalogue.ts";

/** What the send reads from the composer ("/" menu). */
interface SendDeps {
  closeMentionDropdown(): void;
  /** The open "/" menu takes the send: its active row runs. */
  slashEnter(): boolean;
  pinnedSkills: { value: Skill[] };
  ensureServerChat(source: string): Promise<string | false>;
  startNewChat(): Promise<void>;
}

/** Gives focus back to the input; `onlyIfFree` leaves it where it is if it is elsewhere than in the composer column. */
export function focusInput(c: ChatCore, onlyIfFree = false): void {
  void nextTick(() => {
    c.l.autoResize();
    const active = document.activeElement;
    if (onlyIfFree && active && active !== document.body && !active.closest(".elpis-compose-col")) return;
    c.r.inputRef.value?.focus();
  });
}

export function createSend(c: ChatCore, dep: SendDeps) {
  const { r, ctx, e, f, l } = c;

  function restoreFocus(): void {
    focusInput(c);
  }

  function stopDictation(): void {
    try {
      l.voice().stopDictation();
    } catch (err) {
      log.error("[voix]", err);
    }
  }

  async function sendMessage(): Promise<void> {
    dep.closeMentionDropdown();
    if (dep.slashEnter() || r.isStreaming.value) return;
    // Read-only armed on a blank chat: the chat must exist before the stream (refusal without consuming anything).
    if (e.planMode.value && !r.currentChatId.value) {
      const ok = await dep.ensureServerChat(r.inputMessage.value.trim());
      if (!ok) {
        ctx.showToast(t("chat:core.send.plan_unsafe"), "error", { duration: 10000 });
        return;
      }
    }
    let text = r.inputMessage.value.trim();
    const draft: Draft = { text, files: [...e.attachedFiles.value], skills: [...dep.pinnedSkills.value] };
    let files: { name: string; lines: number }[] = [];
    let images: { name: string; dataUrl: string; mimeType?: string }[] = [];
    if (e.attachedFiles.value.length > 0) {
      const texts = e.attachedFiles.value.filter((x) => !x.isImage);
      const imgs = e.attachedFiles.value.filter((x) => x.isImage);
      if (texts.length > 0) {
        files = texts.map((x) => ({ name: x.name, lines: (x.content || "").split("\n").length }));
        const blocks = texts
          .map((x) => "--- FILE: " + x.name + " ---\n" + x.content + "\n--- END FILE ---")
          .join("\n\n");
        text = blocks + (text ? "\n\n" + text : "");
      }
      images = imgs.map((x) => ({ name: x.name, dataUrl: x.content || "", mimeType: x.mimeType }));
      e.attachedFiles.value = [];
    }
    if (!text && images.length === 0) return;
    stopDictation();
    r.messages.value.push({
      role: "user",
      content: text || "",
      files: files.length > 0 ? files : undefined,
      images: images.length > 0 ? images : undefined,
      displayContent: files.length > 0 || images.length > 0 ? r.inputMessage.value.trim() : undefined,
    });
    r.inputMessage.value = f.composeRestoreDraft !== null ? f.composeRestoreDraft : "";
    f.composeRestoreDraft = null;
    restoreFocus();
    await l.generateResponse(draft);
  }

  /** The messages sent to the chat on screen that its thread does not hold go back to the composer, ahead of what was typed since. */
  function giveBack(id: string): void {
    const back = f.unsent.filter((d) => d.run.chatId === id && !f.knownRuns.has(recordedRun(d.run.id)));
    f.unsent = f.unsent.filter((d) => d.run.chatId !== id);
    if (!back.length) return;
    for (const d of back) d.run.stopped = true;
    r.inputMessage.value = [...back.map((d) => d.text), r.inputMessage.value].filter(Boolean).join("\n\n");
    e.attachedFiles.value = [...back.flatMap((d) => d.files), ...e.attachedFiles.value];
    const skills = [...back.flatMap((d) => d.skills), ...dep.pinnedSkills.value];
    dep.pinnedSkills.value = [...new Map(skills.map((s) => [s.name, s])).values()];
    focusInput(c, true);
    ctx.showToast(t("chat:core.generation.message_back"), "info", { duration: 8000 });
  }

  /** User message preceding `index` (the request of a past image result). */
  function userBefore(index: number): ChatMessageData | null {
    const msgs = r.messages.value;
    for (let i = Math.min(index, msgs.length) - 1; i >= 0; i--) {
      const m = msgs[i];
      if (m && m.role === "user") return m;
    }
    return null;
  }

  function imagePromptFor(index: number): string {
    return userBefore(index)?.content || "";
  }

  function imageRequestFor(index: number): Dict | null {
    return userBefore(index)?.image_request || null;
  }

  // True if the copy succeeded: the button confirms it in place; a failure stays a toast.
  async function copyAssistantMessage(rawContent: string | null | undefined): Promise<boolean> {
    if (!rawContent) return false;
    const content = restaurerMarqueursTour(answerText(rawContent));
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(content);
      else {
        const ta = document.createElement("textarea");
        ta.value = content;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      return true;
    } catch (err) {
      ctx.showToast(
        t("chat:core.send.copy_failed", { message: (err instanceof Error && err.message) || "" }),
        "error",
      );
      return false;
    }
  }

  function openAssistant(id: string, pre: Record<string, string> = {}): void {
    const d = ASSISTANTS[id];
    if (d) e.assistantForm.value = { open: true, id, values: initialValues(d, pre) };
  }

  // Framed new chat: Settings closed, categories checked, procedure skill pinned, framing sent with the first message.
  async function launchAssistant(o: {
    categories?: string[];
    skill: { name: string; description: TextKey };
    lines: string[];
    missing?: Record<string, TextKey>;
  }): Promise<void> {
    try {
      void ctx.closeSettings?.(true);
      void ctx.loadSettingsData?.();
    } catch (err) {
      log.debug("[chat] settings refresh unavailable", err);
    }
    r.currentView.value = "chat";
    await dep.startNewChat();
    const lt = { ...e.localTools.value };
    for (const cat of o.categories ?? []) if (cat in lt) lt[cat] = true;
    for (const [key, message] of Object.entries(o.missing ?? {})) {
      const setting = key.startsWith(SETTING_PREFIX) ? key.slice(SETTING_PREFIX.length) : null;
      const feature = key.startsWith(FEATURE_PREFIX) ? key.slice(FEATURE_PREFIX.length) : null;
      const absent = setting
        ? r.settings.value[setting] === false
        : feature
          ? r.features?.value?.[feature] === false
          : !(key in lt);
      if (absent) ctx.showToast(t(message), "info");
    }
    e.localTools.value = lt;
    if (!dep.pinnedSkills.value.some((s) => s.name === o.skill.name))
      dep.pinnedSkills.value.push({ name: o.skill.name, description: t(o.skill.description), domain: "" });
    r.inputMessage.value = o.lines.join("  \n");
    await sendMessage();
  }

  /** Starts the assistant of the open form; a second call (double click on the fading window) restarts nothing. */
  async function launchAssistantForm(): Promise<void> {
    const form = e.assistantForm.value;
    const d = ASSISTANTS[form.id];
    if (!d || !form.open) return;
    const missing = d.fields.find((f) => f.required && !(form.values[f.key] || "").trim());
    if (missing) {
      ctx.showToast(t("chat:core.send.field_required", { field: t(missing.label) }), "error");
      return;
    }
    e.assistantForm.value = { ...form, open: false };
    await launchAssistant({
      categories: d.categories,
      skill: d.skill,
      lines: framingLines(d, form.values),
      missing: d.missing,
    });
  }

  return {
    sendMessage,
    giveBack,
    imagePromptFor,
    imageRequestFor,
    copyAssistantMessage,
    openAssistant,
    launchAssistant,
    launchAssistantForm,
  };
}
