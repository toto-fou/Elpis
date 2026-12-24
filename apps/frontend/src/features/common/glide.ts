// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/common/glide.ts — glide of the panels and of what they move aside: at a gesture the page takes its final layout once, then everything reaches its place on the compositor, neither layout nor paint of the page per frame. */
import { nextTick, onScopeDispose } from "vue";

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
  /** The rail, and what is displayed beside it: chat, panels, pages. */
  readonly seen: Map<HTMLElement, Box>;
  /** Left edge of what the rail holds. */
  readonly inner: number;
  readonly held: Undo[];
  /** One per panel or rail: turned back within the gesture, it only makes its last move. */
  readonly moves: Map<HTMLElement, Move>;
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
const innerLeft = (rail: Element | null): number =>
  rail?.firstElementChild?.lastElementChild?.getBoundingClientRect().left ?? 0;
const railOfPage = (): HTMLElement | null => document.querySelector("[data-slide-rail]");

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
  onScopeDispose(() => followers.delete(follower), true);
}

/** At the gesture, before the render: where everything is seen; played once the page has its final layout. */
export function openGesture(): Gesture | null {
  if (reducedMotion() || gesture) return gesture;
  const places = new Map<Follower, Box>();
  const held: Undo[] = [];
  for (const f of followers) {
    const el = (f.measured ?? f.block)();
    if (!isShown(el)) continue;
    places.set(f, boxOf(el));
    if (f.hold) held.push(f.hold());
  }
  const rail = railOfPage();
  const shown = [rail, ...(rail?.nextElementSibling?.children ?? [])].filter(isShown);
  const seen = new Map(shown.map((el) => [el, boxOf(el)]));
  // One microtask first: the render this gesture asks for is not queued yet.
  const played = Promise.resolve()
    .then(() => nextTick())
    .then(play);
  gesture = { followers: places, seen, inner: innerLeft(rail), held, moves: new Map(), played };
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

/** Holds a width over the one the component keeps setting, which stays the one to come back to. */
function holdWidth(el: HTMLElement, width: number, state: "slideOut" | "slideFull"): Undo {
  el.style.setProperty("--slide-width", px(width));
  el.dataset[state] = "";
  return () => {
    el.style.removeProperty("--slide-width");
    delete el.dataset[state];
  };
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
  settled: boolean,
  undo: Undo = () => {},
): Animation {
  slides.set(el, { animation, place, undo });
  // Settled: it has its place in the layout. Gone: it waits, out of sight, to be hidden.
  if (settled)
    animation.addEventListener("finish", () => slides.get(el)?.animation === animation && stopSlide(el));
  return animation;
}

/** Opens or closes a panel on the right (MCP, Generation, editor): it comes from its right edge, or goes there above the page already in place. */
export function slidePanel(panel: HTMLElement, entering: boolean): Promise<Animation> {
  let place: Box | null = null;
  let undo: Undo = () => {};
  let from = 0;
  let to = 0;
  return addMove(panel, entering, (g) => {
    const seen = g.seen.get(panel);
    return {
      settle() {
        place = slides.get(panel)?.place ?? seen ?? null;
        stopSlide(panel);
        if (entering) return;
        place ??= boxOf(panel);
        undo = holdWidth(panel, place.width, "slideOut");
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
        if (entering && edge instanceof HTMLElement && "slideEdge" in edge.dataset)
          glide(edge.animate(frames, timing));
        const fill = entering ? "none" : "forwards";
        return begin(panel, panel.animate(frames, { ...timing, fill }), place!, entering, undo);
      },
    };
  });
}

/** Unfolds or folds the rail on the left: held at the width of its content, it uncovers it from its right edge, above the page already in place. */
export function slideRail(rail: HTMLElement, entering: boolean): Promise<Animation> {
  const content = rail.firstElementChild as HTMLElement;
  const page = rail.nextElementSibling;
  const undo: Undo[] = [];
  let place: Box = { left: 0, width: 0 };
  let from = 0;
  let to = 0;
  let shift = 0;
  return addMove(rail, entering, (g) => {
    const seen = g.seen.get(rail);
    return {
      settle: () => stopSlide(rail),
      measure() {
        place = boxOf(rail);
        const full = content.offsetWidth;
        shift = g.inner - innerLeft(rail);
        from = (seen ? seen.left + seen.width - place.left : 0) - full;
        to = place.width - full;
        undo.push(holdWidth(rail, full, "slideFull"), setStyles(rail, { marginRight: px(to) }));
        if (entering && page instanceof HTMLElement) {
          // Widened, the page would carry off what is set on its edge.
          const pinned = [...page.children].filter((el) => getComputedStyle(el).position === "absolute");
          undo.push(widen(page, "Left", to - from));
          for (const el of pinned) undo.push(setStyles(el as HTMLElement, { left: px(to - from) }));
        }
        return Math.abs(to - from);
      },
      start(timing) {
        const options: KeyframeAnimationOptions = { ...timing, fill: "forwards" };
        // The content does not move with its rail: it is uncovered, and only makes up for its new inset.
        const still = content.animate([{ translate: px(shift - from) }, { translate: px(-to) }], options);
        undo.push(() => still.cancel());
        return begin(
          rail,
          rail.animate([{ translate: px(from) }, { translate: px(to) }], options),
          place,
          true,
          () => undo.forEach((f) => f()),
        );
      },
    };
  });
}

/** Adds a move to the gesture in progress; without one (transition played outside a gesture), it is a gesture by itself. */
function addMove(
  el: HTMLElement,
  entering: boolean,
  build: (g: Gesture) => Omit<Move, "entering" | "started">,
): Promise<Animation> {
  return new Promise((started) => {
    const g = openGesture();
    g?.moves.set(el, { entering, started, ...build(g) });
  });
}

/** Duration for the distance to cover: a wide panel glides longer. */
function slideDuration(distance: number, entering: boolean): number {
  const stretch = Math.min(MAX_STRETCH, Math.max(1, distance / REFERENCE_WIDTH));
  return stretch * (entering ? tokenDuration("--duree-longue", 260) : tokenDuration("--duree", 200));
}

/** The page takes its final layout once, everything is read in it, then everything starts from where it was seen. */
function play(): void {
  const g = gesture;
  gesture = null;
  if (!g?.moves.size) return;
  const moves = [...g.moves.values()];
  for (const a of glides.keys()) endGlide(a);
  const rail = railOfPage();
  // Panels and pages this gesture neither opens nor closes; the chat glides by its blocks.
  const beside = [...g.seen].filter(
    ([el]) => el !== rail && !g.moves.has(el) && ![...followers].some((f) => el.contains(f.block()!)),
  );
  for (const [el] of beside) if (!isLeaving(el)) stopSlide(el);
  for (const m of moves) m.settle();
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
  const carried = beside
    .filter(([el]) => isShown(el))
    .map(([el, was]) => ({ el, was, is: boxOf(el) }))
    .filter(({ was, is }) => Math.abs(was.left - is.left) >= 1);
  const duration = Math.max(...moves.map((m) => slideDuration(m.measure(), m.entering)));
  const timing = { duration, easing: panelCurve() };
  for (const m of moves) m.started(m.start(timing));
  for (const { el, was, is } of carried) carry(el, was, is, timing);
  for (const { f, block, was, is, shift, room } of moved) {
    const options = { ...timing, ...(f.pseudo && { pseudoElement: f.pseudo }) };
    const move = block.animate([{ translate: px(shift) }, { translate: "0px" }], options);
    glide(move, room > 0 ? widen(block, "Right", room) : undefined);
    if (f.resized) resize(block, was, is, move, options);
  }
}

const isLeaving = (el: HTMLElement): boolean => "slideOut" in el.dataset;

/** A panel or a page beside what opens or closes: it glides to its new place at its new width, covering what it leaves on its right. One already on its way out keeps its way on the screen. */
function carry(el: HTMLElement, was: Box, is: Box, timing: KeyframeAnimationOptions): void {
  const shift = was.left - is.left;
  const slide = slides.get(el);
  if (slide) {
    const effect = slide.animation.effect as KeyframeEffect;
    const moved = (k: ComputedKeyframe): Keyframe => ({
      translate: px(parseFloat(String(k["translate"])) + shift),
    });
    effect.setKeyframes(effect.getKeyframes().map(moved));
    return;
  }
  const room = was.width - is.width;
  const undo = room < 1 ? [] : [widen(el, "Right", room), holdWidth(el, is.width + room, "slideFull")];
  const animation = el.animate([{ translate: px(shift) }, { translate: "0px" }], timing);
  begin(el, animation, is, true, () => undo.forEach((f) => f()));
}

/** Width of a block that glides, apart from its move: together they would leave the compositor, and a busy page would hold the whole block back. It starts at the very instant the compositor starts the move. */
function resize(
  block: HTMLElement,
  was: Box,
  is: Box,
  move: Animation,
  options: KeyframeAnimationOptions,
): void {
  const width = (b: Box): Keyframe => ({ width: px(b.width), maxWidth: "none", flexShrink: 0 });
  const size = block.animate([width(was), width(is)], options);
  size.pause();
  glide(size);
  move.ready.then(
    () => (size.startTime = move.startTime),
    (err: unknown) => log.debug("[panel] glide interrupted", err),
  );
}
