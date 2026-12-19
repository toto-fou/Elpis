// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/studio/studio.ts — Studio page: the creation bar, the account's originals by pages, the open image and its versions, the running creation followed in its place, deletion, imports, the editing space and the links to the chat. */
import { computed, markRaw, reactive, ref, shallowRef } from "vue";
import type { Ref } from "vue";
import type { StoredImage } from "@elpis/contracts";

import type { ApiImages } from "../images/api";
import type { DisplayedImage } from "../images/sharing";
import { failureMessage } from "../../platform/http/result";
import { t } from "../../platform/i18n";
import { log } from "../../platform/log";
import { createImageCreation } from "./creation";
import type { CreationKind } from "./creation";
import type { ImageEditorHost, OpenEditor } from "./editor/domain";
import type { EditorTool, ReadyImageStatus } from "./editor/editor";
import { refusalMessage } from "./job";
import { isVideo } from "./video";

type StudioFilter = "all" | "chat";

/** What the Studio uses of the chat: its picked model, opening a conversation, and the shared image actions. */
export interface StudioChat {
  readonly selectedModel: Readonly<Ref<string | null>>;
  readonly selectedModelLabel: Readonly<Ref<string>>;
  readonly selectedConnector: Readonly<Ref<string | number | null>>;
  loadChat(id: string): Promise<void>;
  copyImageText(value: unknown): Promise<void>;
  downloadImage(image: DisplayedImage, prompt?: string): void;
  /** Shared state of an image: "" shown, "expired", "pending" or "deleted". */
  imageCellState(id: string): string;
  markImageExpired(id: string): void;
}

interface StudioRefs {
  currentView: Ref<string>;
  currentChatId: Ref<string | null>;
  settings: Ref<{ image_prefs?: unknown }>;
}

interface StudioContext extends Pick<ImageEditorHost, "http" | "openConfirm"> {
  showToast(message: string, type?: string): void;
  chat(): StudioChat | null;
}

type StudioApi = Pick<ApiImages, "status" | "gallery" | "versions" | "upload" | "delete" | "savePreferences">;

/** One file of an import: waiting, being sent, or failed with its reason. */
interface ImportEntry {
  readonly key: number;
  readonly name: string;
  state: "waiting" | "sending" | "failed";
  error: string;
}

const PAGE_SIZE = 48;
const RECENT_PROMPTS = 12;
const IMPORT_TYPES: readonly string[] = ["image/png", "image/jpeg", "image/webp"];

function readDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("no data URL"));
    reader.onerror = () => reject(reader.error ?? new Error("read failed"));
    reader.readAsDataURL(file);
  });
}

