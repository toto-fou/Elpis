// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/common/slide-panel.ts — sliding panels and rails (<Transition name="volet">): their glide (glide.ts; a fade in place under reduced motion), content kept until it leaves, focus passed to the panel or returned to its trigger. */
import { nextTick, ref, watch } from "vue";
import type { Ref } from "vue";

import { log } from "../../platform/log";
import { reducedMotion } from "../../platform/motion";
import { FOCUSABLE_SELECTOR } from "../../utils/focus";
import { isShown, isSlidable, openGesture, slidePanel, stopSlide } from "./glide";

export interface SlidePanelHooks {
  onBeforeEnter(el: Element): void;
  onEnter(el: Element): void;
  onBeforeLeave(el: Element): void;
  onLeave(el: Element, done: () => void): void;
  onAfterLeave(el?: Element): void;
}

/** Content of a rail: marked for the transition's rules before its classes; a `> *` rule would restyle all of it. A sliding panel moves as one piece. */
function markContent(el: Element): void {
  if (!isSlidable(el)) for (const c of el.children) c.classList.add("volet-contenu");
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

/**
 * `open`: requested state; `expanded` stays true until the content has left (the reduced rail only comes back after).
 * `wide`: the panel's width, which follows the gesture at once (its transition makes it glide); under reduced motion it follows `expanded`.
 * `collapsed`: the part shown when the panel is folded (reduced rail), which receives focus when its trigger has disappeared.
 */
export function useSlidePanel(
  open: () => boolean,
  collapsed?: () => Element | null | undefined,
): { expanded: Ref<boolean>; wide: Ref<boolean>; hooks: SlidePanelHooks } {
  const expanded = ref(open());
  const wide = ref(expanded.value);
  let shown = expanded.value;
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
      if (v || !shown) expanded.value = v;
      wide.value = reducedMotion() ? expanded.value : v;
    },
    { flush: "sync" },
  );
  const hooks: SlidePanelHooks = {
    onBeforeEnter(el) {
      shown = true;
      markContent(el);
    },
    onEnter(el) {
      if (isSlidable(el)) void slidePanel(el, true);
      if (trigger && !el.contains(trigger) && !isShown(trigger))
        focusEl(el.querySelector(FOCUSABLE_SELECTOR));
    },
    onBeforeLeave(el) {
      markContent(el);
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
      shown = false;
      if (open()) return;
      expanded.value = false;
      wide.value = false;
      if (!giveBack) return;
      giveBack = false;
      void nextTick(() =>
        focusEl(isShown(trigger) ? trigger : collapsed?.()?.querySelector(FOCUSABLE_SELECTOR)),
      );
    },
  };
  return { expanded: expanded, wide: wide, hooks: hooks };
}
