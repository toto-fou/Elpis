// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/images/images.ts — chat images: engine status, account preference helpers for Settings, viewer, shared image actions (open in the Studio, download, undoable delete). */
import { computed, nextTick, reactive, ref, watch } from "vue";
import type { Ref } from "vue";

import type { ApiImages, ImageEngineStatus } from "./api.ts";
import {
  IMAGE_BASE_RATIOS,
  IMAGE_RATIOS_ALL,
  parseSize,
  imageBaseRatio,
  imageFileName,
  imageFlipRatio,
  imageFmtSec,
  imageIsPortrait,
  imageRequestLabel,
  imageSizeLabel,
  isImageMessage,
  normalizeImagePrefs,
  ratioParts,
} from "./formats.ts";
import type { ImageRequest, ImagePreferences } from "./formats.ts";
import { setImagesApi } from "./sharing.ts";
import type { DisplayedImage, ViewerInfo } from "./sharing.ts";
import { t } from "../../platform/i18n";
import { log } from "../../platform/log";

export interface ToastOptions {
  duration?: number;
  actionLabel?: string;
  onAction?: () => void;
  onExpire?: () => unknown;
}

export interface ImageSettings {
  image_ready?: boolean;
  image_enabled?: boolean;
  image_prefs?: ImagePreferences | Record<string, unknown>;
  [key: string]: unknown;
}

export interface ImagesRefs {
  settings: Ref<ImageSettings>;
}

export interface ImagesContext {
  showToast(message: string, type?: string, options?: ToastOptions): void;
  /** Opens an image in the Studio's editor. */
  openInStudio(id: string): Promise<void>;
}

interface ViewerImage {
  items: DisplayedImage[];
  idx: number;
  prompt: string;
  revised: string;
  meta: { model?: string; duration_s?: number } | null;
  captures: boolean;
}

interface PendingWindow {
  __elpisImageDeletes?: Set<string>;
  __elpisImageDeleteFlush?: boolean;
}

/** Pending deletes, sent when the page unloads (`keepalive`); shared by all instances. */
function pendingDeletes(): Set<string> {
  if (typeof window === "undefined") return new Set<string>();
  const w = window as unknown as PendingWindow;
  const pendingSet = (w.__elpisImageDeletes ??= new Set<string>());
  if (!w.__elpisImageDeleteFlush) {
    w.__elpisImageDeleteFlush = true;
    window.addEventListener("pagehide", () => {
      for (const id of pendingSet) {
        try {
          void fetch(`/api/images/${encodeURIComponent(id)}`, {
            method: "DELETE",
            credentials: "same-origin",
            keepalive: true,
          }).catch((err: unknown) => {
            log.debug("[images] pending delete not sent at page unload", err);
          });
        } catch (err) {
          log.debug("[images] pending delete not sent at page unload", err);
        }
      }
      pendingSet.clear();
    });
  }
  return pendingSet;
}

function copyFallback(text: string): boolean {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.left = "-9999px";
  document.body.appendChild(ta);
  ta.select();
  let ok: boolean;
  try {
    ok = document.execCommand("copy");
  } catch (err) {
    log.debug("[images] fallback copy failed", err);
    ok = false;
  }
  document.body.removeChild(ta);
  return ok;
}

/** Tab loops over the controls of the viewer. */
function loopTab(e: KeyboardEvent, selector: string): void {
  const root = e.currentTarget as HTMLElement | null;
  const list = root ? Array.from(root.querySelectorAll<HTMLElement>(selector)) : [];
  if (!list.length) return;
  const i = list.indexOf(document.activeElement as HTMLElement);
  let nextIndex = e.shiftKey ? i - 1 : i + 1;
  if (i < 0) nextIndex = e.shiftKey ? list.length - 1 : 0;
  if (nextIndex < 0) nextIndex = list.length - 1;
  if (nextIndex >= list.length) nextIndex = 0;
  e.preventDefault();
  list[nextIndex]?.focus();
}

/** REST calls of the chat images; the engine status is read loosely. */
type ChatImagesApi = Pick<ApiImages, "delete"> & {
  status(known?: boolean): Promise<ImageEngineStatus | null>;
};

