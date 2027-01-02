// SPDX-License-Identifier: MIT
/** apps/frontend/test/root/scroll-stuck.test.ts — thread stuck to its bottom: content that grows without a scroll (enrichment, image, a card above the composer) keeps it there, even between a scroll and its event; scrolled up by the user, it does not move; during a beat of the stream the size observer lets it. */
import { nextTick, ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createChatScroll } from "../../src/app/root/scroll";
import { markHeartbeat } from "../../src/utils/heartbeat";

/** Minimal scroll container: scrollTop bounded as in a browser. */
function container(height: number) {
  let top = 0;
  const listeners = new Map<string, (e?: unknown) => void>();
  const el = {
    scrollHeight: height,
    clientHeight: 600,
    firstElementChild: null,
    get scrollTop() {
      return top;
    },
    set scrollTop(v: number) {
      top = Math.max(0, Math.min(v, el.scrollHeight - el.clientHeight));
    },
    addEventListener: (type: string, f: (e?: unknown) => void) => listeners.set(type, f),
    removeEventListener: () => undefined,
    scrollTo(v: number) {
      el.scrollTop = v;
      listeners.get("scroll")?.();
    },
    press(target: unknown) {
      listeners.get("pointerdown")?.({ target });
    },
  };
  return el;
}

let resized: (() => void) | null = null;

async function mounted(height: number) {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(f: () => void) {
        resized = f;
      }
      observe(): void {}
      disconnect(): void {}
    },
  );
  const el = container(height);
  const isUserScrolling = ref(false);
  const elRef = ref<unknown>(null);
  const followed = { n: 0 };
  const api = createChatScroll({
    container: () => elRef.value as HTMLElement | null,
    isUserScrolling,
    onChatScroll: () => followed.n++,
  });
  elRef.value = el;
  await nextTick();
  return { el, target: elRef.value, isUserScrolling, lock: api.lockAutoScroll, followed };
}

afterEach(() => {
  markHeartbeat(false);
  vi.unstubAllGlobals();
  resized = null;
});

describe("thread stuck to its bottom", () => {
  it("content that grows under a stuck thread keeps it stuck", async () => {
    const { el } = await mounted(2000);
    el.scrollTo(1400);
    el.scrollHeight = 2033;
    resized?.();
    expect(el.scrollTop).toBe(1433);
  });

  it("content that grows between a scroll and its event does not unstick it", async () => {
    const { el } = await mounted(2000);
    el.scrollTo(1400);
    el.scrollHeight = 2018;
    el.scrollTo(1400);
    resized?.();
    expect(el.scrollTop).toBe(1418);
    el.scrollHeight = 2198;
    resized?.();
    expect(el.scrollTop).toBe(1598);
  });

  it("gone up without a gesture (a message shown), it is not brought back", async () => {
    const { el } = await mounted(2000);
    el.scrollTo(1400);
    el.scrollTo(1100);
    el.scrollHeight = 2033;
    resized?.();
    expect(el.scrollTop).toBe(1100);
  });

  it("during a beat of the stream the observer leaves the scroll alone; then it plays its part again", async () => {
    const { el } = await mounted(2000);
    el.scrollTo(1400);
    el.scrollHeight = 2033;
    markHeartbeat(true);
    resized?.();
    expect(el.scrollTop).toBe(1400);
    markHeartbeat(false);
    resized?.();
    expect(el.scrollTop).toBe(1433);
  });

  it("scrollbar dragged up during the lock of a stream: the thread stops following; a programmatic scroll does not stop it", async () => {
    const { el, target, isUserScrolling, lock } = await mounted(3000);
    el.scrollTo(2400);
    lock();
    el.scrollTo(2000);
    expect(isUserScrolling.value).toBe(false);
    el.scrollTo(2400);
    el.press(target);
    el.scrollTo(2100);
    expect(isUserScrolling.value).toBe(true);
    isUserScrolling.value = false;
    el.scrollTo(2400);
    el.press({});
    el.scrollTo(2100);
    expect(isUserScrolling.value).toBe(false);
  });

  it("gesture of the user during the lock: the virtual window follows; a programmatic scroll does not restart it", async () => {
    const { el, isUserScrolling, lock, followed } = await mounted(3000);
    el.scrollTo(2400);
    lock();
    const before = followed.n;
    el.scrollTo(2300);
    expect(followed.n).toBe(before);
    isUserScrolling.value = true;
    el.scrollTo(2000);
    expect(followed.n).toBe(before + 1);
  });

  it("lost release: a move of the pointer with no button pressed gives the scrollbar back", async () => {
    const { el, target, isUserScrolling, lock } = await mounted(3000);
    el.scrollTo(2400);
    lock();
    el.press(target);
    window.dispatchEvent(Object.assign(new Event("pointermove"), { buttons: 1 }));
    el.scrollTo(2300);
    expect(isUserScrolling.value).toBe(true);
    isUserScrolling.value = false;
    el.scrollTo(2400);
    window.dispatchEvent(Object.assign(new Event("pointermove"), { buttons: 0 }));
    el.scrollTo(2100);
    expect(isUserScrolling.value).toBe(false);
  });

  it("scrolled up by the user, the thread does not move when its content grows", async () => {
    const { el, isUserScrolling } = await mounted(2000);
    el.scrollTo(800);
    isUserScrolling.value = true;
    el.scrollHeight = 2033;
    resized?.();
    expect(el.scrollTop).toBe(800);
  });

  it("a few pixels from the bottom with no gesture, a thread that was not stuck is not stuck again", async () => {
    const { el } = await mounted(2000);
    el.scrollTo(1390);
    el.scrollHeight = 2033;
    resized?.();
    expect(el.scrollTop).toBe(1390);
  });
});
