// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/core/send.ts — sending a message (ported from `app-chat.js`): open "/" menu, sealed plan mode, attachments, request of a past image turn, pre-configured chats (skill, routine, skin and agent assistants, document), copying a reply. */
import { restaurerMarqueursTour } from "@elpis/common/marqueurs-tour";
import { recordedRun } from "@elpis/common/thread-runs";
import { t } from "../../../platform/i18n";
import type { TextKey } from "../../../platform/i18n";
import { safely, log } from "../../../platform/log";
import { copyText } from "../../../utils/dom";
import { nextTick } from "vue";

import { ASSISTANTS, framingLines, FEATURE_PREFIX, initialValues, SETTING_PREFIX } from "./assistants.ts";
import { fileBlock, placeOf } from "../composer/attached.ts";
import { isToStore } from "../composer/drop.ts";
import { openingChat } from "../history/opening.ts";
import { answerText } from "../interrupted.ts";
import type { ChatCore } from "./links.ts";
import { parseFileBlocks } from "./persistence.ts";
import { serverId } from "./state.ts";
import type { Draft, ReadRun } from "./state.ts";
import type { ChatMessageData, Dict } from "./types.ts";
import type { Skill } from "../composer/catalogue.ts";

/** What the send reads from the composer ("/" menu). */
interface SendDeps {
  closeMentionDropdown(): void;
  /** The open "/" menu takes the send: its active row runs. */
  slashEnter(): boolean;
  pinnedSkills: { value: Skill[] };
  ensureServerChat(source: string, run: Pick<ReadRun, "detached">): Promise<string | false>;
  startNewChat(): Promise<void>;
  /** Writes the files of the composer that the assistant opens in the sandbox; false when the message cannot leave. */
  storeFiles(chatId: string): Promise<boolean>;
  stopStoring(): void;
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
  /** Message sent that the composer still holds: its chat is being created, or its files written. */
  let onItsWay: Pick<ReadRun, "id" | "chatId" | "detached"> | null = null;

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

  /** The chat must exist before the turn when it is read-only, or when `file` and the others are written under its id; false: the message has not left. */
  async function prepareChat(file: string | undefined): Promise<boolean> {
    const way = { id: "", chatId: r.currentChatId.value, detached: false };
    onItsWay = way;
    try {
      way.chatId ??= (await dep.ensureServerChat(r.inputMessage.value.trim(), way)) || null;
      if (way.detached) return false;
      if (way.chatId) return !file || (await dep.storeFiles(way.chatId));
      const refusal = file
        ? t("chat:composer.drop.store_failed", { name: file })
        : e.planMode.value
          ? t("chat:core.send.plan_unsafe")
          : t("chat:approval.mode.not_created");
      ctx.showToast(refusal, "error", { duration: 10000 });
      return false;
    } finally {
      if (onItsWay === way) onItsWay = null;
    }
  }

  /** The chat is left: a message on its way stays in it, back in the composer when the chat is opened again. */
  function leaveComposer(): void {
    if (!onItsWay) return;
    onItsWay.detached = true;
    const text = r.inputMessage.value.trim();
    f.unsent.push({ text, files: e.attachedFiles.value, skills: dep.pinnedSkills.value, run: onItsWay });
    r.inputMessage.value = "";
    onItsWay = null;
    dep.stopStoring();
  }

  async function sendMessage(): Promise<void> {
    dep.closeMentionDropdown();
    // While another chat opens, the one on screen is not the one the message is for.
    if (dep.slashEnter() || r.isStreaming.value || onItsWay || openingChat.value !== null) return;
    const toStore = e.attachedFiles.value.find(isToStore);
    const armed = e.planMode.value || e.approvalMode.value !== null;
    const early = toStore || (armed && !r.currentChatId.value);
    if (early && !(await prepareChat(toStore?.name))) return;
    const text = r.inputMessage.value.trim();
    const draft: Draft = { text, files: e.attachedFiles.value, skills: [...dep.pinnedSkills.value] };
    if (!text && !draft.files.length) return;
    const images = draft.files
      .filter((x) => x.isImage)
      .map((x) => ({ name: x.name, dataUrl: x.content || "", mimeType: x.mimeType }));
    const blocks = draft.files
      .filter((x) => !x.isImage)
      .map((x) => fileBlock(x.name, x.content ?? placeOf(x.path ?? x.name, x.size ?? 0)));
    const content = [...blocks, text].filter(Boolean).join("\n\n");
    e.attachedFiles.value = [];
    stopDictation();
    r.messages.value.push({
      role: "user",
      content,
      ...parseFileBlocks(content),
      images: images.length ? images : undefined,
    });
    r.inputMessage.value = f.composeRestoreDraft !== null ? f.composeRestoreDraft : "";
    f.composeRestoreDraft = null;
    restoreFocus();
    await l.generateResponse(draft);
  }

  /** The messages sent to the chat on screen that its thread does not hold go back to the composer, ahead of what was typed since; one still on its way waits for its answer. */
  function giveBack(id: string): void {
    const mine = f.unsent.filter((d) => !d.run.sending && serverId(d.run.chatId) === id);
    const back = mine.filter((d) => !f.knownRuns.has(recordedRun(d.run.id)));
    f.unsent = f.unsent.filter((d) => !mine.includes(d));
    if (!back.length) return;
    for (const d of back) d.run.stopped = true;
    const files = back.flatMap((d) => d.files);
    // On a blank page, they are written again under the chat to come.
    if (!id) for (const x of files) if (x.file) delete x.path;
    r.inputMessage.value = [...back.map((d) => d.text), r.inputMessage.value].filter(Boolean).join("\n\n");
    e.attachedFiles.value = [...files, ...e.attachedFiles.value];
    l.letOpenAll(files);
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
      await copyText(content);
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
    safely("[chat] settings refresh unavailable", () => {
      void ctx.closeSettings?.(true);
      void ctx.loadSettingsData?.();
    });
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
    leaveComposer,
    giveBack,
    imagePromptFor,
    imageRequestFor,
    copyAssistantMessage,
    openAssistant,
    launchAssistantForm,
  };
}
