// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/layers.ts — DOM access of the skin-linked editor: widths, menus kept in their frame, active element, explorer overlaid on the code. */

/** Tracks the element's width; the returned function stops tracking. */
export function trackWidth(el: Element, callback: (width: number) => void): () => void {
  if (typeof ResizeObserver === "undefined") return () => undefined;
  const obs = new ResizeObserver((e) => callback(e[0]?.contentRect.width ?? 0));
  obs.observe(el);
  return () => obs.disconnect();
}

/** Left and right edges of the element without its scale or the slide of its entry in progress. */
function edgesWithoutEntry(el: HTMLElement): { left: number; right: number } {
  const r = el.getBoundingClientRect();
  const style = getComputedStyle(el);
  if (!style.transform || style.transform === "none") return r;
  const t = new DOMMatrixReadOnly(style.transform);
  const left = r.left - (parseFloat(style.transformOrigin) || 0) * (1 - t.a) - t.e;
  return { left, right: left + (r.right - r.left) / t.a };
}

/** Shifts a menu so it stays within the frame that clips it (narrow column or window). */
export function keepInFrame(menu: HTMLElement | null): void {
  const frame = menu?.closest(".elpis-ed-corps, [data-editor-root]");
  if (!menu || !frame) return;
  menu.style.translate = "";
  const m = edgesWithoutEntry(menu);
  const c = frame.getBoundingClientRect();
  const margin = 6;
  const offset =
    m.left < c.left + margin
      ? c.left + margin - m.left
      : m.right > c.right - margin
        ? c.right - margin - m.right
        : 0;
  if (offset) menu.style.translate = `${Math.round(offset)}px`;
}

export function activeElement(): Element | null {
  return document.activeElement;
}

/** True when the explorer is overlaid on the code (narrow window). */
export function explorerOverlaid(): boolean {
  const el = document.querySelector(".elpis-ed-explorateur");
  return !!el && getComputedStyle(el).position === "absolute";
}
