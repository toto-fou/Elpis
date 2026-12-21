// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/common/slide-panel.ts — sliding panel (<Transition name="volet">): width that glides with the gesture (set at once under reduced motion), content kept until it leaves, focus passed to the panel or returned to its trigger. */
import { getCurrentScope, nextTick, onScopeDispose, ref, watch } from "vue";
import type { Ref } from "vue";

import { log } from "../../platform/log";
import { reducedMotion } from "../../platform/motion";
import { FOCUSABLE_SELECTOR } from "../../utils/focus";

export interface SlidePanelHooks {
  onBeforeEnter(el: Element): void;
  onEnter(el: Element): void;
  onBeforeLeave(el: Element): void;
  onLeave(el: Element, done: () => void): void;
  onAfterLeave(el?: Element): void;
}

// Motion tokens of style.css: a duration in ms (fallback if the token is missing), a curve.
function tokenDuration(name: string, collapsed: number): number {
  const m = /^([\d.]+)(ms|s)$/.exec(getComputedStyle(document.documentElement).getPropertyValue(name).trim());
  return m ? Number(m[1]) * (m[2] === "s" ? 1000 : 1) : collapsed;
}
const panelCurve = (): string =>
  getComputedStyle(document.documentElement).getPropertyValue("--courbe-volet").trim() || "ease";

// A panel wider than this reference takes longer, up to this factor: at equal duration the editor would go three to four times faster than the other panels.
const REFERENCE_WIDTH = 550;
const MAX_STRETCH = 1.5;

const slides = new WeakMap<Element, Animation>();

type Block = () => HTMLElement | null | undefined;
type Start = readonly [el: HTMLElement, width: number, container: number, max: string];
const blocks = new Set<Block>();
const followers = new WeakMap<HTMLElement, Animation>();
let starts: Start[] | null = null;

/** A block whose maximum width changes with a panel (thread and input bar when the editor opens): it glides at the panel's pace instead of jumping. */
export function followSlidePanels(block: Block): void {
  blocks.add(block);
  if (getCurrentScope()) onScopeDispose(() => blocks.delete(block));
}

// Width of the followed blocks, of their container and the rule in force at the moment of the gesture, before the render; forgotten after it if no panel slid.
function captureStarts(): void {
  starts = null;
  if (!blocks.size || reducedMotion()) return;
  const captured = [...blocks].flatMap((b) => {
    const el = b();
    if (!isShown(el)) return [];
    const parent = el.parentElement;
    const s = parent && getComputedStyle(parent);
    const container =
      parent && s ? parent.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) : 0;
    return [[el, el.getBoundingClientRect().width, container, el.style.maxWidth] as const];
  });
  starts = captured;
  setTimeout(() => starts === captured && (starts = null), 0);
}

/** Blocks whose maximum width rule changed with the gesture: it glides from their previous width to the new rule, over the panel's duration and curve. A rule given as a share of the container: the start is that share plus the gap in pixels, which alone fades out — the width moves straight and follows the container, other panels included. */
function follow(followed: readonly Start[], duration: number, easing: string): void {
  for (const [el, width, container, max] of followed) {
    const done = el.style.maxWidth;
    if (!el.isConnected || !done || done === max) continue;
    followers.get(el)?.cancel();
    const gap = width - (done.endsWith("%") ? (parseFloat(done) / 100) * container : 0);
    const startValue = done.endsWith("%") ? `calc(${done} + ${Math.round(gap * 100) / 100}px)` : `${width}px`;
    followers.set(el, el.animate([{ maxWidth: startValue }, { maxWidth: done }], { duration, easing }));
  }
}

function finishSlide(el: Element): void {
  slides.get(el)?.cancel();
  slides.delete(el);
  if (!(el instanceof HTMLElement)) return;
  el.style.removeProperty("--volet-duree");
  delete el.dataset["voletCouvrant"];
}

/** Direct children marked for the transition's rules, set before its classes: a `> *` rule would restyle all the content. */
function markContent(el: Element): void {
  for (const c of el.children) c.classList.add("volet-contenu");
}

// Root panel of the transition whose width glides: not a rail, not under reduced motion.
function isSlidable(el: Element): el is HTMLElement {
  return (
    el instanceof HTMLElement &&
    el.classList.contains("elpis-slide-panel") &&
    !reducedMotion() &&
    typeof el.animate === "function"
  );
}

/** Duration of the glide for the distance to cover, set on the panel: its fade and the glide of its content ("volet" transition) follow it. */
function slideDuration(el: HTMLElement, distance: number, entering: boolean): number {
  const stretch = Math.min(MAX_STRETCH, Math.max(1, distance / REFERENCE_WIDTH));
  const duration =
    stretch * (entering ? tokenDuration("--duree-longue", 260) : tokenDuration("--duree", 200));
  el.style.setProperty("--volet-duree", `${duration}ms`);
  return duration;
}

