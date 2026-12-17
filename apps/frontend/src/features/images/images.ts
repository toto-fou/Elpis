// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/images/images.ts — chat Images mode: composer options, engine status, account preferences, viewer and gallery. */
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
  imagePickFixed,
  imageRatioName,
  imageRequestLabel,
  imageSizeFor,
  imageSizeLabel,
  imageInitialProgress,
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

export interface ImageAttachment {
  isImage?: boolean;
  [key: string]: unknown;
}

export interface ImageSettings {
  image_ready?: boolean;
  image_enabled?: boolean;
  image_prefs?: ImagePreferences | Record<string, unknown>;
  [key: string]: unknown;
}

export interface ImagesRefs {
  settings: Ref<ImageSettings>;
  isStreaming?: Ref<boolean>;
  attachedFiles?: Ref<ImageAttachment[]>;
  currentChatId?: Ref<string | null>;
}

export interface ImagesContext {
  showToast(message: string, type?: string, options?: ToastOptions): void;
  focusInput?: () => void;
  openChat?: (id: string) => unknown;
}

interface ImageOptions {
  ratio: string;
  side: number;
  n: number;
  enhance: boolean;
  fixed: string;
  custom: boolean;
  cw: number;
  ch: number;
  seed: string | number;
  negative_prompt: string;
  steps: string | number;
  strength: number;
}

interface ViewerImage {
  items: DisplayedImage[];
  idx: number;
  prompt: string;
  revised: string;
  meta: { model?: string; duration_s?: number } | null;
  captures: boolean;
}

export interface GalleryApi {
  filter: "all" | "chat";
  items: DisplayedImage[];
  next: number | null;
  total: number;
  keep: number;
  loading: boolean;
  done: boolean;
  error: string;
}

const PAGE_GALLERY = 48;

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

/** Tab loops over the controls of the window (viewer, gallery). */
function loopTab(e: KeyboardEvent, selector: string, visibleOnly: boolean): void {
  const root = e.currentTarget as HTMLElement | null;
  let list = root ? Array.from(root.querySelectorAll<HTMLElement>(selector)) : [];
  if (visibleOnly) list = list.filter((el) => el.offsetParent !== null);
  if (!list.length) {
    if (visibleOnly) e.preventDefault();
    return;
  }
  const i = list.indexOf(document.activeElement as HTMLElement);
  let nextIndex = e.shiftKey ? i - 1 : i + 1;
  if (i < 0) nextIndex = e.shiftKey ? list.length - 1 : 0;
  if (nextIndex < 0) nextIndex = list.length - 1;
  if (nextIndex >= list.length) nextIndex = 0;
  e.preventDefault();
  list[nextIndex]?.focus();
}

/** REST calls of the Images mode; the engine status is read loosely. */
type ChatImagesApi = Pick<ApiImages, "gallery" | "delete" | "savePreferences"> & {
  status(): Promise<ImageEngineStatus | null>;
};

