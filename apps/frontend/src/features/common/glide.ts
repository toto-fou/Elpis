// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/common/glide.ts — glide of the panels and of what they move aside: at a gesture the page takes its final layout once, then everything reaches its place on the compositor, neither layout nor paint of the page per frame. */
import { getCurrentScope, nextTick, onScopeDispose } from "vue";

import { log } from "../../platform/log";
import { reducedMotion } from "../../platform/motion";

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

/** Where a block is seen, its own glide included. */
type Box = Pick<DOMRect, "left" | "width">;
type Find = () => HTMLElement | null | undefined;
type Undo = () => void;

/** A block of the page that a panel moves aside: it glides from where it was to its new place. */
interface Follower {
  readonly block: Find;
  /** What stays in line during the glide: the left edge of a text, the right edge of a button, a centre. */
  readonly anchor: () => "left" | "center" | "right";
  /** The element whose place is read, when the block that moves is its container. */
  readonly measured?: Find;
  /** Its width glides too: a layout of this block alone at each frame. */
  readonly resized?: boolean;
  /** What glides is this decoration of the block, not the block. */
  readonly pseudo?: "::before" | "::after";
  /** Called at the gesture; the function it returns puts the reading place back once the page has its final layout. */
  readonly hold?: () => Undo;
}

/** A panel or a rail that opens or closes. */
interface Move {
  readonly entering: boolean;
  /** Leaves the page its final layout; reads nothing after its own writes. */
  settle(): void;
  /** Reads its way, returns its length. */
  measure(): number;
  start(timing: KeyframeAnimationOptions): Animation;
  readonly started: (a: Animation) => void;
}

interface Gesture {
  readonly followers: Map<Follower, Box>;
  readonly seen: Map<HTMLElement, Box>;
  readonly held: Undo[];
  readonly moves: Move[];
  /** Resolved once everything has started to glide. */
  readonly played: Promise<void>;
}

const followers = new Set<Follower>();
/** Panels and rails in motion, or gone and not hidden yet; blocks gliding aside: each with what gives it its layout back. */
const slides = new Map<Element, { animation: Animation; place: Box; undo: Undo }>();
const glides = new Map<Animation, Undo>();
let gesture: Gesture | null = null;

const boxOf = (el: Element): Box => {
  const { left, width } = el.getBoundingClientRect();
  return { left, width };
};
const px = (n: number): string => `${Math.round(n * 100) / 100}px`;

/** Element displayed (style only, no layout); true where the API is missing. */
export function isShown(el: Element | null | undefined): el is HTMLElement {
  return el instanceof HTMLElement && el.isConnected && (el.checkVisibility?.() ?? true);
}

/** Panel or rail that glides: nothing does under reduced motion. */
export function isSlidable(el: Element | null | undefined): el is HTMLElement {
  return (
    el instanceof HTMLElement &&
    el.classList.contains("elpis-slide-panel") &&
    !reducedMotion() &&
    typeof el.animate === "function"
  );
}

/** Registers a block that glides aside with the panels, until the component is unmounted. */
export function followSlidePanels(follower: Follower): void {
  followers.add(follower);
  if (getCurrentScope()) onScopeDispose(() => followers.delete(follower));
}

/** At the gesture, before the render: where everything is seen; played once the page has its final layout. */
export function openGesture(panel?: Element | null): Gesture | null {
  if (reducedMotion()) return null;
  if (!gesture) {
    const places = new Map<Follower, Box>();
    const held: Undo[] = [];
    for (const f of followers) {
      const el = (f.measured ?? f.block)();
      if (!isShown(el)) continue;
      places.set(f, boxOf(el));
      if (f.hold) held.push(f.hold());
    }
    // One microtask first: the render this gesture asks for is not queued yet.
    const played = Promise.resolve()
      .then(() => nextTick())
      .then(play);
    gesture = { followers: places, seen: new Map(), held, moves: [], played };
  }
  if (isSlidable(panel) && isShown(panel)) gesture.seen.set(panel, boxOf(panel));
  return gesture;
}

/** Ends the slide of a panel or a rail, wherever it is. */
export function stopSlide(el: Element): void {
  const slide = slides.get(el);
  slides.delete(el);
  slide?.animation.cancel();
  slide?.undo();
}

/** True from the gesture until everything has reached its place: background work leaves these frames alone. */
export const isGliding = (): boolean => !!gesture || slides.size + glides.size > 0;