export function createStudio(api: StudioApi, refs: StudioRefs, ctx: StudioContext) {
  const { currentView, currentChatId } = refs;

  const studioFilter = ref<StudioFilter>("all");
  const studioItems = ref<StoredImage[]>([]);
  const studioTotal = ref(0);
  const studioKeep = ref(0);
  const studioLoading = ref(false);
  const studioDone = ref(false);
  const studioError = ref("");
  let next: number | null = null;
  let gallerySeq = 0;

  const studioEngine = shallowRef<ReadyImageStatus | null>(null);
  let engineSeq = 0;
  const studioCanEdit = computed(() => studioEngine.value !== null);
  const studioCanEditWithAi = computed(() => !!studioEngine.value?.features.edit);

  const selectedId = ref<string | null>(null);
  const shownId = ref<string | null>(null);
  const studioVersions = ref<StoredImage[]>([]);
  const studioVersionsLoading = ref(false);
  const studioVersionsError = ref("");
  let versionsSeq = 0;

  /** The running creation the panel shows in place of the open image. */
  const followed = ref<CreationKind | null>(null);
  const studioEditing = shallowRef<{ image: StoredImage; tool?: EditorTool } | null>(null);
  let openEditor: OpenEditor | null = null;
  /** Raw: the HTTP client has private fields, which a reactive proxy cannot read. */
  const studioEditorHost: ImageEditorHost = markRaw({
    http: ctx.http,
    openConfirm: ctx.openConfirm,
    mainModel() {
      const chat = ctx.chat();
      return {
        model: chat?.selectedModel.value || null,
        connector_id: chat?.selectedConnector.value || null,
      };
    },
    isShown: () => currentView.value === "studio",
    attach(editor) {
      openEditor = editor;
      return () => {
        if (openEditor === editor) openEditor = null;
      };
    },
  });

  const studioCreation = reactive(
    createImageCreation({
      http: ctx.http,
      engine: studioEngine,
      settings: refs.settings,
      mainModel: () => studioEditorHost.mainModel(),
      savePreferences: (prefs) => api.savePreferences(prefs),
      onStart(kind) {
        setStudioFilter("all");
        followed.value = kind;
      },
      onCreated: addCreated,
      findImage: (id) => studioItems.value.find((it) => it.id === id),
      showToast: ctx.showToast,
    }),
  );
  const studioModelLabel = computed(() => ctx.chat()?.selectedModelLabel.value ?? "");
  const studioRecentPrompts = computed(() =>
    [
      ...new Set([studioCreation.setAside, ...studioItems.value.map((it) => it.prompt)].filter(Boolean)),
    ].slice(0, RECENT_PROMPTS),
  );

  const studioImports = ref<ImportEntry[]>([]);
  const studioImporting = ref(false);
  const importQueue: { file: File; key: number }[] = [];
  let importKey = 0;

  const studioCellState = (id: string): string => ctx.chat()?.imageCellState(id) ?? "";
  const usable = computed(() => studioItems.value.filter((it) => !studioCellState(it.id)));
  const studioSelected = computed(
    () => studioItems.value.find((it) => it.id === selectedId.value && !studioCellState(it.id)) ?? null,
  );
  const studioShown = computed(
    () => (shownId.value && studioVersions.value.find((v) => v.id === shownId.value)) || studioSelected.value,
  );
  /** The creation shown large in the panel: the one followed, or any when no image is open. */
  const studioRunning = computed(() => {
    const all = studioCreation.creations;
    return all.find((c) => c.kind === followed.value) ?? (studioSelected.value ? null : (all[0] ?? null));
  });
  const studioOtherRunning = computed(() =>
    studioCreation.creations.filter((c) => c.kind !== studioRunning.value?.kind),
  );
  const studioPosition = computed(() => ({
    index: usable.value.findIndex((it) => it.id === selectedId.value),
    count: usable.value.length,
  }));

  function markStudioExpired(id: string): void {
    ctx.chat()?.markImageExpired(id);
  }

  /** The bar shows at once from what the server knows of the engines; their own answer completes the options, `null` when a later opening or a sign-out replaced this one. */
  async function loadEngine(): Promise<ReadyImageStatus | null> {
    const seq = ++engineSeq;
    const known = await api.status(true);
    if (seq !== engineSeq) return null;
    if (known) studioEngine.value = known.ready ? known : null;
    studioCreation.applyPreferences();
    if (!studioEngine.value) return null;
    if (studioEngine.value.video) void studioCreation.videoJob.resume();
    const asked = await api.status();
    if (seq !== engineSeq) return null;
    if (asked) studioEngine.value = asked.ready ? asked : null;
    return studioEngine.value;
  }

  /** Keeps the open image if it is still listed, otherwise opens the first one shown. */
  function ensureSelection(): void {
    if (studioSelected.value) return;
    const first = usable.value[0];
    if (first) showImage(first.id);
    else {
      selectedId.value = null;
      shownId.value = null;
      studioVersions.value = [];
    }
  }

  async function loadMoreStudio(): Promise<void> {
    if (studioLoading.value || studioDone.value) return;
    const chat = studioFilter.value === "chat" ? currentChatId.value : null;
    if (studioFilter.value === "chat" && !chat) {
      studioDone.value = true;
      return;
    }
    const seq = gallerySeq;
    studioLoading.value = true;
    studioError.value = "";
    const r = await api.gallery({ limit: PAGE_SIZE, before: next, chat });
    if (seq !== gallerySeq) return;
    studioLoading.value = false;
    if (r.type !== "ok") {
      studioError.value = failureMessage(r, t("studio:gallery.unavailable")) ?? "";
      return;
    }
    const known = new Set(studioItems.value.map((it) => it.id));
    studioItems.value = studioItems.value.concat(r.value.items.filter((it) => !known.has(it.id)));
    next = r.value.next_before;
    studioDone.value = next === null;
    studioTotal.value = r.value.total;
    studioKeep.value = r.value.keep;
    ensureSelection();
  }

  /** First page again (filter changed, page reopened); an answer still on its way is ignored. */
  function reloadStudio(): Promise<void> {
    gallerySeq++;
    studioItems.value = [];
    next = null;
    studioDone.value = false;
    studioLoading.value = false;
    studioError.value = "";
    return loadMoreStudio();
  }

  function setStudioFilter(filter: StudioFilter): void {
    if (filter === studioFilter.value) return;
    if (filter === "chat" && !currentChatId.value) return;
    studioFilter.value = filter;
    void reloadStudio();
  }

  async function loadVersions(original: StoredImage): Promise<void> {
    const seq = ++versionsSeq;
    studioVersionsLoading.value = true;
    studioVersionsError.value = "";
    const r = await api.versions(original.id);
    if (seq !== versionsSeq) return;
    studioVersionsLoading.value = false;
    if (r.type !== "ok") {
      studioVersionsError.value = failureMessage(r, t("studio:panel.versions_unavailable")) ?? "";
      return;
    }
    studioVersions.value = [r.value.original, ...r.value.versions];
    const i = studioItems.value.findIndex((it) => it.id === original.id);
    if (i >= 0) studioItems.value[i] = r.value.original;
  }

  function showImage(id: string): void {
    selectedId.value = id;
    shownId.value = null;
    versionsSeq++;
    studioVersions.value = [];
    studioVersionsLoading.value = false;
    studioVersionsError.value = "";
    const original = studioItems.value.find((it) => it.id === id);
    if (original && original.versions > 0) void loadVersions(original);
  }

  /** An image opened by the user takes the place of the creation followed. */
  function selectStudioImage(id: string): void {
    followed.value = null;
    showImage(id);
  }

  function followStudioCreation(kind: CreationKind): void {
    followed.value = kind;
  }

  function stepStudio(delta: number): void {
    const list = usable.value;
    const target = list[studioPosition.value.index + delta];
    if (target) selectStudioImage(target.id);
  }

  function showStudioVersion(id: string): void {
    shownId.value = id === selectedId.value ? null : id;
  }

  /** Deletion confirmed in the shared window, which says when versions go with the original. */
  async function deleteStudioImage(image: StoredImage): Promise<void> {
    const version = image.parent_id !== null;
    const kept = isVideo(image) ? "studio:panel.delete_video_title" : "studio:panel.delete_title";
    const confirmed = await ctx.openConfirm(
      t(version ? "studio:panel.delete_version_title" : kept),
      image.versions > 0 && !version
        ? t("studio:panel.delete_versions", { count: image.versions })
        : t("studio:panel.delete_text"),
      true,
      t("common:actions.delete"),
    );
    if (confirmed) await removeImage(image);
  }

  function forgetOriginal(image: StoredImage): void {
    const list = usable.value;
    const i = list.findIndex((it) => it.id === image.id);
    studioItems.value = studioItems.value.filter((it) => it.id !== image.id);
    studioTotal.value = Math.max(0, studioTotal.value - 1 - image.versions);
    if (selectedId.value !== image.id) return;
    const rest = usable.value;
    const neighbour = rest[Math.min(Math.max(i, 0), rest.length - 1)];
    if (neighbour) showImage(neighbour.id);
    else ensureSelection();
  }

  function forgetVersion(image: StoredImage): void {
    studioVersions.value = studioVersions.value.filter((v) => v.id !== image.id);
    studioTotal.value = Math.max(0, studioTotal.value - 1);
    const original = studioItems.value.find((it) => it.id === image.parent_id);
    if (original) original.versions = Math.max(0, original.versions - 1);
    if (shownId.value === image.id) shownId.value = null;
  }

  async function removeImage(image: StoredImage): Promise<void> {
    const outcome = await api.delete(image.id);
    if (outcome === "echec") {
      ctx.showToast(t("images:toasts.delete_failed"), "error");
      return;
    }
    if (image.parent_id === null) forgetOriginal(image);
    else forgetVersion(image);
    ctx.showToast(t("studio:panel.deleted"));
  }

  function openStudioEditor(image: StoredImage, tool?: EditorTool): void {
    if (!studioEngine.value) return;
    studioEditing.value = { image, tool };
  }

  /** New saved images: at the cap, the server has removed as many of the oldest. */
  function countSaved(added: number): void {
    const total = studioTotal.value + added;
    studioTotal.value = studioKeep.value ? Math.min(total, studioKeep.value) : total;
  }

  function closeStudioEditor(): void {
    studioEditing.value = null;
  }

  /** A version saved by the editor: counted, listed under its original, shown in the panel. */
  function studioEditorSaved(image: StoredImage): void {
    countSaved(1);
    const original = studioItems.value.find((it) => it.id === image.parent_id);
    if (!original) return;
    original.versions += 1;
    selectStudioImage(original.id);
    shownId.value = image.id;
  }

  function addImported(image: StoredImage): void {
    countSaved(1);
    if (studioFilter.value === "all") studioItems.value = [image, ...studioItems.value];
    ensureSelection();
  }

  /** New images first in the gallery, the first one opened in place of its creation; said by a toast when the user is elsewhere. */
  function addCreated(images: readonly StoredImage[]): void {
    const known = new Set(studioItems.value.map((it) => it.id));
    const added = images.filter((it) => !known.has(it.id));
    studioItems.value = [...added, ...studioItems.value];
    countSaved(added.length);
    const [first] = images;
    const followedHere =
      followed.value === (first && isVideo(first) ? "video" : "image") || !studioSelected.value;
    const opened = followedHere && !studioEditing.value;
    if (first && opened) selectStudioImage(first.id);
    if (!opened || currentView.value !== "studio")
      ctx.showToast(
        first && isVideo(first)
          ? t("studio:video.ready")
          : t("studio:create.ready", { count: images.length }),
      );
  }

  async function sendImport(entry: ImportEntry, file: File): Promise<boolean> {
    if (!IMPORT_TYPES.includes(file.type)) {
      entry.state = "failed";
      entry.error = t("studio:page.import_type");
      return false;
    }
    let image: string;
    try {
      image = await readDataUrl(file);
    } catch (err) {
      log.warn("[studio] import: file not read", err);
      entry.state = "failed";
      entry.error = t("studio:page.import_unreadable");
      return false;
    }
    const r = await api.upload({ image });
    if (r.type === "ok") {
      addImported(r.value);
      return true;
    }
    const message = refusalMessage(r, t("studio:page.import_refused"));
    if (message === null) {
      studioImports.value = studioImports.value.filter((e) => e.key !== entry.key);
      return false;
    }
    entry.state = "failed";
    entry.error = message;
    return false;
  }

  /** Files sent one after the other; each failure stays listed with its reason. */
  async function importStudioFiles(files: readonly File[]): Promise<void> {
    for (const file of files) {
      const key = ++importKey;
      importQueue.push({ file, key });
      studioImports.value.push({ key, name: file.name, state: "waiting", error: "" });
    }
    if (studioImporting.value) return;
    studioImporting.value = true;
    let imported = 0;
    for (let job = importQueue.shift(); job; job = importQueue.shift()) {
      const key = job.key;
      const entry = studioImports.value.find((e) => e.key === key);
      if (!entry) continue;
      entry.state = "sending";
      if (await sendImport(entry, job.file)) {
        imported += 1;
        studioImports.value = studioImports.value.filter((e) => e.key !== key);
      }
    }
    studioImporting.value = false;
    if (imported) ctx.showToast(t("studio:page.imported", { count: imported }));
  }

  function dismissStudioImports(): void {
    studioImports.value = studioImports.value.filter((e) => e.state !== "failed");
  }

  /** The page on its gallery, or on the editing space left with unsaved work. */
  function openStudio(): Promise<ReadyImageStatus | null> {
    currentView.value = "studio";
    studioFilter.value = "all";
    if (!openEditor?.dirty) studioEditing.value = null;
    void reloadStudio();
    return loadEngine();
  }

  /** Opens an image shown in a chat in the editing space; the page stays on the gallery when the image is gone. */
  async function openStudioImage(id: string): Promise<void> {
    if (openEditor?.dirty) {
      currentView.value = "studio";
      if (!(await openEditor.requestLeave())) return;
    }
    const ready = openStudio();
    const opening = gallerySeq;
    const [engine, r] = await Promise.all([ready, api.versions(id)]);
    if (opening !== gallerySeq || currentView.value !== "studio" || studioEditing.value) return;
    if (r.type !== "ok") {
      const message = failureMessage(r, t("studio:page.image_gone"));
      if (message !== null) ctx.showToast(message, "error");
      return;
    }
    const image = [r.value.original, ...r.value.versions].find((v) => v.id === id) ?? r.value.original;
    if (engine) openStudioEditor(image, engine.features.edit ? "instruction" : undefined);
  }

  function closeStudio(): void {
    studioEditing.value = null;
    currentView.value = "chat";
  }

  /** The account signs out: nothing of its images, texts or running creation stays for the next one. */
  function resetStudioOnLogout(): void {
    gallerySeq++;
    engineSeq++;
    studioCreation.reset();
    followed.value = null;
    studioEditing.value = null;
    studioItems.value = [];
    studioTotal.value = 0;
    studioImports.value = [];
    studioEngine.value = null;
  }

  /** Escape on the page: the bar's menu, then the editing space, then back to the chat. */
  function studioEscape(): boolean {
    if (studioCreation.menu) {
      studioCreation.closeMenu();
      return true;
    }
    if (studioEditing.value) return openEditor?.escape() ?? false;
    closeStudio();
    return true;
  }

  function openStudioConversation(chatId: string): void {
    const chat = ctx.chat();
    if (!chat) return;
    closeStudio();
    void chat.loadChat(chatId);
  }

  function copyStudioPrompt(image: StoredImage): void {
    void ctx.chat()?.copyImageText(image.prompt);
  }

  function downloadStudioImage(image: StoredImage): void {
    ctx.chat()?.downloadImage(image, image.prompt);
  }

  return {
    openStudio,
    openStudioImage,
    closeStudio,
    resetStudioOnLogout,
    studioEscape,
    studioFilter,
    setStudioFilter,
    studioItems,
    studioTotal,
    studioKeep,
    studioLoading,
    studioError,
    loadMoreStudio,
    studioCellState,
    markStudioExpired,
    studioSelected,
    studioShown,
    studioPosition,
    selectStudioImage,
    stepStudio,
    studioVersions,
    studioVersionsLoading,
    studioVersionsError,
    showStudioVersion,
    studioRunning,
    studioOtherRunning,
    followStudioCreation,
    deleteStudioImage,
    studioEngine,
    studioCanEdit,
    studioCanEditWithAi,
    studioEditing,
    studioEditorHost,
    openStudioEditor,
    closeStudioEditor,
    studioEditorSaved,
    studioImports,
    studioImporting,
    importStudioFiles,
    dismissStudioImports,
    studioCreation,
    studioModelLabel,
    studioRecentPrompts,
    openStudioConversation,
    copyStudioPrompt,
    downloadStudioImage,
  };
}

export type StudioSurface = ReturnType<typeof createStudio>;
