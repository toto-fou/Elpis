// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/composer/composer.ts — chat composer: sandbox file @mention (cache, recents, pages), keyboard cascade, "/" and template menus (slash.ts, templates.ts). */
import type * as Vue from "vue";
import type { Ref } from "vue";
import { z } from "zod";

import { createCatalogue } from "./catalogue.ts";
import { createSlashMenu } from "./slash.ts";
import type { SlashDeps } from "./slash.ts";
import { createTemplates } from "./templates.ts";
import type { CtxTemplates, TemplatesVueApi } from "./templates.ts";
import { compareText } from "../../../platform/format";
import { t } from "../../../platform/i18n";
import { log } from "../../../platform/log";
import { captureSession, onGenerationChange } from "../../auth/session-guard";
import { failureMessage } from "../../../platform/http/result";
import type { ApiResult } from "../../../platform/http/result";

export interface Attachment {
  name: string;
  content?: string;
  isMention?: boolean;
  isImage?: boolean;
  _uid?: string | number;
}

export interface MentionFile {
  path: string;
  name: string;
}

interface TreeNode {
  type?: string;
  path?: string;
  name?: string;
  children?: readonly TreeNode[];
  items?: readonly TreeNode[];
  files?: readonly TreeNode[];
}

interface ComposerRefs {
  inputRef: Ref<HTMLTextAreaElement | null>;
  inputMessage: Ref<string>;
  attachedFiles: Ref<Attachment[]>;
  isStreaming?: Ref<boolean>;
}

interface ComposerCtx extends SlashDeps, CtxTemplates {
  sendMessage(): unknown;
}

// Local storage key of the recent mentions (value kept as is).
const KEY_RECENTS = "elpis.mention.recents.v1";
const RECENTS_MAX = 5;
const PAGE_SIZE = 50;
const MAX_FILES = 10;

function flatten(items: readonly TreeNode[] | undefined, acc: MentionFile[] = []): MentionFile[] {
  for (const item of items || []) {
    if (!item) continue;
    if (item.type === "file")
      acc.push({ path: item.path ?? "", name: item.name || (item.path || "").split("/").pop() || "" });
    const children = item.children || item.items || item.files;
    if (Array.isArray(children) && children.length) flatten(children, acc);
  }
  return acc;
}

function readRecents(): string[] {
  try {
    const raw = localStorage.getItem(KEY_RECENTS);
    if (!raw) return [];
    const arr: unknown = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((p): p is string => typeof p === "string") : [];
  } catch (err) {
    log.debug("[chat] recent mentions unreadable", err);
    return [];
  }
}

function addRecent(path: string): void {
  try {
    const list = readRecents().filter((p) => p !== path);
    list.unshift(path);
    localStorage.setItem(KEY_RECENTS, JSON.stringify(list.slice(0, RECENTS_MAX)));
  } catch (err) {
    log.debug("[chat] recent mentions not stored", err);
  }
}

/** Phosphor icon and tint by extension (same classes as the attached chips). */
export function mentionIconClass(path: string | null | undefined): { icon: string; color: string } {
  const n = (path || "").toLowerCase();
  if (n.endsWith(".js") || n.endsWith(".mjs")) return { icon: "ph-file-js", color: "text-yellow-400" };
  if (n.endsWith(".ts") || n.endsWith(".tsx")) return { icon: "ph-file-ts", color: "text-blue-400" };
  if (n.endsWith(".html")) return { icon: "ph-browsers", color: "text-orange-500" };
  if (n.endsWith(".css")) return { icon: "ph-paint-brush", color: "text-sky-400" };
  if (n.endsWith(".json")) return { icon: "ph-brackets-curly", color: "text-lime-500" };
  if (n.endsWith(".py")) return { icon: "ph-file-py", color: "text-blue-500" };
  if (n.endsWith(".sh")) return { icon: "ph-terminal-window", color: "text-green-500" };
  if (n.endsWith(".md")) return { icon: "ph-info", color: "text-slate-400" };
  if (n.endsWith(".txt")) return { icon: "ph-file-text", color: "text-gray-500" };
  return { icon: "ph-file", color: "text-blue-400" };
}

export function mentionFilenameOf(path: string | null | undefined): string {
  if (!path) return "";
  const i = path.lastIndexOf("/");
  return i >= 0 ? path.substring(i + 1) : path;
}

export function mentionDirOf(path: string | null | undefined): string {
  if (!path) return "";
  const i = path.lastIndexOf("/");
  return i >= 0 ? path.substring(0, i + 1) : "/";
}

/** Same contract as the former `setupChatCompose`: refs and actions read by the chat core and the composer components. */
type ComposerVue = Pick<typeof Vue, "ref"> & TemplatesVueApi;