/** Resolved once the panel glides no more, turned back or not, at once if it does not: heavy work started before would share its frames. Never longer than a slide lasts: an animation does not run in a hidden tab, where the assistant still writes. */
export async function slideEnd(el: Element | null): Promise<void> {
  await gesture?.played;
  const running = el && slides.get(el)?.animation;
  if (!running) return;
  const longest = MAX_STRETCH * tokenDuration("--duree-longue", 260) + 200;
  await Promise.race([
    running.finished.catch((err: unknown) => {
      log.debug("[panel] glide interrupted", err);
      return slideEnd(el);
    }),
    new Promise((resolve) => setTimeout(resolve, longest)),
  ]);
}

/** Sets inline styles; the function returned puts the former ones back. */
function setStyles(el: HTMLElement, styles: Partial<CSSStyleDeclaration>): Undo {
  const former = Object.fromEntries(Object.keys(styles).map((k) => [k, Reflect.get(el.style, k)]));
  Object.assign(el.style, styles);
  return () => void Object.assign(el.style, former);
}

/** Room for what glides past an edge of a block that clips it: its box grows there, its content is laid out as before. */
function widen(block: HTMLElement, side: "Left" | "Right", room: number): Undo {
  const s = getComputedStyle(block);
  return setStyles(block, {
    [`margin${side}`]: px(parseFloat(s[`margin${side}`]) - room),
    [`padding${side}`]: px(parseFloat(s[`padding${side}`]) + room),
  });
}

function endGlide(a: Animation): void {
  a.cancel();
  glides.get(a)?.();
  glides.delete(a);
}

function glide(a: Animation, undo: Undo = () => {}): void {
  glides.set(a, undo);
  a.addEventListener("finish", () => glides.has(a) && endGlide(a));
}

function begin(
  el: HTMLElement,
  animation: Animation,
  place: Box,
  entering: boolean,
  undo: Undo = () => {},
): Animation {
  slides.set(el, { animation, place, undo });
  // Entered: it has its place in the layout. Gone: it waits, out of sight, to be hidden.
  if (entering)
    animation.addEventListener("finish", () => slides.get(el)?.animation === animation && stopSlide(el));
  return animation;
}

/** Opens or closes a panel on the right (MCP, Generation, editor): it comes from its right edge, or goes there above the page already in place. */
export function slidePanel(panel: HTMLElement, entering: boolean): Promise<Animation> {
  let place: Box | null = null;
  let undo: Undo = () => {};
  let from = 0;
  let to = 0;
  return addMove(entering, (g) => {
    const seen = g.seen.get(panel);
    return {
      settle() {
        place = slides.get(panel)?.place ?? seen ?? null;
        stopSlide(panel);
        // Whole from the first frame: the fade of the transition's classes is for reduced motion, and would take the slide off the compositor.
        const opaque = setStyles(panel, { opacity: "1" });
        if (!entering) {
          place ??= boxOf(panel);
          panel.style.setProperty("--volet-largeur", px(place.width));
          panel.dataset["voletSortie"] = "";
        }
        undo = () => {
          opaque();
          panel.style.removeProperty("--volet-largeur");
          delete panel.dataset["voletSortie"];
        };
      },
      measure() {
        const at = boxOf(panel);
        const open = entering || !place ? at : place;
        place = open;
        from = !seen && entering ? at.width : (seen ?? open).left - at.left;
        to = entering ? 0 : open.left + open.width - at.left;
        return Math.abs(to - from);
      },
      start(timing) {
        const frames = [{ translate: px(from) }, { translate: px(to) }];
        const edge = panel.previousElementSibling;
        if (entering && edge instanceof HTMLElement && "voletBord" in edge.dataset)
          glide(edge.animate(frames, timing));
        const fill = entering ? "none" : "forwards";
        return begin(
          panel,
          panel.animate(frames, { ...timing, fill }),
          place ?? boxOf(panel),
          entering,
          undo,
        );
      },
    };
  });
}

