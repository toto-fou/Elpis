// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/studio/menu.ts — Annotation Studio: annotated capture of a desktop target (live by SSE or on demand), layers, inspector, UIA tree column, zoom and pan of the scene. */
import { computed, getCurrentScope, markRaw, nextTick, onScopeDispose, ref, shallowRef } from "vue";
import type { Ref } from "vue";

import { anchorQuality, targetKwargs } from "../../models/automation-model.ts";
import {
  a11yAudit,
  a11yAuditCsv,
  a11yAuditResume,
  anchorFromElement,
  boxOnScreen,
  deepestAt,
  elementAncestors,
  elementLayers,
  elementTreeRows,
  filterByLayers,
  indexElements,
  layerOrdinal,
  realName,
} from "../../models/scenario-model.ts";
import type { UiElement } from "../../models/scenario-model.ts";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { perFrame } from "../editor/resize.ts";
import type { DesktopReader } from "./api.ts";

/** Element detected by the agent or vision: id and box always present (the others filtered by `boxOnScreen`). */
export interface StudioElement extends UiElement {
  id: string | number;
  box: [number, number, number, number];
}

export interface StudioAudit {
  interactive: number;
  unnamed: number;
  rows: Array<{
    id: string | number;
    role: string;
    missing: string;
    volatile: boolean;
    path: string;
    near: string;
    box: number[] | undefined;
  }>;
}

export interface StudioTreeRow {
  el: StudioElement;
  depth: number;
  hasChildren: boolean;
  collapsed: boolean;
}

export interface StudioFrame {
  imageUrl: string;
  boxes: StudioElement[];
  imgW: number;
  imgH: number;
  target: string;
  ts: number;
  sig?: string;
  treeCapped?: boolean;
  treeNodes?: number;
}

export interface StudioTarget {
  name: string;
  default?: boolean;
  os?: string;
  [storageKey: string]: unknown;
}

export interface StudioMonitor {
  index: number;
  label?: string;
  width?: number;
  height?: number;
  left?: number;
  top?: number;
}

/** Image received from the server (snake_case fields of the `annotation_frame` event or of the capture response). */
export interface FrameEvent {
  image_url?: string;
  imageUrl?: string;
  boxes?: StudioElement[];
  img_w?: number;
  imgW?: number;
  img_h?: number;
  imgH?: number;
  target?: string;
  sig?: string;
  tree_capped?: boolean;
  tree_nodes?: number;
  ts?: number;
  [storageKey: string]: unknown;
}

export interface StudioMenuContext {
  showToast?: (message: string, type?: string) => void;
  fetchAuth: (url: string, init?: RequestInit, soft?: boolean) => Promise<Response | null>;
  readJson?: DesktopReader;
}

export interface StudioMenuRefs {
  currentView: Ref<string>;
}

const TREE_W_DEFAULT = 300;
const TREE_W_MIN = 220;
const TREE_W_MAX = 560;
const ZOOM_MAX = 8;
const ROLE_ICONS: Readonly<Record<string, string>> = {
  window: "ph-app-window",
  dialog: "ph-app-window",
  frame: "ph-app-window",
  button: "ph-cursor-click",
  textbox: "ph-text-t",
  edit: "ph-text-t",
  checkbox: "ph-check-square",
  radio: "ph-circle",
  tab: "ph-browser",
  menuitem: "ph-list",
  menu: "ph-list",
  link: "ph-link",
  listitem: "ph-list-bullets",
  list: "ph-list-bullets",
  combobox: "ph-caret-down",
  // eslint-disable-next-line elpis/no-ui-literal -- icon class, not interface text
  text: "ph-text-aa",
  image: "ph-image",
  icon: "ph-image",
  pane: "ph-square",
  group: "ph-square",
  toolbar: "ph-square",
  document: "ph-square",
};

function readStorage(storageKey: string): string | null {
  try {
    return localStorage.getItem(storageKey);
  } catch {
    return null;
  }
}
function writeStorage(storageKey: string, stored: string): void {
  try {
    localStorage.setItem(storageKey, stored);
  } catch {
    /* private or full storage */
  }
}

function emptyFrame(): StudioFrame {
  return { imageUrl: "", boxes: [], imgW: 0, imgH: 0, target: "", ts: 0 };
}

const QUALITY_LABELS = {
  uia: "studio:quality.uia",
  nom: "studio:quality.name",
  chemin: "studio:quality.path",
  vision: "studio:quality.vision",
  coords: "studio:quality.coords",
} as const satisfies Record<string, TextKey>;