export function createImages(api: ChatImagesApi, refs: ImagesRefs, ctx: ImagesContext) {
  const { settings } = refs;
  const { showToast } = ctx;

  const imageStatus = ref<ImageEngineStatus | null>(null);
  const imageViewer = ref<ViewerImage | null>(null);
  const cellState = reactive<Record<string, string>>({});

  const imageAvailable = computed(() => {
    const s = settings.value || {};
    return !!s.image_ready && s.image_enabled !== false;
  });

  /** Settings only show what the server knows: the engines are not asked at startup. */
  async function loadImageStatus(): Promise<void> {
    const st = await api.status(true);
    if (st) imageStatus.value = st;
  }

  watch(
    () => [!!(settings.value || {}).image_ready, (settings.value || {}).image_enabled !== false] as const,
    ([ready, checked]) => {
      if (ready && checked) void loadImageStatus();
    },
  );

  const imageBaseRatios = computed(() => {
    const st: Partial<ImageEngineStatus> = imageStatus.value ?? {};
    const allowed = st.ratios && st.ratios.length ? st.ratios : IMAGE_RATIOS_ALL;
    return IMAGE_BASE_RATIOS.filter(
      (r) => allowed.indexOf(r) >= 0 || allowed.indexOf(imageFlipRatio(r)) >= 0,
    );
  });
  const imageSides = computed(() => {
    const st: Partial<ImageEngineStatus> = imageStatus.value ?? {};
    const max = Number(st.max_side) || 2048;
    return (st.sides || []).filter((s) => s <= max);
  });
  const imageMaxN = computed(() => Math.max(1, Number((imageStatus.value || {}).max_n) || 1));
  const imageFixedSizes = computed<unknown[]>(() => {
    const st: Partial<ImageEngineStatus> = imageStatus.value ?? {};
    return st.size_policy === "fixed" ? st.sizes || [] : [];
  });

  /** CSS thumbnail of a ratio (box of 14 px at most). */
  function ratioBox(ratio: string): { width: string; height: string } {
    const p = ratioParts(ratio) || [1, 1];
    const k = 14 / Math.max(p[0], p[1]);
    return {
      width: `${Math.max(5, Math.round(p[0] * k))}px`,
      height: `${Math.max(5, Math.round(p[1] * k))}px`,
    };
  }

  function prefsForm(): Record<string, unknown> {
    const s = settings.value || {};
    if (!s.image_prefs || typeof s.image_prefs !== "object")
      s.image_prefs = normalizeImagePrefs(null, imageStatus.value);
    return s.image_prefs as Record<string, unknown>;
  }
  function setPrefRatio(r: string): void {
    const p = prefsForm();
    const base = imageBaseRatio(r);
    p["ratio"] = imageIsPortrait(p["ratio"]) && base !== "1:1" ? imageFlipRatio(base) : base;
  }
  function flipPrefRatio(): void {
    const p = prefsForm();
    if (p["ratio"] && p["ratio"] !== "1:1") p["ratio"] = imageFlipRatio(p["ratio"]);
  }

  /** Width, height and count of a request (error tile after a reload). */
  function imageReqDims(req: ImageRequest | null | undefined): { w: number; h: number; n: number } {
    const d = parseSize(req && req.size) || { w: 1024, h: 1024 };
    return { w: d.w, h: d.h, n: Math.max(1, Number(req && req.n) || 1) };
  }

  function imageCellState(id: string): string {
    return cellState[id] || "";
  }
  function markImageExpired(id: string): void {
    if (!id || cellState[id]) return;
    cellState[id] = "expired";
  }
  function downloadImage(r: DisplayedImage | null | undefined, prompt?: string): void {
    if (!r || !r.url || cellState[r.id]) return;
    const a = document.createElement("a");
    a.href = r.url;
    a.download = imageFileName(r, prompt);
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  const pendingDel = pendingDeletes();

  /** Undoable delete: the image disappears at once; the DELETE is sent only when the toast expires (5 s). */
  function removeImage(r: DisplayedImage | null | undefined): void {
    if (!r || !r.id || cellState[r.id]) return;
    const id = r.id;
    cellState[id] = "pending";
    pendingDel.add(id);
    if (imageViewer.value) viewerAfterRemoval(id);
    const onAction = (): void => {
      pendingDel.delete(id);
      if (cellState[id] === "pending") delete cellState[id];
    };
    const onExpire = async (): Promise<void> => {
      pendingDel.delete(id);
      if (cellState[id] !== "pending") return;
      const res = await api.delete(id);
      if (res === "echec") {
        delete cellState[id];
        showToast(t("images:toasts.delete_failed"), "error");
      } else cellState[id] = "deleted";
    };
    showToast(t("images:toasts.deleted"), "info", {
      duration: 5000,
      actionLabel: t("common:actions.cancel"),
      onAction,
      onExpire,
    });
  }

  async function copyImageText(value: unknown): Promise<void> {
    const text = String(value || "").trim();
    if (!text) return;
    let ok = false;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        ok = true;
      } catch (err) {
        log.debug("[images] clipboard write refused, fallback copy used", err);
        ok = false;
      }
    }
    if (!ok) ok = copyFallback(text);
    showToast(
      ok ? t("images:toasts.description_copied") : t("images:toasts.copy_failed"),
      ok ? undefined : "error",
    );
  }

  let viewerReturnFocus: HTMLElement | null = null;
  function openImageViewer(
    items: readonly DisplayedImage[] | null | undefined,
    idx: number,
    info?: ViewerInfo,
  ): void {
    const all = items || [];
    const list = all.filter((r) => r && r.id && !cellState[r.id]);
    if (!list.length) return;
    const target = all[Number(idx) || 0];
    let i = target ? list.findIndex((r) => r.id === target.id) : 0;
    if (i < 0) i = 0;
    const viewInfo = info || {};
    viewerReturnFocus = (document.activeElement as HTMLElement | null) || null;
    imageViewer.value = {
      items: list,
      idx: i,
      prompt: viewInfo.prompt || "",
      revised: viewInfo.revised || "",
      meta: viewInfo.meta || null,
      captures: !!viewInfo.captures,
    };
    void nextTick(() => {
      const el = document.querySelector<HTMLElement>("[data-image-viewer]");
      if (el && el.focus) el.focus();
    });
  }
  function closeImageViewer(): void {
    imageViewer.value = null;
    const el = viewerReturnFocus;
    viewerReturnFocus = null;
    try {
      if (el && el.focus) el.focus();
    } catch (err) {
      log.debug("[images] viewer focus not restored", err);
    }
  }
  function imageViewerStep(delta: number): void {
    const v = imageViewer.value;
    if (!v || v.items.length < 2) return;
    const n = v.items.length;
    imageViewer.value = Object.assign({}, v, { idx: (v.idx + delta + n) % n });
  }
  function viewerAfterRemoval(id: string): void {
    const v = imageViewer.value;
    if (!v) return;
    const rest = v.items.filter((r) => r.id !== id && !cellState[r.id]);
    if (!rest.length) {
      closeImageViewer();
      return;
    }
    imageViewer.value = Object.assign({}, v, { items: rest, idx: Math.min(v.idx, rest.length - 1) });
  }
  const imageViewerCurrent = computed(() => {
    const v = imageViewer.value;
    return v ? (v.items[v.idx] ?? null) : null;
  });
  const imageViewerPrompt = computed(() => {
    const v = imageViewer.value;
    const r = imageViewerCurrent.value;
    if (!v || !r) return "";
    return r.prompt || v.revised || v.prompt || "";
  });
  const imageViewerNamePrompt = computed(() => {
    const v = imageViewer.value;
    const r = imageViewerCurrent.value;
    if (!v || !r) return "";
    return r.prompt || v.prompt || v.revised || "";
  });
  const imageViewerInfo = computed(() => {
    const v = imageViewer.value;
    const r = imageViewerCurrent.value;
    if (!v || !r) return "";
    const m = v.meta || {};
    const parts: string[] = [];
    if (r.model || m.model) parts.push(String(r.model || m.model));
    if (r.width && r.height) parts.push(imageSizeLabel({ w: r.width, h: r.height }));
    if (r.seed !== undefined && r.seed !== null) parts.push(t("images:grid.seed", { seed: r.seed }));
    if (Number(m.duration_s) > 0) parts.push(imageFmtSec(m.duration_s));
    return parts.join(" · ");
  });
  function imageViewerKeydown(e: KeyboardEvent): void {
    if (!imageViewer.value) return;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      imageViewerStep(-1);
      return;
    }
    if (e.key === "ArrowRight") {
      e.preventDefault();
      imageViewerStep(1);
      return;
    }
    if (e.key !== "Tab") return;
    loopTab(e, "button:not([disabled])");
  }

  /** "Edit": opens the image in the Studio's editor. */
  function openImageInStudio(r: DisplayedImage | null | undefined): void {
    if (r && r.id) void ctx.openInStudio(r.id);
  }

  setImagesApi({
    state: cellState,
    canEdit: imageAvailable,
    openViewer: openImageViewer,
    edit: openImageInStudio,
    download: downloadImage,
    remove: removeImage,
    markExpired: markImageExpired,
    copyText: (text) => void copyImageText(text),
  });

  return {
    imageStatus,
    imageAvailable,
    imageBaseRatios,
    imageSides,
    imageMaxN,
    imageFixedSizes,
    ratioBox,
    imageIsPortrait,
    imageBaseRatio,
    imageFlipRatio,
    setPrefRatio,
    flipPrefRatio,
    openImageInStudio,
    imageReqDims,
    imageRequestLabel,
    isImageMessage,
    markImageExpired,
    imageCellState,
    downloadImage,
    removeImage,
    copyImageText,
    imageViewer,
    imageViewerCurrent,
    imageViewerInfo,
    imageViewerPrompt,
    imageViewerNamePrompt,
    openImageViewer,
    closeImageViewer,
    imageViewerStep,
    imageViewerKeydown,
    imageCanEdit: imageAvailable,
  };
}

export type SurfaceImages = ReturnType<typeof createImages>;