/** Unfolds or folds a rail on the left: at its full width, it uncovers its content from its right edge, above the page already in place. */
export function slideRail(rail: HTMLElement, content: HTMLElement, entering: boolean): Promise<Animation> {
  const page = rail.nextElementSibling;
  const undo: Undo[] = [];
  let place: Box = { left: 0, width: 0 };
  let from = 0;
  let to = 0;
  return addMove(entering, (g) => {
    const seen = g.seen.get(rail);
    return {
      settle: () => stopSlide(rail),
      measure() {
        place = boxOf(rail);
        const overlaid = getComputedStyle(rail).position === "fixed";
        const full = Math.max(place.width, content.offsetWidth);
        const edge = seen ? seen.left + seen.width - place.left : 0;
        from = edge - full;
        to = (entering ? full : overlaid ? 0 : place.width) - full;
        // Over the width the component keeps setting, which stays the one to come back to.
        rail.style.setProperty("--volet-largeur", px(full));
        rail.style.setProperty("--volet-marge", px(place.width - full));
        rail.toggleAttribute("data-volet-fige", true);
        rail.toggleAttribute("data-volet-deplie", true);
        if (entering && !overlaid && page instanceof HTMLElement) undo.push(widen(page, "Left", -from));
        return Math.abs(to - from);
      },
      start(timing) {
        const options: KeyframeAnimationOptions = { ...timing, fill: entering ? "none" : "forwards" };
        const way = (sign: number): Keyframe[] => [
          { translate: px(sign * from) },
          { translate: px(sign * to) },
        ];
        // The content does not move with its rail: it stays in place, uncovered.
        const still = content.animate(way(-1), options);
        undo.push(() => still.cancel());
        const animation = rail.animate(way(1), options);
        return begin(rail, animation, place, entering, () => {
          undo.forEach((f) => f());
          rail.removeAttribute("data-volet-deplie");
          // Its width is read before its own transition comes back, which would play the way again.
          void rail.offsetWidth;
          rail.removeAttribute("data-volet-fige");
        });
      },
    };
  });
}

/** Adds a move to the gesture in progress; without one (transition played outside a gesture), it is a gesture by itself. */
function addMove(
  entering: boolean,
  build: (g: Gesture) => Omit<Move, "entering" | "started">,
): Promise<Animation> {
  return new Promise((started) => {
    const g = openGesture();
    g?.moves.push({ entering, started, ...build(g) });
  });
}

/** Duration for the distance to cover: a wide panel glides longer. */
function slideDuration(distance: number, entering: boolean): number {
  const stretch = Math.min(MAX_STRETCH, Math.max(1, distance / REFERENCE_WIDTH));
  return stretch * (entering ? tokenDuration("--duree-longue", 260) : tokenDuration("--duree", 200));
}

function play(): void {
  const g = gesture;
  gesture = null;
  if (!g?.moves.length) return;
  for (const a of glides.keys()) endGlide(a);
  // A rail that changes too (back from full screen) takes its width at once: its own transition would move the page under the glide.
  const rail = document.querySelector<HTMLElement>("[data-volet-rail]");
  rail?.toggleAttribute("data-volet-fige", true);
  for (const m of g.moves) m.settle();
  for (const restore of g.held) restore();
  const moved: { f: Follower; block: HTMLElement; was: Box; is: Box; shift: number; room: number }[] = [];
  for (const [f, was] of g.followers) {
    const block = f.block();
    const el = (f.measured ?? f.block)();
    if (!block || !isShown(el)) continue;
    const is = boxOf(el);
    const share = { left: 0, center: 0.5, right: 1 }[f.anchor()];
    // A block inside another one only makes up for what its container does not.
    const container = moved.find((m) => !m.f.pseudo && m.block !== block && m.block.contains(block));
    const shift = was.left - is.left + (was.width - is.width) * share - (container?.shift ?? 0);
    if (container) container.room = Math.max(container.room, shift);
    if (Math.abs(shift) >= 1 || (f.resized && Math.abs(was.width - is.width) >= 1))
      moved.push({ f, block, was, is, shift, room: 0 });
  }
  rail?.removeAttribute("data-volet-fige");
  const duration = Math.max(...g.moves.map((m) => slideDuration(m.measure(), m.entering)));
  const timing = { duration, easing: panelCurve() };
  for (const m of g.moves) m.started(m.start(timing));
  for (const { f, block, was, is, shift, room } of moved) {
    const options = { ...timing, ...(f.pseudo && { pseudoElement: f.pseudo }) };
    glide(
      block.animate([{ translate: px(shift) }, { translate: "0px" }], options),
      room > 0 ? widen(block, "Right", room) : undefined,
    );
    // Apart from the move, which stays on the compositor: a busy page then only holds the width back.
    if (f.resized)
      glide(
        block.animate(
          [was, is].map((b) => ({ width: px(b.width), maxWidth: "none", flexShrink: 0 })),
          options,
        ),
      );
  }
}