export function createComposer(vue: ComposerVue, refs: ComposerRefs, ctx: ComposerCtx) {
  const { inputRef, inputMessage, attachedFiles, isStreaming } = refs;
  const { http, showToast, sendMessage } = ctx;
  const { ref, nextTick } = vue;

  const showMentionDropdown = ref(false);
  const mentionQuery = ref("");
  const mentionFiles = ref<MentionFile[]>([]);
  const mentionIndex = ref(0);
  const isMentionLoading = ref(false);
  const mentionHasMore = ref(false);
  const mentionRecentCount = ref(0);
  let allFiles: MentionFile[] = [];
  let cachedAt = 0;
  let sortedFiles: MentionFile[] | null = null;
  let inFlight: Promise<void> | null = null;

  function resize(): void {
    if (ctx.autoResize) ctx.autoResize();
  }

  // One notice while the tree could not be read.
  let treeReported = false;
  function reportTree(res: ApiResult<unknown>): void {
    const message = failureMessage(res, t("chat:composer.files.tree_load_failed"));
    if (message === null || treeReported) return;
    treeReported = true;
    showToast(message, "error");
  }

  // The file tree and the open list of a former session are neither shown nor reused.
  onGenerationChange(http.session, () => {
    allFiles = [];
    sortedFiles = null;
    cachedAt = 0;
    inFlight = null;
    treeReported = false;
    isMentionLoading.value = false;
    closeMentionDropdown();
  });

  // Rereads the tree after 30 s; while reading, the list shown stays the one in memory.
  function loadFiles(): Promise<void> {
    if (allFiles.length > 0 && Date.now() - cachedAt < 30000) return Promise.resolve();
    if (inFlight) return inFlight;
    isMentionLoading.value = allFiles.length === 0;
    const sessionActive = captureSession(http.session);
    const pending = (async (): Promise<void> => {
      const res = await http.request("/api/sandbox/tree", {}, { schema: z.unknown() });
      if (!sessionActive()) return;
      if (res.type === "ok") {
        const data = res.value as { items?: TreeNode[] } | null;
        allFiles = flatten((data && data.items) || []);
        sortedFiles = null;
        cachedAt = Date.now();
        treeReported = false;
      } else reportTree(res);
    })().finally(() => {
      if (inFlight !== pending) return;
      isMentionLoading.value = false;
      inFlight = null;
    });
    inFlight = pending;
    return pending;
  }

  function sortedAll(): MentionFile[] {
    sortedFiles ??= allFiles.slice().sort((a, b) => {
      const da = (a.path.match(/\//g) || []).length;
      const db = (b.path.match(/\//g) || []).length;
      return da !== db ? da - db : compareText(a.path, b.path);
    });
    return sortedFiles;
  }

  function filterFiles(query: string): MentionFile[] {
    const q = (query || "").toLowerCase();
    let filtered: MentionFile[];
    if (!q) {
      const all = sortedAll();
      mentionHasMore.value = all.length > PAGE_SIZE;
      filtered = all.slice(0, PAGE_SIZE);
    } else {
      filtered = allFiles
        .filter((f) => f.path.toLowerCase().includes(q) || f.name.toLowerCase().includes(q))
        .slice(0, 200);
      mentionHasMore.value = false;
    }
    const byPath = new Map(filtered.map((f) => [f.path, f]));
    const recents: MentionFile[] = [];
    const seen = new Set<string>();
    for (const p of readRecents()) {
      const f = byPath.get(p);
      if (f) {
        recents.push(f);
        seen.add(p);
      }
    }
    mentionRecentCount.value = recents.length;
    return [...recents, ...filtered.filter((f) => !seen.has(f.path))];
  }

  function loadMoreMentionFiles(): void {
    if (!mentionHasMore.value || mentionQuery.value) return;
    const all = sortedAll();
    const n = mentionFiles.value.length;
    const next = Math.min(n + PAGE_SIZE, all.length);
    if (next <= n) {
      mentionHasMore.value = false;
      return;
    }
    const recents = mentionFiles.value.slice(0, mentionRecentCount.value);
    const seen = new Set(recents.map((f) => f.path));
    const rest = all.filter((f) => !seen.has(f.path));
    mentionFiles.value = [...recents, ...rest].slice(0, next);
    mentionHasMore.value = next < recents.length + rest.length;
  }

  function onMentionScroll(event: Event): void {
    const el = event.target as HTMLElement | null;
    if (el && el.scrollTop + el.clientHeight >= el.scrollHeight - 80) loadMoreMentionFiles();
  }

  function mentionContext(): { query: string; start: number } | null {
    const el = inputRef.value;
    if (!el) return null;
    const cursor = el.selectionStart;
    const before = (inputMessage.value || "").substring(0, cursor);
    const m = before.match(/@([\w.\-/]*)$/);
    return m ? { query: m[1] ?? "", start: cursor - m[0].length } : null;
  }

  function openMentions(query: string): void {
    mentionQuery.value = query;
    mentionFiles.value = filterFiles(query);
    mentionIndex.value = 0;
    showMentionDropdown.value = true;
  }

  // List reread while the menu is open: the row chosen by keyboard stays chosen.
  function refilter(): void {
    if (!showMentionDropdown.value) return;
    const chosen = mentionFiles.value[mentionIndex.value]?.path;
    mentionFiles.value = filterFiles(mentionQuery.value);
    const i = mentionFiles.value.findIndex((f) => f.path === chosen);
    mentionIndex.value =
      i >= 0 ? i : Math.min(mentionIndex.value, Math.max(0, mentionFiles.value.length - 1));
  }

  function closeMentionDropdown(): void {
    showMentionDropdown.value = false;
    mentionFiles.value = [];
    mentionQuery.value = "";
    mentionIndex.value = 0;
    mentionRecentCount.value = 0;
  }

  async function selectMention(file: MentionFile): Promise<void> {
    if (file && file.path) addRecent(file.path);
    const c = mentionContext();
    const request = mentionQuery.value;
    closeMentionDropdown();
    if (c !== null) {
      const text = inputMessage.value || "";
      inputMessage.value = text.substring(0, c.start) + text.substring(c.start + 1 + request.length);
      void nextTick(() => {
        if (inputRef.value) {
          inputRef.value.setSelectionRange(c.start, c.start);
          inputRef.value.focus();
        }
        resize();
        // A command around the mention gets its menu back.
        onInput();
      });
    }
    if (attachedFiles.value.some((f) => f.name === file.path)) return;
    if (attachedFiles.value.length >= MAX_FILES) {
      showToast(t("chat:composer.files.attached_max", { max: MAX_FILES }), "error");
      return;
    }
    const owner = attachedFiles.value;
    const res = await http.text("/api/sandbox/download?path=" + encodeURIComponent(file.path));
    if (attachedFiles.value !== owner) return;
    if (res.type === "ok") {
      const content = res.value;
      if (attachedFiles.value.some((f) => f.name === file.path)) return;
      if (attachedFiles.value.length >= MAX_FILES) {
        showToast(t("chat:composer.files.attached_max", { max: MAX_FILES }), "error");
        return;
      }
      attachedFiles.value.push({ name: file.path, content, isMention: true });
    } else {
      const message = failureMessage(res, t("chat:composer.files.read_failed", { name: file.name }));
      if (message !== null) showToast(message, "error");
    }
  }

  const templates = createTemplates(vue, { inputRef, inputMessage }, ctx);
  const catalogue = createCatalogue({ http, showToast, loadTemplates: templates.loadTemplates });
  const { onInput, slashKeydown, ...slash } = createSlashMenu(
    { inputRef, inputMessage, showMentionDropdown },
    ctx,
  );

  function handleInputKeydown(e: KeyboardEvent): void {
    // The key belongs to the input method (229: Safari, on the Enter that validates).
    if (e.isComposing || e.keyCode === 229) return;
    if (slashKeydown(e)) return;
    if (showMentionDropdown.value) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (mentionIndex.value >= mentionFiles.value.length - 1 && mentionHasMore.value)
          loadMoreMentionFiles();
        mentionIndex.value = Math.min(mentionIndex.value + 1, mentionFiles.value.length - 1);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        mentionIndex.value = Math.max(mentionIndex.value - 1, 0);
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        const chosen = mentionFiles.value[mentionIndex.value];
        if (chosen) void selectMention(chosen);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        closeMentionDropdown();
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
      if (isStreaming?.value) {
        if (!e.repeat && slash.slashEnter()) e.preventDefault();
        return;
      }
      e.preventDefault();
      // The Enter that chose a row, still held, does not send what it inserted.
      if (!e.repeat) void sendMessage();
    }
  }

  async function handleInputInput(): Promise<void> {
    resize();
    const c = mentionContext();
    if (!c && showMentionDropdown.value) closeMentionDropdown();
    onInput();
    if (!c) return;
    openMentions(c.query);
    const before = cachedAt;
    await loadFiles();
    if (cachedAt !== before) refilter();
  }

  return {
    showMentionDropdown,
    mentionQuery,
    mentionFiles,
    mentionIndex,
    mentionRecentCount,
    isMentionLoading,
    mentionHasMore,
    loadMoreMentionFiles,
    onMentionScroll,
    closeMentionDropdown,
    selectMention,
    handleInputKeydown,
    handleInputInput,
    mentionIconClass,
    mentionFilenameOf,
    mentionDirOf,
    ...slash,
    ...catalogue,
    ...templates,
  };
}