const surface = (el: UiElement | null | undefined): number => {
  const b = el && el.box;
  return b && b.length >= 4
    ? Math.max(0, (b[2] ?? 0) - (b[0] ?? 0)) * Math.max(0, (b[3] ?? 0) - (b[1] ?? 0))
    : 0;
};

const jsonOrEmpty = async (r: Response | null): Promise<Record<string, unknown>> =>
  r ? ((await r.json().catch(() => ({}))) as Record<string, unknown>) : {};

const DRAG_END_EVENTS = ["pointerup", "pointercancel", "lostpointercapture"] as const;

/** Drag of a width handle: horizontal gap applied once per frame, end on release or pointer loss. */
export function dragHandle(ev: PointerEvent, apply: (delta: number) => void, finish: () => void): void {
  if (!ev || ev.button) return;
  const el = ev.currentTarget as HTMLElement;
  const startX = ev.clientX;
  const position = perFrame((x) => apply(startX - x));
  const onMove = (e: PointerEvent): void => position.push(e.clientX);
  const onRelease = (): void => {
    el.removeEventListener("pointermove", onMove);
    for (const ev of DRAG_END_EVENTS) el.removeEventListener(ev, onRelease);
    position.flush();
    finish();
  };
  try {
    el.setPointerCapture(ev.pointerId);
  } catch {
    /* old browser */
  }
  el.addEventListener("pointermove", onMove);
  for (const ev of DRAG_END_EVENTS) el.addEventListener(ev, onRelease);
  ev.preventDefault();
}

