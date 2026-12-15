// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/resize.ts — editor resize drags: terminal height, explorer width, editor/chat split. */
import { log } from "../../platform/log";
import { ref } from "vue";
import type { Ref } from "vue";

import type { EditorSettings } from "./instances";

interface ResizeRefs {
  terminalHeight: Ref<number>;
  explorerWidth: Ref<number>;
  settings: Ref<EditorSettings>;
  readonly monacoRef: { instance: { layout(): void } | null };
}

interface ResizeCallbacks {
  /** Fit of the active terminal, re-read on each move (the active tab may change). */
  fitAddon(): { fit(): void } | null;
}

type Pointer = MouseEvent | TouchEvent;

const coord = (e: Pointer | Event, axis: "clientX" | "clientY"): number => {
  if ("touches" in e) return (e as TouchEvent).touches[0]?.[axis] ?? 0;
  return (e as MouseEvent)[axis] || 0;
};

/** Drag end listeners: mouse, touch, and the "missed releases" (focus loss, tab hidden, pointer out of window). */
export function trackDrag(move: (e: Event) => void, finish: () => void): () => void {
  document.addEventListener("mousemove", move);
  document.addEventListener("mouseup", finish);
  document.addEventListener("touchmove", move);
  document.addEventListener("touchend", finish);
  window.addEventListener("blur", finish);
  document.addEventListener("visibilitychange", finish);
  document.addEventListener("pointerup", finish);
  return () => {
    document.removeEventListener("mousemove", move);
    document.removeEventListener("mouseup", finish);
    document.removeEventListener("touchmove", move);
    document.removeEventListener("touchend", finish);
    window.removeEventListener("blur", finish);
    document.removeEventListener("visibilitychange", finish);
    document.removeEventListener("pointerup", finish);
  };
}

/** Cursor of a drag on a layer over the page: a cursor set on <body> is inherited and restyles the whole page, twice per drag. */
let overlay: HTMLElement | null = null;
function setPageCursor(cursor: string): void {
  overlay?.remove();
  overlay = null;
  if (!cursor) return;
  overlay = document.createElement("div");
  overlay.dataset["calqueGlissement"] = "";
  overlay.style.cssText = `position:fixed;inset:0;z-index:2147483647;cursor:${cursor};user-select:none`;
  document.body.appendChild(overlay);
}

/** One position per frame: the mouse sends more moves than the screen shows frames; `flush` applies the last one at once. */
export function perFrame(apply: (position: number) => void): {
  push(position: number): void;
  flush(): void;
} {
  let pending: number | null = null;
  let frame = 0;
  const play = (): void => {
    frame = 0;
    if (pending === null) return;
    const p = pending;
    pending = null;
    apply(p);
  };
  return {
    push(position) {
      pending = position;
      if (!frame) frame = requestAnimationFrame(play);
    },
    flush() {
      if (frame) cancelAnimationFrame(frame);
      play();
    },
  };
}

export function setupEditorResize(refs: ResizeRefs, r: ResizeCallbacks) {
  const { terminalHeight, explorerWidth, settings, monacoRef } = refs;
  const layoutMonaco = (): void => {
    try {
      monacoRef.instance?.layout();
    } catch (err) {
      log.debug("[editor] layout skipped:", err);
    }
  };
  const fitTerminal = (): void => {
    try {
      r.fitAddon()?.fit();
    } catch (err) {
      log.debug("[editor] terminal fit skipped:", err);
    }
  };

  // During a drag, the Monaco and terminal size observers follow each frame; full layout on release.
  let terminalY = 0;
  let terminalH = 0;
  let endTerminalDrag: (() => void) | null = null;
  function terminalResizeStart(e: Pointer): void {
    e.preventDefault();
    terminalY = coord(e, "clientY");
    terminalH = terminalHeight.value;
    const height = perFrame((y) => {
      terminalHeight.value = Math.max(120, Math.min(600, terminalH + (terminalY - y)));
    });
    const move = (ev: Event): void => height.push(coord(ev, "clientY"));
    const finish = (): void => {
      if (!endTerminalDrag) return;
      endTerminalDrag();
      endTerminalDrag = null;
      height.flush();
      setPageCursor("");
      layoutMonaco();
      fitTerminal();
    };
    endTerminalDrag?.();
    endTerminalDrag = trackDrag(move, finish);
    setPageCursor("ns-resize");
  }

  let explorerX = 0;
  let explorerW = 0;
  let endExplorerDrag: (() => void) | null = null;
  function explorerResizeStart(e: Pointer): void {
    e.preventDefault();
    explorerX = coord(e, "clientX");
    explorerW = explorerWidth.value;
    const width = perFrame((x) => {
      explorerWidth.value = Math.max(160, Math.min(500, explorerW + (x - explorerX)));
    });
    const move = (ev: Event): void => width.push(coord(ev, "clientX"));
    const finish = (): void => {
      if (!endExplorerDrag) return;
      endExplorerDrag();
      endExplorerDrag = null;
      width.flush();
      setPageCursor("");
      layoutMonaco();
    };
    endExplorerDrag?.();
    endExplorerDrag = trackDrag(move, finish);
    setPageCursor("col-resize");
  }

  // Editor/chat split: ratio rewritten only when its rounded value changes; layout coalesced per frame.
  const editorSplitDragging = ref(false);
  let splitX = 0;
  let splitStart = 0;
  let splitCurrent = 0;
  let frameQueued = false;
  let endSplitDrag: (() => void) | null = null;
  function editorSplitStart(e: Pointer): void {
    e.preventDefault();
    editorSplitDragging.value = true;
    splitX = coord(e, "clientX");
    splitStart = Number(settings.value.editor_ratio) || 50;
    splitCurrent = splitStart;
    const move = (ev: Event): void => {
      if (!editorSplitDragging.value) return;
      const gap = ((splitX - coord(ev, "clientX")) / window.innerWidth) * 100;
      const ratio = Math.round(Math.max(20, Math.min(80, splitStart + gap)));
      if (ratio === splitCurrent) return;
      splitCurrent = ratio;
      settings.value.editor_ratio = ratio;
      if (frameQueued) return;
      frameQueued = true;
      requestAnimationFrame(() => {
        frameQueued = false;
        layoutMonaco();
      });
    };
    const finish = (): void => {
      if (!editorSplitDragging.value) return;
      editorSplitDragging.value = false;
      endSplitDrag?.();
      endSplitDrag = null;
      setPageCursor("");
      layoutMonaco();
      fitTerminal();
    };
    endSplitDrag?.();
    endSplitDrag = trackDrag(move, finish);
    setPageCursor("col-resize");
  }

  return { editorSplitDragging, terminalResizeStart, explorerResizeStart, editorSplitStart };
}
