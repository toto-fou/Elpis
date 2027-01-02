// SPDX-License-Identifier: MIT
/** apps/frontend/src/app/root/scroll.ts — chat thread scrolling: the user's gesture (scrolling up stops auto-follow), distance to the bottom, lock of programmatic scrolls. */
import { ref, watch } from "vue";
import type { Ref } from "vue";

import { isHeartbeatActive } from "../../utils/heartbeat";

const FAR_FROM_BOTTOM_PX = 240;
// 1.5 s covers the worst programmatic scroll seen (Monaco reveal on a large file).
const LOCK_MS = 1500;

interface ScrollSource {
  readonly container: () => HTMLElement | null | undefined;
  readonly isUserScrolling: Ref<boolean>;
  onChatScroll?: () => unknown;
}

export function createChatScroll(source: ScrollSource) {
  // A boolean (threshold) rather than a distance: the root re-renders only when it flips.
  const chatAwayFromBottom = ref(false);
  let lockedUntil = 0;
  let lastTop = 0;
  let touchY = 0;
  let detach: (() => void) | null = null;

  const distanceToBottom = (el: HTMLElement): number => el.scrollHeight - el.scrollTop - el.clientHeight;

  function attach(el: HTMLElement): () => void {
    lastTop = el.scrollTop;
    let stuck = distanceToBottom(el) <= 4;
    let thumbHeld = false;
    const onScroll = (): void => {
      // Position always tracked, even while locked: the "scroll down" button and sticking to the bottom depend on it.
      const distance = distanceToBottom(el);
      const wentUp = el.scrollTop < lastTop;
      lastTop = el.scrollTop;
      // The thread may have grown since this scroll: only going up leaves its bottom.
      stuck = distance <= 4 || (stuck && !wentUp);
      chatAwayFromBottom.value = distance > FAR_FROM_BOTTOM_PX;
      if (Date.now() < lockedUntil) {
        // Scrollbar held and dragged up: a gesture, even during a stream's lock.
        if (thumbHeld && wentUp && distance > 4 && canScroll()) source.isUserScrolling.value = true;
        // User gesture during the lock: the virtual window follows the view.
        if (source.isUserScrolling.value) source.onChatScroll?.();
        return;
      }
      if (wentUp && distance > 120) source.isUserScrolling.value = true;
      else if (distance <= 30) source.isUserScrolling.value = false;
      source.onChatScroll?.();
    };
    // User intent (wheel, touch, keyboard): stops following even during a stream's lock.
    const canScroll = (): boolean => el.scrollHeight > el.clientHeight + 10;
    const onWheel = (e: WheelEvent): void => {
      if (e.deltaY < 0 && canScroll()) source.isUserScrolling.value = true;
    };
    const onTouchStart = (e: TouchEvent): void => {
      touchY = e.touches[0]?.clientY ?? 0;
    };
    const onTouchMove = (e: TouchEvent): void => {
      if ((e.touches[0]?.clientY ?? 0) - touchY > 10 && canScroll()) source.isUserScrolling.value = true;
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "PageUp" || e.key === "Home" || e.key === "ArrowUp") source.isUserScrolling.value = true;
    };
    // A press whose target is the container itself is a press on its scrollbar (or margin).
    const onPointerDown = (e: PointerEvent): void => {
      thumbHeld = e.target === el;
      if (thumbHeld) window.addEventListener("pointermove", onPointerMove, { passive: true });
    };
    const onPointerUp = (): void => {
      thumbHeld = false;
      window.removeEventListener("pointermove", onPointerMove);
    };
    // Lost release (button let go outside the window): a move with no button pressed counts as a release.
    const onPointerMove = (e: PointerEvent): void => {
      if (e.buttons === 0) onPointerUp();
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    el.addEventListener("wheel", onWheel, { passive: true });
    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: true });
    el.addEventListener("keydown", onKey);
    el.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    // Content grows or shrinks with no scroll event: viewport and column are observed; stuck to the bottom, the thread stays there in the same frame (during the stream's glide the heartbeat writes).
    const observer = new ResizeObserver(() => {
      if (isHeartbeatActive()) return;
      if (stuck && !source.isUserScrolling.value && distanceToBottom(el) > 4) el.scrollTop = el.scrollHeight;
      chatAwayFromBottom.value = distanceToBottom(el) > FAR_FROM_BOTTOM_PX;
    });
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    chatAwayFromBottom.value = distanceToBottom(el) > FAR_FROM_BOTTOM_PX;
    return () => {
      el.removeEventListener("scroll", onScroll);
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("keydown", onKey);
      el.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      window.removeEventListener("pointermove", onPointerMove);
      observer.disconnect();
    };
  }

  // A recreated element is re-attached; the old one is detached first (no duplicate listeners).
  watch(source.container, (el) => {
    detach?.();
    detach = el ? attach(el) : null;
  });

  /** Programmatic scrolls (bottom of the thread, reveal in the editor): not taken for a gesture. */
  function lockAutoScroll(): void {
    lockedUntil = Date.now() + LOCK_MS;
  }

  return { chatAwayFromBottom, lockAutoScroll };
}
