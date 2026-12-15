// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/core/send.ts — sending a message (ported from `app-chat.js`): typed "/" command, Images mode, sealed plan mode, attachments, /image command and variants, pre-configured chats (skill, routine, skin and agent assistants, document), copying a reply. */
import { restaurerMarqueursTour } from "@elpis/common/marqueurs-tour";
import { t } from "../../../platform/i18n";
import type { TextKey } from "../../../platform/i18n";
import { log } from "../../../platform/log";
import { imageVariantRequest, parseImageCommand } from "../../images/formats";
import type { SurfaceImages } from "../../images/images";
import { nextTick } from "vue";

import { ASSISTANTS, framingLines, FEATURE_PREFIX, initialValues, SETTING_PREFIX } from "./assistants.ts";
import type { ChatCore } from "./links.ts";
import type { ChatMessageData, Dict } from "./types.ts";

/** What the send reads from the composer ("/" menu) and from the images module (FUNCTIONS session). */
interface SendDeps {
  closeMentionDropdown(): void;
  slashResolve?: (text: string) => unknown;
  slashRun?: (entry: unknown) => Promise<unknown> | unknown;
  slashDismiss?: () => void;
  pinnedSkills: { value: { name: string; description?: string; domain?: string }[] };
  images: ModuleImages;
  ensureServerChat(source: string): Promise<string | false>;
  startNewChat(): Promise<void>;
}

/** Part of the images module read by the send. */
type ModuleImages = Pick<
  SurfaceImages,
  | "imageMode"
  | "imageAvailable"
  | "buildImageRequest"
  | "clearImageEditRef"
  | "loadImageStatus"
  | "toggleImageMode"
  | "setImageRatio"
  | "setImageN"
>;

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

  // "Images" mode: the description goes to the image engine, one attachment only (the image to edit).
  async function sendImage(): Promise<void> {
    const prompt = r.inputMessage.value.trim();
    if (!prompt) return;
    const attachments = e.attachedFiles.value;
    const first = attachments[0];
    if (attachments.length > 1 || (first && !first.isImage)) {
      ctx.showToast(t("chat:core.send.images_single"), "info");
      return;
    }
    if (first) dep.images.clearImageEditRef();
    const src = first
      ? [{ name: first.name, dataUrl: first.content || "", mimeType: first.mimeType }]
      : undefined;
    stopDictation();
    r.messages.value.push({
      role: "user",
      content: prompt,
      images: src,
      image_request: dep.images.buildImageRequest(!!src),
    });
    e.attachedFiles.value = [];
    dep.images.clearImageEditRef();
    r.inputMessage.value = "";
    restoreFocus();
    await l.generateResponse();
  }

  async function sendMessage(): Promise<void> {
    const byQuestionnaire = f.questionnaireSend;
    f.questionnaireSend = false;
    dep.closeMentionDropdown();
    // "/" command typed by hand: before the generation guard (a refusal is said), without touching the attachments.
    const hit = dep.slashResolve ? dep.slashResolve(r.inputMessage.value) : null;
    if (hit) {
      r.inputMessage.value = "";
      dep.slashDismiss?.();
      void nextTick(() => ctx.autoResize?.());
      await dep.slashRun?.(hit);
      return;
    }
    if (r.isStreaming.value) return;
    if (dep.images.imageMode.value && !byQuestionnaire) {
      await sendImage();
      return;
    }
    // Read-only armed on a blank chat: the chat must exist before the stream (refusal without consuming anything).
    if (e.planMode.value && !r.currentChatId.value) {
      const ok = await dep.ensureServerChat(r.inputMessage.value.trim());
      if (!ok) {
        ctx.showToast(t("chat:core.send.plan_unsafe"), "error", { duration: 10000 });
        return;
      }
    }
    let text = r.inputMessage.value.trim();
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
    await l.generateResponse();
  }

  /** User message preceding `index` (the request of an image result). */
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

  /** "Variants": a new turn with the same request and another seed. */
  async function imageVariants(index: number): Promise<void> {
    if (r.isStreaming.value) return;
    const u = userBefore(index);
    if (!u || !u.image_request) return;
    r.messages.value.push({
      role: "user",
      content: u.content || "",
      images: u.images && u.images.length ? u.images : undefined,
      image_request: imageVariantRequest(u.image_request),
    });
    await l.generateResponse();
  }

  /** "/image [ratio] [xN] description" command; without a description, it opens Images mode. */
  async function runImageSlash(raw: unknown): Promise<{ ok: boolean; msg?: string; silent?: boolean }> {
    const refusal = (msg: string): { ok: false; msg: string } => {
      const typed = String(raw || "").trim();
      if (typed && !String(r.inputMessage.value || "").trim()) {
        r.inputMessage.value = "/image " + typed;
        restoreFocus();
      }
      return { ok: false, msg };
    };
    const im = dep.images;
    if (!im.imageAvailable.value) return refusal(t("chat:core.send.image_unavailable"));
    const st = await im.loadImageStatus();
    const cmd = parseImageCommand(raw, st ? { ...st } : null);
    if (cmd.error) return refusal(cmd.error);
    if (!cmd.prompt) {
      if (!(await im.toggleImageMode(true))) return { ok: true, silent: true };
      if (cmd.ratio) im.setImageRatio(cmd.ratio);
      if (cmd.n) im.setImageN(cmd.n);
      return { ok: true, silent: true };
    }
    if (r.isStreaming.value) return refusal(t("chat:core.send.generation_running"));
    if (!st || !st.available) return refusal(t("chat:core.send.image_unavailable"));
    const attachments = e.attachedFiles.value;
    const first = attachments[0];
    if (attachments.length > 1 || (first && !first.isImage)) return refusal(t("chat:core.send.one_image"));
    const src = first
      ? [{ name: first.name, dataUrl: first.content || "", mimeType: first.mimeType }]
      : undefined;
    r.messages.value.push({
      role: "user",
      content: cmd.prompt,
      images: src,
      image_request: im.buildImageRequest(!!src, { ratio: cmd.ratio, n: cmd.n }),
    });
    e.attachedFiles.value = [];
    im.clearImageEditRef();
    restoreFocus();
    await l.generateResponse();
    return { ok: true, silent: true };
  }

  // True if the copy succeeded: the button confirms it in place; a failure stays a toast.
  async function copyAssistantMessage(rawContent: string | null | undefined): Promise<boolean> {
    if (!rawContent) return false;
    const content = restaurerMarqueursTour(rawContent);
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
    imagePromptFor,
    imageRequestFor,
    imageVariants,
    runImageSlash,
    copyAssistantMessage,
    openAssistant,
    launchAssistant,
    launchAssistantForm,
  };
}
