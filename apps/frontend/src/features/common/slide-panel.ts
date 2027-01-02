// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/common/slide-panel.ts — sliding panels (<Transition name="volet">): their glide (glide.ts; a fade in place under reduced motion), focus passed to the panel or returned to its trigger. */
import { nextTick, watch } from "vue";

import { log } from "../../platform/log";
import { FOCUSABLE_SELECTOR } from "../../utils/focus";
import { isShown, isSlidable, openGesture, slidePanel, stopSlide } from "./glide";

export interface SlidePanelHooks {
  onEnter(el: Element): void;
  onBeforeLeave(el: Element): void;
  onLeave(el: Element, done: () => void): void;
  onAfterLeave(el?: Element): void;
}

// Duration of the CSS transition set on an element, delay included (ms).
function transitionDuration(el: Element): number {
  const s = getComputedStyle(el);
  const ms = (v: string): number => Math.max(0, ...v.split(",").map((x) => parseFloat(x) * 1000 || 0));
  return ms(s.transitionDuration) + ms(s.transitionDelay);
}

function focusEl(el: Element | null | undefined): void {
  if (el instanceof HTMLElement) el.focus({ preventScroll: true });
}

function activeEl(): HTMLElement | null {
  const el = document.activeElement;
  return el instanceof HTMLElement && el !== document.body ? el : null;
}

/** Hooks of the panel's transition; `open`: the requested state. */
export function useSlidePanel(open: () => boolean): { hooks: SlidePanelHooks } {
  let trigger: HTMLElement | null = null;
  let leaving: HTMLElement | null = null;
  let giveBack = false;
  // Read at the gesture, before the render: everything is still where the user sees it, the active element is still theirs.
  watch(
    open,
    (v) => {
      openGesture();
      if (v) trigger = activeEl();
      else leaving = activeEl();
    },
    { flush: "sync" },
  );
  const hooks: SlidePanelHooks = {
    onEnter(el) {
      if (isSlidable(el)) void slidePanel(el, true);
      if (trigger && !el.contains(trigger) && !isShown(trigger))
        focusEl(el.querySelector(FOCUSABLE_SELECTOR));
    },
    onBeforeLeave(el) {
      giveBack = !!leaving && el.contains(leaving);
      if (giveBack && trigger && !el.contains(trigger) && isShown(trigger)) {
        focusEl(trigger);
        giveBack = false;
      }
    },
    onLeave(el, done) {
      // The exit ends with the glide; without one, with the root's transition.
      if (isSlidable(el))
        slidePanel(el, false)
          .then((a) => a.finished)
          .then(done, (err: unknown) => log.debug("[panel] leave animation interrupted", err));
      else setTimeout(done, transitionDuration(el));
    },
    onAfterLeave(el) {
      if (el) stopSlide(el);
      if (open() || !giveBack) return;
      giveBack = false;
      void nextTick(() => isShown(trigger) && focusEl(trigger));
    },
  };
  return { hooks };
}
