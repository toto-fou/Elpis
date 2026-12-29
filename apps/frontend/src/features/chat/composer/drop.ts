// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/composer/drop.ts — chat attachments: system file drag-and-drop (lock shared with the editor tree), file picker, caps; a text or an image goes in the message, any other file in the sandbox when the message leaves. */
import type * as Vue from "vue";
import type { Ref } from "vue";

import { attachmentsFolder } from "@elpis/contracts";

import type { HttpClient } from "../../../platform/http/client";
import type { XhrControl } from "../../../platform/http/xhr";
import { wasDropHandled } from "../../../utils/drop.ts";
import { sendFile } from "../../editor/send-file.ts";
import { readAttached } from "./attached.ts";
import type { Attachment } from "./composer";
import { t } from "../../../platform/i18n";
import { log } from "../../../platform/log";

interface DropRefs {
  attachedFiles: Ref<Attachment[]>;
}

interface DropCtx {
  readonly http: HttpClient;
  showToast(message: string, type?: string): void;
  /** Turns on the tools that open a file, in this chat only; false when the account has none. */
  letOpen(name: string): boolean;
  /** Why no tool opens this file. */
  openRefusal(name: string): string;
  openInEditor(path: string): unknown;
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
  openAttachedFile(index: number): void;
  /** Files of the message being written to the sandbox: it leaves right after. */
  isStoring: Ref<boolean>;
  storeFiles(chatId: string): Promise<boolean>;
  /** The chat is left: the file being written is given up. */
  stopStoring(): void;
}

export const MAX_FILES = 10;
const MAX_IMAGE_MB = 15;
/** Pictures a model can be shown as they are. */
const IMAGE = /^image\/(?:png|jpe?g|gif|webp|bmp|avif)$/;
/** Word, Excel and PowerPoint before 2007: no tool reads them. */
const OLD_OFFICE = /\.(?:do[ct]|xl[st]|p[op]t|pps)$/i;

type ToStore = Attachment & { file: File };
/** A file of the computer that is not in the sandbox yet. */
export const isToStore = (x: Attachment): x is ToStore => !!x.file && !x.path;

/** Local date and time, as a folder name: one per message, so that two files of the same name both stay. */
function stamp(now = new Date()): string {
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString();
  return local.slice(0, 19).replace("T", "_").replaceAll(":", "-");
}

/** `name`, or `name (2)` when the message already has it. */
function freeName(name: string, taken: Set<string>): string {
  let free = name;
  for (let n = 2; taken.has(free.toLowerCase()); n++) free = name.replace(/(\.[^.]*)?$/, ` (${n})$1`);
  taken.add(free.toLowerCase());
  return free;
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
  const isStoring = ref(false);
  let dragDepth = 0;
  let sequence = 0;
  let stopSending = (): void => undefined;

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

  // A read finished after a chat change (list replaced) adds nothing.
  function addItem(owner: Attachment[], item: Attachment): void {
    if (attachedFiles.value !== owner) return;
    if (owner.length >= MAX_FILES) {
      showToast(t("chat:composer.drop.max_reached", { max: MAX_FILES }), "warning");
      return;
    }
    item._uid = ++sequence;
    owner.push(item);
  }

  async function attach(f: File, owner: Attachment[]): Promise<void> {
    const { name, size } = f;
    if (OLD_OFFICE.test(name)) {
      showToast(t("chat:composer.drop.old_format", { name }), "warning");
      return;
    }
    try {
      const read = await readAttached(name, f, ctx.letOpen);
      if (read) addItem(owner, { name, size, ...(read.content === undefined ? { file: f } : read) });
      else showToast(ctx.openRefusal(name), "warning");
    } catch (err) {
      log.warn("[chat] attached file unreadable", err);
      showToast(t("chat:composer.files.read_failed", { name }), "error");
    }
  }

  function handleFileUpload(e: { target: { files?: ArrayLike<File> | null } }): void {
    const files = Array.from(e.target.files || []);
    if (ctx.fileInput?.value) ctx.fileInput.value.value = "";
    if (!files.length) return;
    const remaining = MAX_FILES - attachedFiles.value.length;
    if (remaining <= 0) {
      showToast(t("chat:composer.drop.max_reached", { max: MAX_FILES }), "warning");
      return;
    }
    if (files.length > remaining)
      showToast(
        t("chat:composer.drop.ignored", { count: files.length - remaining, max: MAX_FILES }),
        "warning",
      );
    const owner = attachedFiles.value;
    for (const f of files.slice(0, remaining)) {
      if (!IMAGE.test(f.type)) {
        void attach(f, owner);
        continue;
      }
      if (f.size > MAX_IMAGE_MB * 1024 * 1024) {
        const size = Math.round(f.size / (1024 * 1024));
        showToast(t("chat:composer.drop.too_large", { name: f.name, size, limit: MAX_IMAGE_MB }), "warning");
        continue;
      }
      const reader = new FileReader();
      reader.onload = () =>
        addItem(owner, { name: f.name, content: reader.result as string, isImage: true, mimeType: f.type });
      reader.readAsDataURL(f);
    }
  }

  /** Writes a file in the sandbox; false when it is refused or taken off, or the chat was left. */
  async function storeFile(item: ToStore, path: string, owner: Attachment[]): Promise<boolean> {
    const { file } = item;
    const { http } = ctx;
    const control: XhrControl = {};
    stopSending = () => control.xhr?.abort();
    const kept = (): boolean => attachedFiles.value === owner && owner.includes(item);
    const progress = (done: number): void => {
      item.progress = Math.round((100 * done) / Math.max(1, file.size));
      if (!kept()) stopSending();
    };
    progress(0);
    const r = await sendFile(http, file, path, progress, control);
    delete item.progress;
    if (!kept()) return false;
    if (r.ok) item.path = path;
    else if (r.status === 401) http.session.signalExpiry(http.session.generation);
    else {
      const reason = r.status === 413 ? "chat:composer.drop.no_room" : "chat:composer.drop.store_failed";
      showToast(t(reason, { name: file.name }), "error");
    }
    return r.ok;
  }

  /** Writes in the sandbox the files the assistant opens there, in a folder that goes with their chat; false: the message stays in the composer. */
  async function storeFiles(chatId: string): Promise<boolean> {
    const owner = attachedFiles.value;
    const folder = `${attachmentsFolder(chatId)}/${stamp()}`;
    const taken = new Set<string>();
    isStoring.value = true;
    try {
      for (let item = owner.find(isToStore); item; item = owner.find(isToStore))
        if (!(await storeFile(item, `${folder}/${freeName(item.file.name, taken)}`, owner))) return false;
      return true;
    } finally {
      isStoring.value = false;
    }
  }

  /** Opens in the editor an attached file of the sandbox. */
  function openAttachedFile(index: number): void {
    const item = attachedFiles.value[index];
    const path = item?.path ?? (item?.isMention ? item.name : "");
    if (path) ctx.openInEditor(path);
  }

  function removeAttachedFile(index: number): void {
    const [removed] = attachedFiles.value.splice(index, 1);
    if (removed?.progress !== undefined) stopSending();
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
    openAttachedFile,
    isStoring,
    storeFiles,
    stopStoring: () => stopSending(),
  };
}
