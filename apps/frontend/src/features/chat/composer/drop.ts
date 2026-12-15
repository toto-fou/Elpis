// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/composer/drop.ts — chat attachments: system file drag-and-drop (lock shared with the editor tree), file picker, text or image reading, caps. */
import type * as Vue from "vue";
import type { Ref } from "vue";

import { wasDropHandled } from "../../../utils/drop.ts";
import type { Attachment } from "./composer";
import { t } from "../../../platform/i18n";
import { log } from "../../../platform/log";

interface DropRefs {
  attachedFiles: Ref<Attachment[]>;
}

interface DropCtx {
  showToast(message: string, type?: string): void;
  readonly fileInput?: Ref<HTMLInputElement | null> | null;
}

interface ChatDrop {
  chatDragOver: Ref<boolean>;
  handleChatDragEnter(e: DragEvent): void;
  handleChatDragOver(e: DragEvent): void;
  handleChatDragLeave(e: DragEvent): void;
  handleChatDrop(e: DragEvent): void;
  triggerFileUpload(): void;
  handleFileUpload(e: { target: { files?: ArrayLike<File> | null } }): void;
  removeAttachedFile(index: number): void;
}

export const MAX_FILES = 10;
const MAX_TEXT = 5 * 1024 * 1024;
const MAX_IMAGE = 15 * 1024 * 1024;
const CAPTURES = [".pcap", ".pcapng", ".cap"];

function isCapture(name: string): boolean {
  const dot = name.lastIndexOf(".");
  return dot >= 0 && CAPTURES.includes(name.substring(dot).toLowerCase());
}

function hasFiles(e: DragEvent): boolean {
  try {
    const types = e.dataTransfer?.types;
    return !!types && Array.from(types).includes("Files");
  } catch (err) {
    log.debug("[chat] drag types unreadable", err);
    return false;
  }
}

/** Files of a paste (screenshot, copied image); none when it carries text (spreadsheet cells, web page), which pastes as is. */
export function pastedFiles(data: DataTransfer | null): File[] {
  if (!data?.files.length || data.types.includes("text/plain")) return [];
  return Array.from(data.files);
}

// A text drop on an editable area keeps the native behavior.
function isEditableTarget(e: Event): boolean {
  const target = e.target as HTMLElement | null;
  if (!target || !target.tagName) return false;
  return target.tagName === "TEXTAREA" || target.tagName === "INPUT" || target.isContentEditable === true;
}

/** Same contract as the former `setupChatDnd(vue, refs, ctx)` in chat/_dnd.js. */
export function createChatDrop(vue: Pick<typeof Vue, "ref">, refs: DropRefs, ctx: DropCtx): ChatDrop {
  const { ref } = vue;
  const { attachedFiles } = refs;
  const { showToast } = ctx;
  const chatDragOver = ref(false);
  let dragDepth = 0;
  let sequence = 0;

  function clearPicker(): void {
    if (ctx.fileInput?.value) ctx.fileInput.value.value = "";
  }

  function handleChatDragEnter(e: DragEvent): void {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth++;
    chatDragOver.value = true;
  }

  function handleChatDragOver(e: DragEvent): void {
    const dragging = hasFiles(e);
    if (dragging || !isEditableTarget(e)) e.preventDefault();
    if (!dragging) return;
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    chatDragOver.value = true;
  }

  function handleChatDragLeave(e: DragEvent): void {
    if (!hasFiles(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) chatDragOver.value = false;
  }

  function handleChatDrop(e: DragEvent): void {
    const files = e.dataTransfer?.files;
    const withFiles = !!(files && files.length);
    if (withFiles || !isEditableTarget(e)) e.preventDefault();
    dragDepth = 0;
    chatDragOver.value = false;
    // Drop already handled by the editor tree within 200 ms: no double send.
    if (wasDropHandled(200)) return;
    if (!withFiles || !files) return;
    handleFileUpload({ target: { files } });
  }

  function triggerFileUpload(): void {
    ctx.fileInput?.value?.click();
  }

  function rejectSize(f: File, limit: number): void {
    const mb = Math.round((f.size || 0) / (1024 * 1024));
    showToast(
      t("chat:composer.drop.too_large", {
        name: f.name,
        size: mb,
        limit: Math.round(limit / (1024 * 1024)),
      }),
      "warning",
    );
  }

  // A read finished after a chat change (list replaced) adds nothing.
  function addItem(owner: Attachment[], item: Attachment & Record<string, unknown>): void {
    if (attachedFiles.value !== owner) return;
    if (owner.length >= MAX_FILES) {
      showToast(t("chat:composer.drop.max_reached", { max: MAX_FILES }), "warning");
      return;
    }
    item._uid = ++sequence;
    owner.push(item);
  }

  function handleFileUpload(e: { target: { files?: ArrayLike<File> | null } }): void {
    const files = Array.from(e.target.files || []).filter((f) => {
      if (!isCapture(f.name)) return true;
      showToast(t("chat:composer.drop.capture_unsupported", { name: f.name }), "warning");
      return false;
    });
    if (!files.length) {
      clearPicker();
      return;
    }
    const remaining = MAX_FILES - attachedFiles.value.length;
    if (remaining <= 0) {
      showToast(t("chat:composer.drop.max_reached", { max: MAX_FILES }), "warning");
      clearPicker();
      return;
    }
    if (files.length > remaining)
      showToast(
        t("chat:composer.drop.ignored", { count: files.length - remaining, max: MAX_FILES }),
        "warning",
      );
    const owner = attachedFiles.value;
    for (const f of files.slice(0, remaining)) {
      const image = f.type.startsWith("image/");
      if (f.size > (image ? MAX_IMAGE : MAX_TEXT)) {
        rejectSize(f, image ? MAX_IMAGE : MAX_TEXT);
        continue;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const content = reader.result as string;
        addItem(
          owner,
          image ? { name: f.name, content, isImage: true, mimeType: f.type } : { name: f.name, content },
        );
      };
      if (image) reader.readAsDataURL(f);
      else reader.readAsText(f);
    }
    clearPicker();
  }

  function removeAttachedFile(index: number): void {
    attachedFiles.value.splice(index, 1);
  }

  return {
    chatDragOver,
    handleChatDragEnter,
    handleChatDragOver,
    handleChatDragLeave,
    handleChatDrop,
    triggerFileUpload,
    handleFileUpload,
    removeAttachedFile,
  };
}
