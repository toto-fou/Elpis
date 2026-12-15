// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/split-view.ts — split view (two editors, web preview or Markdown/SVG render on the right, divider), live Markdown/SVG preview and image viewer (zoom). */
import { formatNumber } from "../../platform/format";
import { t } from "../../platform/i18n";
import { log } from "../../platform/log";
import { computed, nextTick, ref, watch } from "vue";

import { purifySvg } from "../chat/render/instance";
import type { EditorContext, EditorState } from "./state";
import type { EditorLinks, EditorServices } from "./links";
import { perFrame, trackDrag } from "./resize";

/** Placeholder drawn when the SVG is empty or refused by the sanitizer, in the interface language. */
const svgInvalid = (): string =>
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 60">' +
  '<text x="10" y="35" fill="#ef4444" font-family="monospace" font-size="12">' +
  t("editor:viewer.svg_invalid").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;") +
  "</text></svg>";

/** Kind of render next to the code: 'md', 'svg' or ''. */
export function renderKind(path: string | null | undefined): "md" | "svg" | "" {
  const p = (path || "").toLowerCase();
  if (/\.(md|mdx|markdown)$/.test(p)) return "md";
  if (p.endsWith(".svg")) return "svg";
  return "";
}

export function setupEditorSplit(e: EditorState, s: EditorServices, l: EditorLinks, ctx: EditorContext) {
  const {
    monacoRef,
    splitView,
    splitTabPath,
    splitMode,
    activePane,
    activeTabPath,
    openTabs,
    showEditorMore,
  } = e;
  const { models, vis } = s;
  const modelOk = (p: string | null | undefined): boolean => !!p && s.registry.ok(p);
  // Showing a model creates the right pane if needed; removing it does not create it.
  const setRightModel = (p: string | null): void => {
    try {
      const m = p ? models[p] : undefined;
      (m ? l.rightEditor() : monacoRef.instance2)?.setModel(m ?? null);
    } catch (err) {
      log.debug("[editor] split model not set:", err);
    }
  };

  /** File of the right pane (a viewer stays on the left). */
  function setSplitFile(path: string): void {
    if (!path) return;
    if (vis.officeIsViewerPath(path)) {
      ctx.showToast(t("editor:area.preview_in_left"), "info");
      return;
    }
    splitTabPath.value = path;
    if (!modelOk(path)) {
      void l.openFile(path);
      return;
    }
    setRightModel(path);
    activePane.value = "right";
    void nextTick(() => {
      l.robustLayout();
      try {
        monacoRef.instance2?.focus();
      } catch (err) {
        log.debug("[editor] split focus skipped:", err);
      }
    });
  }

  function enterSplit(): void {
    if (!activeTabPath.value) return;
    splitView.value = true;
    splitMode.value = "code";
    // On the right by default: another tab, else the same file.
    if (
      !splitTabPath.value ||
      !openTabs.value.find((t) => t.path === splitTabPath.value) ||
      vis.officeIsViewerPath(splitTabPath.value)
    ) {
      const other = openTabs.value.find(
        (t) => t.path !== activeTabPath.value && !vis.officeIsViewerPath(t.path),
      );
      splitTabPath.value = other
        ? other.path
        : vis.officeIsViewerPath(activeTabPath.value)
          ? null
          : activeTabPath.value;
    }
    void nextTick(() => {
      l.rightEditor();
      if (modelOk(splitTabPath.value)) setRightModel(splitTabPath.value);
      activePane.value = "right";
      l.robustLayout();
    });
  }

  function exitSplit(): void {
    splitView.value = false;
    splitMode.value = "code";
    s.preview.previewLive.value = false;
    s.preview._cancelPreviewLive();
    activePane.value = "left";
    setRightModel(null);
    void nextTick(() => l.robustLayout());
  }

  function toggleSplit(): void {
    if (splitView.value && splitMode.value === "preview") {
      enterSplit();
      return;
    }
    if (splitView.value) exitSplit();
    else enterSplit();
  }

  /** Right pane = web render of the page, next to its code. */
  function enterSplitPreview(): void {
    splitView.value = true;
    splitMode.value = "preview";
    activePane.value = "left";
    const p = activeTabPath.value || "";
    if (p.toLowerCase().endsWith(".html")) s.preview.previewPath.value = p;
    setRightModel(null);
    void nextTick(() => {
      l.robustLayout();
    });
  }

  function toggleSplitPreview(): void {
    if (splitView.value && splitMode.value === "preview") exitSplit();
    else enterSplitPreview();
  }

  /** Tab click: opens in the focused pane. */
  function onTabActivate(path: string): void {
    if (splitView.value && activePane.value === "right") {
      if (vis.officeIsViewerPath(path)) {
        activePane.value = "left";
        void l.switchTab(path);
        return;
      }
      setSplitFile(path);
    } else void l.switchTab(path);
  }

  function openInSplit(path: string): void {
    l.closeTabCtxMenu();
    if (!path || vis.officeIsViewerPath(path)) return;
    splitView.value = true;
    splitMode.value = "code";
    void nextTick(() => setSplitFile(path));
  }

  let endSplitDrag: (() => void) | null = null;
  /** Divider between the two panes: left width in %, bounded to 15–85, set once per frame; the size observer re-lays out Monaco. */
  function splitResizeStart(ev: MouseEvent | TouchEvent): void {
    ev.preventDefault();
    const row = (ev.currentTarget as HTMLElement | null)?.parentElement;
    if (!row) return;
    const box = row.getBoundingClientRect();
    const part = perFrame((x) => {
      e.splitRatio.value = Math.max(15, Math.min(85, ((x - box.left) / box.width) * 100));
    });
    const move = (m: Event): void => {
      part.push("touches" in m ? ((m as TouchEvent).touches[0]?.clientX ?? 0) : (m as MouseEvent).clientX);
    };
    const finish = (): void => {
      if (!endSplitDrag) return;
      endSplitDrag();
      endSplitDrag = null;
      part.flush();
    };
    endSplitDrag?.();
    endSplitDrag = trackDrag(move, finish);
  }

  // Markdown / SVG preview next to the code, refreshed while typing (200 ms).
  const renderPaneKind = ref<"md" | "svg" | "">("");
  const renderPaneSource = ref("");
  let renderTimer: ReturnType<typeof setTimeout> | undefined;
  function refreshRender(): void {
    const p = activeTabPath.value;
    renderPaneKind.value = renderKind(p);
    renderPaneSource.value = renderPaneKind.value && p && modelOk(p) ? (models[p]?.getValue() ?? "") : "";
  }
  function _scheduleRenderPane(): void {
    if (!(splitView.value && splitMode.value === "render")) return;
    clearTimeout(renderTimer);
    renderTimer = setTimeout(refreshRender, 200);
  }
  watch(activeTabPath, () => {
    if (splitView.value && splitMode.value === "render") refreshRender();
  });
  function toggleSplitRender(): void {
    showEditorMore.value = false;
    if (splitView.value && splitMode.value === "render") {
      exitSplit();
      return;
    }
    splitView.value = true;
    splitMode.value = "render";
    activePane.value = "left";
    setRightModel(null);
    refreshRender();
    void nextTick(() => {
      l.robustLayout();
    });
  }
  /** Purified SVG (never a script or external link); readable fallback if it is invalid. */
  function renderSvgSafe(src: string): string {
    return purifySvg(src || "") || svgInvalid();
  }

  const isCurrentFileMd = computed(() => {
    const p = (activeTabPath.value || "").toLowerCase();
    return p.endsWith(".md") || p.endsWith(".mdx") || p.endsWith(".markdown");
  });
  const isCurrentFileSvg = computed(() => (activeTabPath.value || "").toLowerCase().endsWith(".svg"));
  watch(activeTabPath, () => {
    e.mdPreview.value = false;
  });
  watch(activeTabPath, () => {
    e.svgPreview.value = false;
  });

  // Image viewer: fit zoom or factor (Ctrl + wheel).
  const imageZoom = ref<"fit" | number>("fit");
  const imageNatural = ref({ w: 0, h: 0 });
  watch(activeTabPath, () => {
    imageZoom.value = "fit";
  });
  function onImageLoad(ev: Event): void {
    const img = ev.target as HTMLImageElement | null;
    if (img) imageNatural.value = { w: img.naturalWidth || 0, h: img.naturalHeight || 0 };
  }
  function fittedScale(): number {
    const img = document.querySelector<HTMLImageElement>("[data-image-viewer] img");
    const nw = imageNatural.value.w;
    return img && nw ? img.clientWidth / nw : 1;
  }
  function imageZoomBy(f: number): void {
    const cur = imageZoom.value === "fit" ? fittedScale() : imageZoom.value;
    imageZoom.value = Math.max(0.05, Math.min(16, Math.round(cur * f * 100) / 100));
  }
  function imageZoomSet(v: "fit" | number): void {
    imageZoom.value = v;
  }
  function onImageWheel(ev: WheelEvent): void {
    if (!ev.ctrlKey && !ev.metaKey) return;
    ev.preventDefault();
    imageZoomBy(ev.deltaY < 0 ? 1.15 : 1 / 1.15);
  }
  const imageStyle = computed(() => {
    const z = imageZoom.value;
    return z === "fit"
      ? {}
      : {
          maxWidth: "none",
          maxHeight: "none",
          width: Math.max(1, Math.round((imageNatural.value.w || 0) * z)) + "px",
        };
  });
  const imageZoomLabel = computed(() =>
    imageZoom.value === "fit"
      ? t("editor:area.fitted")
      : t("editor:actions_menu.percent", { value: formatNumber(Math.round(imageZoom.value * 100)) }),
  );

  return {
    setSplitFile,
    enterSplit,
    exitSplit,
    toggleSplit,
    enterSplitPreview,
    toggleSplitPreview,
    onTabActivate,
    openInSplit,
    splitResizeStart,
    renderPaneKind,
    renderPaneSource,
    _scheduleRenderPane,
    toggleSplitRender,
    toggleSvgPreview: toggleSplitRender,
    renderSvgSafe,
    isCurrentFileMd,
    isCurrentFileSvg,
    imageZoom,
    imageZoomLabel,
    imageStyle,
    imageZoomBy,
    imageZoomSet,
    onImageLoad,
    onImageWheel,
    disposeSplitView(): void {
      clearTimeout(renderTimer);
    },
  };
}