export function createStudioMenu(refs: StudioMenuRefs, ctx: StudioMenuContext) {
  const { currentView } = refs;
  const { fetchAuth } = ctx;
  const readJson: DesktopReader = ctx.readJson ?? ((r) => jsonOrEmpty(r));
  const toast = (m: string, type?: string): void => ctx.showToast?.(m, type);

  /** Frame always replaced whole: shallow reference, its boxes do not go through the reactivity proxies. */
  const studioFrame = shallowRef<StudioFrame>(emptyFrame());
  const studioTargets = ref<StudioTarget[]>([]);
  const selectedTarget = ref("");
  const studioPrompt = ref("");
  const studioLive = ref(false);
  const studioCapturing = ref(false);
  const studioReading = ref(false);
  const studioText = ref<{ text: string; region: string } | null>(null);
  const studioRaw = ref(true);
  const studioError = ref("");
  const hoveredElementId = ref<string | number | null>(null);
  const desktopActiveTarget = ref("");
  const studioSettingsOpen = ref(false);
  const studioActionsOpen = ref(false);
  const studioMonitors = ref<StudioMonitor[]>([]);
  const studioMonitor = ref(1);

  let lastBlob = "";
  let liveTimer: ReturnType<typeof setTimeout> | null = null;
  let activeLoaded = false;
  let frameSeq = 0;

  const studioElements = computed<StudioElement[]>(() => {
    const f = studioFrame.value;
    const W = Number(f.imgW || 0);
    const H = Number(f.imgH || 0);
    return (f.boxes || []).filter((b) => b && boxOnScreen(b.box, W, H));
  });
  /** Index of the frame's tree, shared by the inspector (each hover) and the audit. */
  const indexStudio = computed(() => indexElements(studioElements.value));

  /** A large frame (window, container) covers the screen: never drawn permanently, only on hover. */
  function isContainerBox(el: UiElement): boolean {
    const f = studioFrame.value;
    const frameArea = f && f.imgW && f.imgH ? f.imgW * f.imgH : 0;
    return frameArea ? surface(el) / frameArea >= 0.5 : false;
  }

  const studioLayersOpen = ref(false);
  const studioLayersOn = ref<Record<string, boolean>>({});
  const studioDepthMax = ref(0);
  const layerInfo = computed(() => elementLayers(studioElements.value));
  const studioLayers = computed(() => layerInfo.value.layers || []);
  const studioLayerActive = computed(
    () =>
      Object.keys(studioLayersOn.value).some((k) => studioLayersOn.value[k]) ||
      Number(studioDepthMax.value) > 0,
  );
  const studioLayerFiltered = computed<StudioElement[]>(() => {
    if (!studioLayerActive.value) return studioElements.value;
    return filterByLayers(
      studioElements.value,
      studioLayersOn.value,
      studioDepthMax.value,
      layerInfo.value.layerOf,
    ) as StudioElement[];
  });
  function toggleStudioLayers(): void {
    studioLayersOpen.value = !studioLayersOpen.value;
  }
  function isLayerOn(index: number): boolean {
    const on = studioLayersOn.value;
    return !Object.keys(on).some((k) => on[k]) || !!on[index];
  }
  function toggleLayer(index: number): void {
    const on: Record<string, boolean> = Object.assign({}, studioLayersOn.value);
    const any = Object.keys(on).some((k) => on[k]);
    if (!any) {
      for (const l of studioLayers.value) on[l.index] = l.index !== index;
    } else if (on[index]) delete on[index];
    else on[index] = true;
    if (studioLayers.value.every((l) => on[l.index])) studioLayersOn.value = {};
    else studioLayersOn.value = on;
  }
  function soloLayer(index: number): void {
    studioLayersOn.value = { [index]: true };
  }
  function showAllLayers(): void {
    studioLayersOn.value = {};
    studioDepthMax.value = 0;
  }
  function setDepthMax(n: unknown): void {
    studioDepthMax.value = Number(n) || 0;
  }
  function layerLabel(l: { index: number; label?: string }): string {
    const ordinal = layerOrdinal(l.index);
    return ordinal + (l.label && l.label !== ordinal ? ` — ${l.label}` : "");
  }

  /** Large frames at the back, small elements on top: a click always targets the most specific element. */
  const studioOverlayElements = computed(() =>
    studioLayerFiltered.value.slice().sort((a, b) => surface(b) - surface(a)),
  );

  function studioHitTest(point: readonly number[]): UiElement | null {
    return deepestAt(studioOverlayElements.value, point);
  }
  function elementName(el: UiElement | null | undefined): string {
    return realName(el);
  }
  function elementDisplay(el: UiElement | null | undefined): string {
    if (!el) return "";
    const displayName = elementName(el);
    if (displayName) return displayName;
    return t("studio:element.unnamed", { role: el.role || t("studio:element.default_role") });
  }

  const selectedElementId = ref<string | number>("");
  const studioLastHoverId = ref<string | number>("");
  const studioInspectOpen = ref(false);
  const studioInspectEl = computed<StudioElement | null>(() => {
    const pool = studioElements.value;
    const pick = (id: string | number | null | undefined): StudioElement | null =>
      (id ? pool.find((e) => e && e.id === id) : null) || null;
    return (
      pick(hoveredElementId.value) ||
      pick(selectedElementId.value) ||
      pick(hoveredElementId.value || studioLastHoverId.value)
    );
  });
  const studioInspectInfo = computed(() => {
    const el = studioInspectEl.value;
    if (!el) return null;
    const pool = studioElements.value;
    const crumbs = elementAncestors(pool, el, indexStudio.value) as StudioElement[];
    const anchor = anchorFromElement(el, pool, indexStudio.value);
    const quality = anchorQuality(anchor);
    const target = targetKwargs(anchor);
    const info = { el, crumbs, anchor, quality, target, path: anchor.path || "" };
    return info;
  });
  const studioInspectRows = computed(() => {
    const info = studioInspectInfo.value;
    if (!info) return [];
    const el = info.el;
    const rows: Array<{ k: string; v: string }> = [];
    const put = (k: string, v: unknown): void => {
      if (v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && !v.length)) {
        rows.push({ k, v: Array.isArray(v) ? v.join(", ") : String(v) });
      }
    };
    put(t("studio:inspect.role"), el.role);
    put(t("studio:inspect.name"), elementName(el));
    put(t("studio:inspect.auto_id"), el.auto_id);
    put(t("studio:inspect.class"), el["class_name"]);
    put(t("studio:inspect.path"), info.path);
    put(t("studio:inspect.box"), el.box);
    put(t("studio:inspect.center"), el.center);
    put(t("studio:inspect.states"), el.states);
    put(t("studio:inspect.patterns"), el.patterns);
    put(t("studio:inspect.value"), el["value"]);
    put(t("studio:inspect.depth"), el.depth);
    put(t("studio:inspect.source"), el.source);
    put(t("studio:inspect.id"), el.id);
    return rows;
  });
  function qualityLabel(q: string): string {
    const key = (QUALITY_LABELS as Record<string, TextKey>)[q];
    return key ? t(key) : "—";
  }
  function qualityClass(q: string): string {
    return (
      (
        {
          uia: "bg-emerald-100 text-emerald-700",
          nom: "bg-blue-100 text-blue-700",
          chemin: "bg-amber-100 text-amber-700",
          vision: "bg-violet-100 text-violet-700",
          coords: "bg-red-100 text-red-700",
        } as Record<string, string>
      )[q] || "bg-slate-100 text-slate-500"
    );
  }

  const studioAuditOpen = ref(false);
  /** Full rows (paths, neighbours) read only by the open panel and the export; the button reads the counts. */
  const studioAudit = computed(
    () => a11yAudit(studioElements.value, indexStudio.value) as unknown as StudioAudit,
  );
  const studioAuditResume = computed(() => a11yAuditResume(studioElements.value));
  function toggleStudioAudit(): void {
    studioAuditOpen.value = !studioAuditOpen.value;
  }

  const studioTreeDock = ref(
    readStorage("studioTreeDock") === null ? true : readStorage("studioTreeDock") === "1",
  );
  const studioExpert = ref(readStorage("studioExpert") === "1");
  function setStudioExpert(enabled: boolean): void {
    studioExpert.value = enabled;
    writeStorage("studioExpert", enabled ? "1" : "0");
  }
  const studioTreeWidth = ref(
    (() => {
      const v = Number(readStorage("studioTreeWidth"));
      return isFinite(v) && v >= TREE_W_MIN ? Math.min(TREE_W_MAX, v) : TREE_W_DEFAULT;
    })(),
  );
  const rememberDock = (): void => writeStorage("studioTreeDock", studioTreeDock.value ? "1" : "0");
  function toggleStudioTreeDock(): void {
    studioTreeDock.value = !studioTreeDock.value;
    rememberDock();
  }
  function openStudioTreeDock(): void {
    if (!studioTreeDock.value) {
      studioTreeDock.value = true;
      rememberDock();
    }
  }
  function studioTreeDockReset(): void {
    studioTreeWidth.value = TREE_W_DEFAULT;
    writeStorage("studioTreeWidth", String(TREE_W_DEFAULT));
  }
  /** Handle on the left edge: dragging left widens the tree (the scene shrinks). */
  function studioTreeDockDragStart(ev: PointerEvent): void {
    const startW = studioTreeWidth.value;
    dragHandle(
      ev,
      (delta) =>
        (studioTreeWidth.value = Math.round(Math.max(TREE_W_MIN, Math.min(TREE_W_MAX, startW + delta)))),
      () => writeStorage("studioTreeWidth", String(studioTreeWidth.value)),
    );
  }
  function exportStudioAudit(): void {
    try {
      const csv = a11yAuditCsv(studioAudit.value);
      const blob = new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `audit-accessibilite-${studioFrame.value.target || "cible"}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      toast(t("studio:toast.export_failed"), "error");
    }
  }
  async function copyStudioTarget(): Promise<void> {
    const info = studioInspectInfo.value;
    if (!info || !info.target) return;
    try {
      await navigator.clipboard.writeText(info.target);
      toast(t("studio:toast.target_copied"));
    } catch {
      toast(t("studio:toast.copy_failed"), "error");
    }
  }

  async function loadStudioTargets(): Promise<void> {
    try {
      const r = await fetchAuth("/api/desktop/targets");
      if (!r || !r.ok) {
        studioTargets.value = [];
        return;
      }
      const data = (await readJson(r, "targets")) as { targets?: StudioTarget[] };
      studioTargets.value = Array.isArray(data.targets) ? data.targets : [];
    } catch {
      studioTargets.value = [];
    }
    if (!selectedTarget.value && studioTargets.value.length) {
      const def = studioTargets.value.find((tg) => tg.default) || studioTargets.value[0];
      selectedTarget.value = def ? def.name : "";
    }
  }

  async function ensureDesktopTargets(): Promise<void> {
    if (!studioTargets.value.length) await loadStudioTargets();
    if (!activeLoaded) {
      activeLoaded = true;
      try {
        const r = await fetchAuth("/api/desktop/active-target");
        const d = r && r.ok ? await readJson(r, "activeTarget") : {};
        desktopActiveTarget.value = String(d["target"] || "");
      } catch {
        desktopActiveTarget.value = "";
      }
    }
  }
  async function setDesktopActiveTarget(name: string): Promise<void> {
    desktopActiveTarget.value = name || "";
    try {
      await fetchAuth("/api/desktop/active-target", {
        method: "POST",
        body: JSON.stringify({ target: name || "" }),
      });
      toast(name ? t("studio:toast.target_active", { name }) : t("studio:toast.target_default"));
    } catch {
      toast(t("studio:toast.target_change_failed"), "error");
    }
  }

  function openStudio(): void {
    currentView.value = "studio";
    void loadStudioTargets();
  }

  /** Leaving revokes the capture (blob): the target machine's screen does not stay alive in the heap. */
  function closeStudio(): void {
    currentView.value = "chat";
    if (liveTimer) {
      clearTimeout(liveTimer);
      liveTimer = null;
    }
    activeLoaded = false;
    frameSeq++;
    clearStudio();
  }

  function selectTarget(name: string): void {
    selectedTarget.value = name;
  }
  function highlightElement(id: string | number | null): void {
    hoveredElementId.value = id;
    if (id) studioLastHoverId.value = id;
  }
  function clearHighlight(): void {
    hoveredElementId.value = null;
  }
  function setStudioText(text: string, region: string): void {
    studioText.value = { text: text || "", region: region || "" };
  }

  function clearStudio(): void {
    if (lastBlob) {
      try {
        URL.revokeObjectURL(lastBlob);
      } catch {
        /* URL already revoked */
      }
      lastBlob = "";
    }
    studioFrame.value = emptyFrame();
    studioError.value = "";
    studioText.value = null;
    hoveredElementId.value = null;
    studioLastHoverId.value = "";
    selectedElementId.value = "";
    studioLive.value = false;
    if (liveTimer) {
      clearTimeout(liveTimer);
      liveTimer = null;
    }
  }

  /** Single entry point for images (live and manual); only the last request writes (sequence token); also when Studio is closed, the server purging its frames after 15 min. */
  async function applyFrame(frame: FrameEvent | null | undefined): Promise<void> {
    if (!frame) return;
    const mySeq = ++frameSeq;
    const url = frame.image_url || frame.imageUrl || "";
    let blobUrl = "";
    let natW = 0;
    let natH = 0;
    if (url) {
      try {
        const r = await fetchAuth(url);
        if (r && r.ok) {
          const blob = await r.blob();
          blobUrl = URL.createObjectURL(blob);
          // Dimensions read from the image when the server does not give them: without them the viewBox falls to "0 0 1 1".
          if (!Number(frame.img_w || frame.imgW) || !Number(frame.img_h || frame.imgH)) {
            try {
              const bmp = await createImageBitmap(blob);
              natW = bmp.width;
              natH = bmp.height;
              if (bmp.close) bmp.close();
            } catch {
              /* fallback: onStageImgLoad */
            }
          }
        }
      } catch {
        /* the boxes stay even if the image fails */
      }
    }
    if (mySeq !== frameSeq) {
      if (blobUrl) {
        try {
          URL.revokeObjectURL(blobUrl);
        } catch {
          /* URL already revoked */
        }
      }
      return;
    }
    if (lastBlob) {
      try {
        URL.revokeObjectURL(lastBlob);
      } catch {
        /* URL already revoked */
      }
    }
    lastBlob = blobUrl;
    const boxes = Array.isArray(frame.boxes) ? frame.boxes : [];
    for (const b of boxes) if (b && typeof b === "object") markRaw(b);
    studioFrame.value = {
      imageUrl: blobUrl,
      boxes,
      imgW: Number(frame.img_w || frame.imgW || 0) || natW || 0,
      imgH: Number(frame.img_h || frame.imgH || 0) || natH || 0,
      target: frame.target || selectedTarget.value || "",
      sig: frame.sig || "",
      treeCapped: !!frame.tree_capped,
      treeNodes: Number(frame.tree_nodes || 0),
      ts: frame.ts || Date.now(),
    };
    if (frame.target && !selectedTarget.value) selectedTarget.value = frame.target;
    studioLive.value = true;
    if (liveTimer) clearTimeout(liveTimer);
    liveTimer = setTimeout(() => {
      studioLive.value = false;
    }, 2500);
  }

  async function captureAndAnnotate(): Promise<void> {
    if (studioCapturing.value) return;
    if (!selectedTarget.value) {
      toast(t("studio:toast.pick_target"), "error");
      return;
    }
    studioCapturing.value = true;
    studioError.value = "";
    try {
      const r = await fetchAuth("/api/desktop/capture", {
        method: "POST",
        body: JSON.stringify({
          target: selectedTarget.value,
          prompt: (studioPrompt.value || "").trim(),
          raw: studioRaw.value,
        }),
      });
      const data = (await readJson(r, "capture")) as FrameEvent & {
        message?: string;
        error?: string;
        ok?: boolean;
        note?: string;
      };
      if (!r || !r.ok || data.ok === false) {
        studioError.value = data.message || data.error || t("studio:toast.capture_failed");
        toast(studioError.value, "error");
      } else {
        await applyFrame(data);
        if (data.note) {
          const level = String(data.note).startsWith("annotation vision KO") ? "warning" : "info";
          toast(data.note, level);
        }
      }
    } catch (e) {
      studioError.value = String(e instanceof Error ? e.message : e);
      toast(t("studio:toast.capture_failed"), "error");
    } finally {
      studioCapturing.value = false;
    }
  }

  async function loadMonitors(): Promise<void> {
    if (!selectedTarget.value) {
      studioMonitors.value = [];
      return;
    }
    try {
      const r = await fetchAuth(
        `/api/desktop/monitors?target=${encodeURIComponent(selectedTarget.value)}`,
        {},
        true,
      );
      const d = r && r.ok ? await readJson(r, "screens") : {};
      studioMonitors.value = Array.isArray(d["monitors"]) ? (d["monitors"] as StudioMonitor[]) : [];
      if (typeof d["selected"] === "number") studioMonitor.value = d["selected"];
    } catch {
      studioMonitors.value = [];
    }
  }
  function toggleStudioSettings(): void {
    studioSettingsOpen.value = !studioSettingsOpen.value;
    if (studioSettingsOpen.value) void loadMonitors();
  }
  function toggleStudioActions(): void {
    studioActionsOpen.value = !studioActionsOpen.value;
  }
  function studioActionRead(): void {
    studioActionsOpen.value = false;
    void readText();
  }
  function studioActionClear(): void {
    studioActionsOpen.value = false;
    clearStudio();
  }
  async function selectMonitor(idx: number): Promise<void> {
    if (!selectedTarget.value) {
      toast(t("studio:toast.pick_target"), "error");
      return;
    }
    try {
      const r = await fetchAuth("/api/desktop/select-monitor", {
        method: "POST",
        body: JSON.stringify({ target: selectedTarget.value, monitor: idx }),
      });
      const d = await readJson(r, "screenChoice");
      if (!r || !r.ok || d["ok"] === false) {
        toast(String(d["error"] || t("studio:toast.screen_pick_failed")), "error");
        return;
      }
      studioMonitor.value = typeof d["selected"] === "number" ? d["selected"] : idx;
      toast(t("studio:toast.screen_selected"));
      if (studioFrame.value.imageUrl) void captureAndAnnotate();
    } catch {
      toast(t("studio:toast.screen_pick_failed"), "error");
    }
  }

  /** OCR: reads the target's visible text (what the accessibility tree does not expose); the bar's query targets an area. */
  async function readText(): Promise<void> {
    if (studioReading.value) return;
    if (!selectedTarget.value) {
      toast(t("studio:toast.pick_target"), "error");
      return;
    }
    studioReading.value = true;
    studioError.value = "";
    try {
      const r = await fetchAuth("/api/desktop/read", {
        method: "POST",
        body: JSON.stringify({ target: selectedTarget.value, query: (studioPrompt.value || "").trim() }),
      });
      const data = await readJson(r, "read");
      if (!r || !r.ok || data["ok"] === false) {
        studioError.value = String(data["message"] || data["error"] || t("studio:toast.read_failed"));
        toast(studioError.value, "error");
      } else {
        studioText.value = {
          text: String(data["text"] || t("studio:chat.no_text")),
          region: String(data["region"] || ""),
        };
      }
    } catch (e) {
      studioError.value = String(e instanceof Error ? e.message : e);
      toast(t("studio:toast.read_failed"), "error");
    } finally {
      studioReading.value = false;
    }
  }

  function onStageImgLoad(ev: Event): void {
    const img = ev && (ev.target as SVGImageElement | HTMLImageElement | null);
    if (!img) return;
    measureStage((img as SVGImageElement).ownerSVGElement || null);
    if (!studioFrame.value.imgW || !studioFrame.value.imgH) {
      const i = img as unknown as { naturalWidth?: number; naturalHeight?: number };
      studioFrame.value = {
        ...studioFrame.value,
        imgW: i.naturalWidth || studioFrame.value.imgW,
        imgH: i.naturalHeight || studioFrame.value.imgH,
      };
    }
  }

  function fmtConfidence(c: unknown): string {
    const n = Number(c || 0);
    return n > 0 ? `${Math.round(n * 100)}%` : "—";
  }

  const studioZoom = ref<"fit" | number>("fit");
  const studioPan = ref({ x: 0, y: 0 });
  const studioStage = ref({ w: 0, h: 0 });
  let elementScene: Element | null = null;

  /** Measures the frame on screen; the object is only replaced when the size changes (each new object re-renders the overlay). */
  function measureStage(el?: Element | null): void {
    if (el) elementScene = el;
    if (!elementScene) return;
    const r = elementScene.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const cur = studioStage.value;
    if (cur && cur.w === r.width && cur.h === r.height) return;
    studioStage.value = { w: r.width, h: r.height };
  }
  if (typeof window !== "undefined") {
    let resizeQueued = false;
    const onResize = (): void => {
      if (resizeQueued || currentView.value !== "studio") return;
      resizeQueued = true;
      requestAnimationFrame(() => {
        resizeQueued = false;
        measureStage();
      });
    };
    window.addEventListener("resize", onResize);
    if (getCurrentScope() !== undefined) onScopeDispose(() => window.removeEventListener("resize", onResize));
  }

  const studioFitScale = computed(() => {
    const f = studioFrame.value;
    const s = studioStage.value;
    if (!f.imgW || !f.imgH || !s.w || !s.h) return 1;
    return Math.min(s.w / f.imgW, s.h / f.imgH);
  });
  const studioScale = computed(() =>
    studioZoom.value === "fit"
      ? studioFitScale.value
      : Math.max(studioFitScale.value, Number(studioZoom.value) || 1),
  );
  /** The viewBox IS the window on the image: every click must go through the SVG matrix, not through a scale computed by hand. */
  const studioViewBox = computed(() => {
    const f = studioFrame.value;
    const W = f.imgW || 1;
    const H = f.imgH || 1;
    if (studioZoom.value === "fit") return `0 0 ${W} ${H}`;
    const st = studioStage.value;
    const sc = studioScale.value;
    const vw = Math.min(W, (st.w || W) / sc);
    const vh = Math.min(H, (st.h || H) / sc);
    const x = Math.max(0, Math.min(W - vw, studioPan.value.x));
    const y = Math.max(0, Math.min(H - vh, studioPan.value.y));
    return `${x} ${y} ${vw} ${vh}`;
  });
  function viewRect(): { x: number; y: number; w: number; h: number } {
    const parts = String(studioViewBox.value).split(/\s+/).map(Number);
    const rect = { x: parts[0] || 0, y: parts[1] || 0, w: parts[2] || 1, h: parts[3] || 1 };
    return rect;
  }
  /** Zooms keeping the aimed point still. */
  function setStudioZoom(next: "fit" | number, anchorArg?: readonly number[] | null): void {
    const f = studioFrame.value;
    const floor = studioFitScale.value;
    const zoomTarget = next === "fit" ? "fit" : Math.max(floor, Math.min(ZOOM_MAX, Number(next) || 1));
    if (zoomTarget === "fit") {
      studioZoom.value = "fit";
      studioPan.value = { x: 0, y: 0 };
      return;
    }
    const before = viewRect();
    const st = studioStage.value;
    const ax = anchorArg ? (anchorArg[0] ?? 0) : before.x + before.w / 2;
    const ay = anchorArg ? (anchorArg[1] ?? 0) : before.y + before.h / 2;
    const u = before.w ? (ax - before.x) / before.w : 0.5;
    const v = before.h ? (ay - before.y) / before.h : 0.5;
    const vw = Math.min(f.imgW || 1, (st.w || 1) / zoomTarget);
    const vh = Math.min(f.imgH || 1, (st.h || 1) / zoomTarget);
    studioZoom.value = zoomTarget;
    studioPan.value = { x: ax - u * vw, y: ay - v * vh };
  }
  function zoomStudio(factor: number, anchorArg?: readonly number[] | null): void {
    setStudioZoom(
      (studioZoom.value === "fit" ? studioFitScale.value : studioScale.value) * factor,
      anchorArg,
    );
  }
  function panStudio(dx: number, dy: number): void {
    if (studioZoom.value === "fit") return;
    const view = viewRect();
    studioPan.value = { x: view.x + dx, y: view.y + dy };
  }

  const studioFilter = ref("");
  const treeCollapsed = ref<Record<string, boolean>>({});
  const studioTreeRows = computed(
    () =>
      elementTreeRows(studioLayerFiltered.value, treeCollapsed.value, studioFilter.value) as StudioTreeRow[],
  );
  const selectedElement = computed(
    () => studioElements.value.find((e) => e && e.id === selectedElementId.value) || null,
  );

  function toggleTreeCollapse(id: string | number): void {
    const c = Object.assign({}, treeCollapsed.value);
    if (c[id]) delete c[id];
    else c[id] = true;
    treeCollapsed.value = c;
  }
  function expandAllTree(): void {
    treeCollapsed.value = {};
  }
  function collapseAllTree(): void {
    const pool = studioElements.value;
    const c: Record<string, boolean> = {};
    for (let i = 0; i < pool.length; i++) {
      const nextDepth = Number((pool[i + 1] || {}).depth);
      const cur = pool[i];
      if (cur && !isNaN(nextDepth) && nextDepth > Number(cur.depth || 0)) c[String(cur.id)] = true;
    }
    treeCollapsed.value = c;
  }
  function selectStudioElement(id: string | number, reveal?: boolean): void {
    if (reveal === true) selectedElementId.value = id;
    else selectedElementId.value = selectedElementId.value === id ? "" : id;
    if (!selectedElementId.value) return;
    revealInTree(selectedElementId.value);
  }
  function revealInTree(id: string | number): void {
    openStudioTreeDock();
    const pool = studioElements.value;
    const el = pool.find((e) => e && e.id === id);
    if (!el) return;
    const ancestors = elementAncestors(pool, el, indexStudio.value);
    if (ancestors.some((a) => treeCollapsed.value[String(a.id)])) {
      const c = Object.assign({}, treeCollapsed.value);
      for (const a of ancestors) delete c[String(a.id)];
      treeCollapsed.value = c;
    }
    void nextTick(() => {
      try {
        const row = document.querySelector(
          `.elpis-studio-page [data-el-id="${String(id).replace(/"/g, "")}"]`,
        );
        if (row && row.scrollIntoView) row.scrollIntoView({ block: "nearest" });
      } catch {
        /* out of DOM */
      }
    });
  }
  function roleIcon(role: unknown): string {
    return ROLE_ICONS[String(role || "").toLowerCase()] || "ph-dot-outline";
  }

  return {
    studioFrame,
    studioElements,
    studioOverlayElements,
    studioTargets,
    selectedTarget,
    studioPrompt,
    studioText,
    studioRaw,
    studioLive,
    studioCapturing,
    studioReading,
    studioError,
    hoveredElementId,
    desktopActiveTarget,
    studioSettingsOpen,
    studioMonitors,
    studioMonitor,
    toggleStudioSettings,
    loadMonitors,
    selectMonitor,
    studioActionsOpen,
    toggleStudioActions,
    studioActionRead,
    studioActionClear,
    studioFilter,
    treeCollapsed,
    selectedElementId,
    studioTreeRows,
    selectedElement,
    toggleTreeCollapse,
    expandAllTree,
    collapseAllTree,
    selectStudioElement,
    revealInTree,
    roleIcon,
    studioTreeDock,
    studioExpert,
    setStudioExpert,
    studioTreeWidth,
    toggleStudioTreeDock,
    openStudioTreeDock,
    studioTreeDockReset,
    studioTreeDockDragStart,
    studioAuditOpen,
    studioAudit,
    studioAuditResume,
    toggleStudioAudit,
    exportStudioAudit,
    studioHitTest,
    elementName,
    elementDisplay,
    studioLastHoverId,
    studioInspectOpen,
    studioInspectEl,
    studioInspectInfo,
    studioInspectRows,
    qualityLabel,
    qualityClass,
    copyStudioTarget,
    openStudio,
    closeStudio,
    loadStudioTargets,
    captureAndAnnotate,
    applyFrame,
    clearStudio,
    readText,
    ensureDesktopTargets,
    setDesktopActiveTarget,
    setStudioText,
    selectTarget,
    highlightElement,
    clearHighlight,
    onStageImgLoad,
    studioLayersOpen,
    studioLayersOn,
    studioDepthMax,
    studioLayers,
    studioLayerActive,
    studioLayerFiltered,
    toggleStudioLayers,
    isLayerOn,
    toggleLayer,
    soloLayer,
    showAllLayers,
    setDepthMax,
    layerLabel,
    fmtConfidence,
    isContainerBox,
    studioZoom,
    studioPan,
    studioStage,
    studioViewBox,
    studioScale,
    studioFitScale,
    measureStage,
    setStudioZoom,
    zoomStudio,
    panStudio,
  };
}

export type StudioMenuSurface = ReturnType<typeof createStudioMenu>;