export function createImages(api: ChatImagesApi, refs: ImagesRefs, ctx: ImagesContext) {
  const { settings, isStreaming, attachedFiles, currentChatId } = refs;
  const { showToast } = ctx;

  const imageMode = ref(false);
  const imageStatus = ref<ImageEngineStatus | null>(null);
  const imagePop = ref("");
  const imageOpts = reactive<ImageOptions>({
    ratio: "1:1",
    side: 1024,
    n: 1,
    enhance: false,
    fixed: "",
    custom: false,
    cw: 1024,
    ch: 1024,
    seed: "",
    negative_prompt: "",
    steps: "",
    strength: 0.75,
  });
  const imageEditRef = ref<{ id: string; url: string; thumb_url: string } | null>(null);
  const imageViewer = ref<ViewerImage | null>(null);
  const cellState = reactive<Record<string, string>>({});

  const imageAvailable = computed(() => {
    const s = settings.value || {};
    return !!s.image_ready && s.image_enabled !== false;
  });
  const imageSeedSet = computed(() => {
    const v = parseInt(String(imageOpts.seed).trim(), 10);
    return Number.isFinite(v) && v >= 0;
  });

  let statusReadAt = 0;
  let prefsApplied = false;
  async function loadImageStatus(force?: boolean): Promise<ImageEngineStatus | null> {
    if (!force && imageStatus.value && Date.now() - statusReadAt < 30000) return imageStatus.value;
    const st = await api.status();
    if (st) {
      imageStatus.value = st;
      statusReadAt = Date.now();
      if (!prefsApplied) {
        applyPrefs(st.prefs || (settings.value || {}).image_prefs);
        prefsApplied = true;
      }
    }
    return imageStatus.value;
  }

  function applyPrefs(p: unknown): void {
    const n = normalizeImagePrefs(p, imageStatus.value);
    imageOpts.ratio = n.ratio;
    imageOpts.side = n.side;
    imageOpts.n = n.n;
    imageOpts.enhance = n.enhance;
    const st: Partial<ImageEngineStatus> = imageStatus.value ?? {};
    if (st.size_policy === "fixed") imageOpts.fixed = imagePickFixed(st.sizes, n.ratio, n.side);
  }

  function currentPrefs(): ImagePreferences {
    return { ratio: imageOpts.ratio, side: imageOpts.side, n: imageOpts.n, enhance: !!imageOpts.enhance };
  }

  let prefsTimer: ReturnType<typeof setTimeout> | null = null;
  function savePrefs(): void {
    const p = currentPrefs();
    if (settings.value) settings.value.image_prefs = p;
    if (prefsTimer) clearTimeout(prefsTimer);
    prefsTimer = setTimeout(() => {
      prefsTimer = null;
      api.savePreferences(p).catch((err: unknown) => {
        log.warn("[images] preferences not saved", err);
        showToast(t("images:toasts.prefs_not_saved"), "error");
      });
    }, 600);
  }

  watch(
    () => JSON.stringify((settings.value || {}).image_prefs || null),
    (v, previous) => {
      if (v === previous || v === "null") return;
      const p = (settings.value || {}).image_prefs;
      if (JSON.stringify(currentPrefs()) === JSON.stringify(normalizeImagePrefs(p, imageStatus.value)))
        return;
      applyPrefs(p);
    },
  );
  watch(
    () => [!!(settings.value || {}).image_ready, (settings.value || {}).image_enabled !== false] as const,
    ([ready, checked]) => {
      if (ready && checked) void loadImageStatus(true);
      else if (imageMode.value) closeImageMode();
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
  const imageFeatures = computed(() => (imageStatus.value || {}).features || {});
  const imageFixedSizes = computed<unknown[]>(() => {
    const st: Partial<ImageEngineStatus> = imageStatus.value ?? {};
    return st.size_policy === "fixed" ? st.sizes || [] : [];
  });

  const stepPx = (): number => Number((imageStatus.value || {}).step) || 64;
  const maxSide = (): number => Number((imageStatus.value || {}).max_side) || 2048;

  /** Size of the next request. */
  function imageSize(over?: { ratio?: string | null; n?: number | null }): { w: number; h: number } {
    const o = over || {};
    if (imageFixedSizes.value.length) {
      const choice =
        (o.ratio ? imagePickFixed(imageFixedSizes.value, o.ratio, imageOpts.side) : "") ||
        imageOpts.fixed ||
        imagePickFixed(imageFixedSizes.value, imageOpts.ratio, imageOpts.side);
      return parseSize(choice) || { w: 1024, h: 1024 };
    }
    if (imageOpts.custom && !o.ratio) {
      const p = stepPx();
      const maxPx = maxSide();
      const roundTo = (v: number): number =>
        Math.min(maxPx, Math.max(p, Math.round((Number(v) || 1024) / p) * p));
      return { w: roundTo(imageOpts.cw), h: roundTo(imageOpts.ch) };
    }
    return imageSizeFor(o.ratio || imageOpts.ratio, Math.min(imageOpts.side, maxSide()), stepPx());
  }

  /** CSS thumbnail of a ratio (box of 14 px at most). */
  function ratioBox(ratio: string): { width: string; height: string } {
    const p = ratioParts(ratio) || [1, 1];
    const k = 14 / Math.max(p[0], p[1]);
    return {
      width: `${Math.max(5, Math.round(p[0] * k))}px`,
      height: `${Math.max(5, Math.round(p[1] * k))}px`,
    };
  }

  function imageFormatLabel(): string {
    if (imageFixedSizes.value.length) {
      const d = imageSize();
      return `${d.w}×${d.h}`;
    }
    if (imageOpts.custom) return t("images:format.custom");
    return imageRatioName(imageOpts.ratio);
  }

  function markFixedSize(): void {
    if (imageFixedSizes.value.length)
      imageOpts.fixed = imagePickFixed(imageFixedSizes.value, imageOpts.ratio, imageOpts.side);
  }

  function setImageRatio(r: string): void {
    const base = imageBaseRatio(r);
    imageOpts.ratio = imageIsPortrait(imageOpts.ratio) && base !== "1:1" ? imageFlipRatio(base) : base;
    imageOpts.custom = false;
    markFixedSize();
    imagePop.value = "";
    savePrefs();
  }
  function flipImageRatio(): void {
    if (imageOpts.custom) {
      const w = imageOpts.cw;
      imageOpts.cw = imageOpts.ch;
      imageOpts.ch = w;
      return;
    }
    if (imageOpts.ratio === "1:1") return;
    imageOpts.ratio = imageFlipRatio(imageOpts.ratio);
    markFixedSize();
    savePrefs();
  }
  function setImageSide(v: unknown): void {
    const n = parseInt(String(v), 10);
    if (!n) return;
    imageOpts.side = n;
    savePrefs();
  }
  function setImageFixed(size: string): void {
    const d = parseSize(size);
    if (!d) return;
    imageOpts.fixed = `${d.w}x${d.h}`;
    let best = imageOpts.ratio;
    let gap = Infinity;
    for (const r of IMAGE_RATIOS_ALL) {
      const p = ratioParts(r);
      if (!p) continue;
      const e = Math.abs(Math.log(d.w / d.h / (p[0] / p[1])));
      if (e < gap) {
        gap = e;
        best = r;
      }
    }
    imageOpts.ratio = best;
    imageOpts.side = Math.max(d.w, d.h);
    savePrefs();
  }
  function setImageN(v: unknown): void {
    imageOpts.n = Math.max(1, Math.min(parseInt(String(v), 10) || 1, imageMaxN.value));
    savePrefs();
  }
  function toggleImageEnhance(): void {
    imageOpts.enhance = !imageOpts.enhance;
    savePrefs();
  }
  function setImageCustom(on: boolean): void {
    if (on && !imageOpts.custom) {
      const d = imageSize();
      imageOpts.cw = d.w;
      imageOpts.ch = d.h;
    }
    imageOpts.custom = !!on;
  }
  function clearImageSeed(): void {
    imageOpts.seed = "";
  }

  function prefsForm(): Record<string, unknown> {
    const s = settings.value || {};
    if (!s.image_prefs || typeof s.image_prefs !== "object") s.image_prefs = currentPrefs();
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
  function toggleImagePop(name: string): void {
    imagePop.value = imagePop.value === name ? "" : name;
  }

  async function toggleImageMode(on?: boolean): Promise<boolean> {
    const nextIndex = on === undefined ? !imageMode.value : !!on;
    if (nextIndex) {
      const st = await loadImageStatus();
      if (!st || !st.available) {
        showToast(st && st.ready ? t("images:toasts.disabled") : t("images:toasts.no_engine"), "info");
        imageMode.value = false;
        return false;
      }
      if (imageOpts.n > imageMaxN.value) imageOpts.n = imageMaxN.value;
    } else {
      imageEditRef.value = null;
    }
    imageMode.value = nextIndex;
    imagePop.value = "";
    if (nextIndex && ctx.focusInput) ctx.focusInput();
    return nextIndex;
  }

  function closeImageMode(): void {
    imageMode.value = false;
    imagePop.value = "";
    imageEditRef.value = null;
  }

  /** Escape: closes the popover, else leaves the mode when the field is empty and focused; true if the key was taken. */
  function imageEscape(emptyField: boolean, inputFocused: boolean): boolean {
    if (imagePop.value) {
      imagePop.value = "";
      return true;
    }
    if (imageMode.value && emptyField && inputFocused) {
      closeImageMode();
      return true;
    }
    return false;
  }

  if (attachedFiles) {
    watch(
      () => attachedFiles.value.length,
      (n, previous) => {
        if (!imageMode.value || !(n > (previous || 0))) return;
        const list = attachedFiles.value;
        const images = list.filter((f) => f && f.isImage);
        if (images.length !== list.length || images.length > 1) {
          const last = images[images.length - 1];
          attachedFiles.value = last ? [last] : [];
          showToast(t("chat:core.send.images_single"), "info");
        }
        if (attachedFiles.value.length) imageEditRef.value = null;
      },
    );
  }

  async function editGeneratedImage(r: DisplayedImage | null | undefined): Promise<void> {
    if (!r || !r.id) return;
    if (!imageMode.value && !(await toggleImageMode(true))) return;
    if (attachedFiles && attachedFiles.value.length) {
      attachedFiles.value = [];
      showToast(t("images:toasts.attachment_replaced"), "info");
    }
    imageEditRef.value = { id: r.id, url: r.url || `/api/images/${r.id}`, thumb_url: r.thumb_url || "" };
    if (ctx.focusInput) ctx.focusInput();
  }
  function clearImageEditRef(): void {
    imageEditRef.value = null;
  }

  /** Options of the message to send (`image_request`); `over`: ratio and count for this request only (/image command). */
  function buildImageRequest(
    withSource?: boolean,
    over?: { ratio?: string | null; n?: number | null },
  ): ImageRequest {
    const o = over || {};
    const st: Partial<ImageEngineStatus> = imageStatus.value ?? {};
    const f = st.features || {};
    const req: ImageRequest = {
      n: Math.max(1, Math.min(parseInt(String(o.n || imageOpts.n), 10) || 1, imageMaxN.value)),
    };
    const d = imageSize(o);
    req.size = `${d.w}x${d.h}`;
    if (!imageFixedSizes.value.length && (o.ratio || !imageOpts.custom)) {
      req.ratio = o.ratio || imageOpts.ratio;
      req.side = Math.max(d.w, d.h);
    }
    if (imageOpts.enhance && st.enhance_enabled !== false) req.enhance = true;
    if (imageEditRef.value) req.ref_image_id = imageEditRef.value.id;
    if (f.strength && (imageEditRef.value || withSource)) {
      const v = Number(imageOpts.strength);
      if (v >= 0.05 && v <= 1) req.strength = Math.round(v * 100) / 100;
    }
    if (f.seed && imageSeedSet.value) req.seed = parseInt(String(imageOpts.seed).trim(), 10);
    if (f.steps) {
      const s = parseInt(String(imageOpts.steps).trim(), 10);
      if (Number.isFinite(s) && s > 0) req.steps = s;
    }
    if (f.negative) {
      const neg = String(imageOpts.negative_prompt || "").trim();
      if (neg) req.negative_prompt = neg;
    }
    return req;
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
    loopTab(e, "button:not([disabled])", false);
  }

  const imageGallery = ref<GalleryApi | null>(null);
  let gallerySeq = 0;
  let galleryReturnFocus: HTMLElement | null = null;
  async function loadMoreGallery(): Promise<void> {
    const g = imageGallery.value;
    if (!g || g.loading || g.done) return;
    const seq = gallerySeq;
    imageGallery.value = Object.assign({}, g, { loading: true, error: "" });
    const chat =
      g.filter === "chat" && currentChatId && currentChatId.value ? String(currentChatId.value) : null;
    const page = await api.gallery({ limit: PAGE_GALLERY, before: g.next, chat });
    const res = page.type === "ok" ? page.value : null;
    if (seq !== gallerySeq || !imageGallery.value) return;
    const cur = imageGallery.value;
    if (!res) {
      imageGallery.value = Object.assign({}, cur, { loading: false, error: t("images:gallery.unavailable") });
      return;
    }
    const items = cur.items.concat((res.items || []).filter((it) => it && it.id));
    const next = res.next_before === null || res.next_before === undefined ? null : res.next_before;
    imageGallery.value = Object.assign({}, cur, {
      items,
      next,
      done: next === null,
      loading: false,
      total: Number(res.total) || items.length,
      keep: Number(res.keep) || 0,
    });
  }
  async function openImageGallery(filterName?: string): Promise<void> {
    gallerySeq++;
    if (!imageGallery.value) galleryReturnFocus = (document.activeElement as HTMLElement | null) || null;
    imageGallery.value = {
      filter: filterName === "chat" ? "chat" : "all",
      items: [],
      next: null,
      total: 0,
      keep: 0,
      loading: false,
      done: false,
      error: "",
    };
    void nextTick(() => {
      const el = document.querySelector<HTMLElement>("[data-image-gallery]");
      if (el && el.focus) el.focus();
    });
    await loadMoreGallery();
  }
  function setGalleryFilter(filterName: "all" | "chat"): void {
    const g = imageGallery.value;
    if (!g || g.filter === filterName) return;
    if (filterName === "chat" && !(currentChatId && currentChatId.value)) return;
    void openImageGallery(filterName);
  }
  function closeImageGallery(): void {
    gallerySeq++;
    imageGallery.value = null;
    const el = galleryReturnFocus;
    galleryReturnFocus = null;
    try {
      if (el && el.focus) el.focus();
    } catch (err) {
      log.debug("[images] gallery focus not restored", err);
    }
  }
  function imageGalleryKeydown(e: KeyboardEvent | null | undefined): void {
    if (!e || e.key !== "Tab" || imageViewer.value) return;
    loopTab(
      e,
      'button:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex="-1"])',
      true,
    );
  }
  function onGalleryScroll(e: Event | null | undefined): void {
    const el = e && (e.target as HTMLElement | null);
    if (el && el.scrollTop + el.clientHeight >= el.scrollHeight - 240) void loadMoreGallery();
  }
  function openGalleryItem(i: number): void {
    const g = imageGallery.value;
    if (g) openImageViewer(g.items, i, {});
  }
  function openImageChat(chatId: string | null | undefined): void {
    if (!chatId) return;
    imageViewer.value = null;
    closeImageGallery();
    if (ctx.openChat) void ctx.openChat(chatId);
  }

  const canEdit = computed(() => imageAvailable.value && !(isStreaming && isStreaming.value));
  setImagesApi({
    state: cellState,
    canEdit,
    openViewer: openImageViewer,
    edit: (r) => void editGeneratedImage(r),
    download: downloadImage,
    remove: removeImage,
    markExpired: markImageExpired,
    copyText: (text) => void copyImageText(text),
  });

  return {
    imageMode,
    imageStatus,
    imagePop,
    imageOpts,
    imageEditRef,
    imageAvailable,
    imageSeedSet,
    imageBaseRatios,
    imageSides,
    imageMaxN,
    imageFeatures,
    imageFixedSizes,
    loadImageStatus,
    toggleImageMode,
    closeImageMode,
    imageEscape,
    toggleImagePop,
    imageSize,
    ratioBox,
    imageFormatLabel,
    imageIsPortrait,
    imageBaseRatio,
    imageFlipRatio,
    setImageRatio,
    flipImageRatio,
    setImageSide,
    setImageFixed,
    setImageN,
    toggleImageEnhance,
    setImageCustom,
    clearImageSeed,
    setPrefRatio,
    flipPrefRatio,
    editGeneratedImage,
    clearImageEditRef,
    buildImageRequest,
    imageReqDims,
    imageRequestLabel,
    imageSizeLabel,
    isImageMessage,
    imageInitialProgress,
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
    imageGallery,
    openImageGallery,
    loadMoreGallery,
    setGalleryFilter,
    closeImageGallery,
    onGalleryScroll,
    openGalleryItem,
    openImageChat,
    imageGalleryKeydown,
    openImageViewer,
    closeImageViewer,
    imageViewerStep,
    imageViewerKeydown,
    imageCanEdit: canEdit,
  };
}

export type SurfaceImages = ReturnType<typeof createImages>;