/** Root panel of the transition (MCP, Generation, editor): its width glides from 0 to its value or back, longer if it is wide; the chat column follows, its content keeps its final width (`--volet-largeur`). */
function slideWidth(el: Element, entering: boolean, atGesture = 0): Animation | null {
  if (!isSlidable(el)) return null;
  const running = slides.has(el);
  const current = el.getBoundingClientRect().width;
  finishSlide(el);
  const final = el.getBoundingClientRect().width;
  if (!(final > 0)) return null;
  // Leaving: from the width seen at the gesture if the render shrank it at once (editor closed from fullscreen); it covered the page, it retracts out of the flow, above the chat already in place.
  const from = entering ? (running ? current : 0) : Math.max(current, atGesture);
  if (!entering && atGesture > final + 1) el.dataset["voletCouvrant"] = "";
  el.style.setProperty("--volet-largeur", `${Math.max(final, from)}px`);
  const to = entering ? final : 0;
  const duration = slideDuration(el, Math.abs(to - from), entering);
  const easing = panelCurve();
  const a = el.animate(
    [
      { width: `${from}px`, minWidth: "0px" },
      { width: `${to}px`, minWidth: "0px" },
    ],
    { duration, easing, fill: entering ? "none" : "forwards" },
  );
  slides.set(el, a);
  const followed = starts;
  if (followed?.length) void nextTick(() => slides.get(el) === a && follow(followed, duration, easing));
  // Entering done: the panel takes its layout back; the exit is removed by `onAfterLeave`.
  if (entering) a.addEventListener("finish", () => slides.get(el) === a && finishSlide(el));
  return a;
}

/** Resolved once the panel has stopped gliding, at once if it is not: heavy work started before would freeze it. */
export async function slideEnd(el: Element | null): Promise<void> {
  const slide = el && slides.get(el);
  await slide?.finished.catch((err: unknown) => log.debug("[panel] glide interrupted", err));
}

// Duration of the CSS transition set on an element, delay included (ms).
function transitionDuration(el: Element): number {
  const s = getComputedStyle(el);
  const ms = (v: string): number => Math.max(0, ...v.split(",").map((x) => parseFloat(x) * 1000 || 0));
  return ms(s.transitionDuration) + ms(s.transitionDelay);
}

// Element displayed (style only, no layout); true where the API is missing.
function isShown(el: Element | null | undefined): el is HTMLElement {
  return el instanceof HTMLElement && el.isConnected && (el.checkVisibility?.() ?? true);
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
 * `panel`: a panel that can be wider at the gesture than after the render (fullscreen editor); its exit starts from that width.
 */
export function useSlidePanel(
  open: () => boolean,
  collapsed?: () => Element | null | undefined,
  panel?: () => Element | null | undefined,
): { expanded: Ref<boolean>; wide: Ref<boolean>; hooks: SlidePanelHooks } {
  const expanded = ref(open());
  const wide = ref(expanded.value);
  let shown = expanded.value;
  let trigger: HTMLElement | null = null;
  let leaving: HTMLElement | null = null;
  let giveBack = false;
  let atGesture = 0;
  // Read at the gesture, before the render: the width is right from the first frame and the active element is still the user's.
  watch(
    open,
    (v) => {
      captureStarts();
      const p = v ? null : panel?.();
      atGesture = p && isSlidable(p) ? p.getBoundingClientRect().width : 0;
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
      slideWidth(el, true);
      if (trigger && !el.contains(trigger) && !isShown(trigger))
        focusEl(el.querySelector(FOCUSABLE_SELECTOR));
    },
    onBeforeLeave(el) {
      markContent(el);
      // Before the leave classes: the fade starts with them, its duration must already be the width's.
      if (isSlidable(el)) slideDuration(el, Math.max(el.getBoundingClientRect().width, atGesture), false);
      giveBack = !!leaving && el.contains(leaving);
      if (giveBack && trigger && !el.contains(trigger) && isShown(trigger)) {
        focusEl(trigger);
        giveBack = false;
      }
    },
    onLeave(el, done) {
      // The exit ends with the width (a fade resumed midway would end before it); without a glide, with the root's transition.
      const a = slideWidth(el, false, atGesture);
      if (a)
        void a.finished.then(done, (err: unknown) => log.debug("[panel] leave animation interrupted", err));
      else setTimeout(done, transitionDuration(el));
    },
    onAfterLeave(el) {
      if (el) finishSlide(el);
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
