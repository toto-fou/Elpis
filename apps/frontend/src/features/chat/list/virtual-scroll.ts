// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/list/virtual-scroll.ts — windowing of long chats (above 30 messages): margin bounded in messages and view heights, off-view messages mounted at rest, spacers, height measurement, reliable jump to a message, wake-ups grouped into the bubble they continue. */
import type {
  computed as ComputedFn,
  nextTick as NextTick,
  onScopeDispose as OnScopeDispose,
  ref as RefFn,
  Ref,
  watch as WatchFn,
} from "vue";

import { absorbs, bubbleHead } from "./grouping.ts";
import type { GroupableMessage } from "./grouping.ts";

export const VIRTUAL_THRESHOLD = 30;
const VIRTUAL_MARGIN = 10;
const DEFAULT_HEIGHT = 180;
const GAP = 32;
// Stream tail: at most this many messages mounted at the bottom of the thread.
const TAIL_MAX = VIRTUAL_MARGIN * 2 + 5;
// Opening a chat (and returning to the bottom): only the last messages in the first frame, the rest at rest.
const FIRST_FRAME = 8;
// Margins in view heights: below HARD_MARGIN mounting happens within the frame, up to REST_MARGIN at rest.
const HARD_MARGIN = 1;
const REST_MARGIN = 3;

interface ScrollVue {
  ref: typeof RefFn;
  computed: typeof ComputedFn;
  watch: typeof WatchFn;
  nextTick: typeof NextTick;
  onScopeDispose?: typeof OnScopeDispose;
}

export type ListMessage = GroupableMessage;

/** Rendered row: one message, and the wake-ups and replies that continue its bubble (`suite`). */
export interface ListEntry {
  msg: ListMessage;
  idx: number;
  suite?: readonly ListEntry[];
}

export interface ScrollRefs {
  messages: Ref<readonly ListMessage[]>;
  chatContainer: Ref<HTMLElement | null>;
  isUserScrolling: Ref<boolean>;
}

interface ScrollCtx {
  _lockAutoScroll?: () => void;
}

export interface JumpOptions {
  offset?: number | null;
  highlight?: boolean;
  /** Selector of the place to reach inside the message; its top when it has none. */
  place?: string;
}

export function createVirtualScroll(vue: ScrollVue, refs: ScrollRefs, ctx?: ScrollCtx | null) {
  const { ref, computed, watch, nextTick } = vue;
  const onScopeDispose = vue.onScopeDispose || ((_: () => void) => {});
  const { messages, chatContainer, isUserScrolling } = refs;
  const c: ScrollCtx = ctx || {};
  const lock = (): void => c._lockAutoScroll?.();

  const heights: number[] = [];
  const vsTopPad = ref(0);
  const vsBotPad = ref(0);
  const start = ref(0);
  const end = ref(0);
  /** Message highlighted after a jump: the row (MessageChat component) reads this index. */
  const vsFlashIdx = ref<number | null>(null);
  let raf: number | null = null;
  /** Cancels the planned idle mount (null: none). */
  let idle: (() => void) | null = null;
  /** Small chat being opened: the window applies below the threshold until it covers the whole thread. */
  const opening = ref(false);
  let jumpSeq = 0;
  let jumping = false;
  let flashTimer: ReturnType<typeof setTimeout> | null = null;

  const head = (i: number): number => bubbleHead(messages.value, i);
  // A grouped message has no height or gap of its own: its bubble head carries them.
  const heightOf = (i: number): number =>
    absorbs(messages.value, i) ? 0 : (heights[i] || DEFAULT_HEIGHT) + GAP;
  function sumTo(from: number, to: number): number {
    let h = 0;
    for (let i = from; i < to; i++) h += heightOf(i);
    return h;
  }
  // Message covering the pixel `px` of the thread (measured heights, otherwise estimated).
  function rankAt(px: number): number {
    const total = messages.value.length;
    for (let i = 0, acc = 0; i < total; i++) if ((acc += heightOf(i)) > px) return i;
    return Math.max(0, total - 1);
  }
  /** Window [start, end): the view and `margin` pixels on each side, at most VIRTUAL_MARGIN messages on each side. */
  function windowOf(st: number, vh: number, margin: number): [number, number] {
    const total = messages.value.length;
    return [
      Math.max(rankAt(st) - VIRTUAL_MARGIN, rankAt(st - margin)),
      Math.min(total, rankAt(st + vh) + VIRTUAL_MARGIN + 1, rankAt(st + vh + margin) + 1),
    ];
  }

  function measure(): void {
    if (!chatContainer.value) return;
    chatContainer.value.querySelectorAll<HTMLElement>("[data-vs-idx]").forEach((el) => {
      const i = parseInt(el.dataset.vsIdx ?? "", 10);
      if (!isNaN(i)) heights[i] = el.offsetHeight;
    });
  }

  function setWindow(s: number, e: number, total: number): void {
    s = head(s);
    while (e < total && absorbs(messages.value, e)) e++;
    start.value = s;
    end.value = e;
    vsTopPad.value = sumTo(0, s);
    vsBotPad.value = sumTo(e, total);
  }

  // Thread stuck to the bottom: the tail belongs to _vsEnsureTail; the position read in the DOM may precede the sticking.
  const stickToBottom = (): boolean => !isUserScrolling.value && end.value === messages.value.length;

  /** Within the frame: only the missing minimal margin is mounted (jump, fast scroll), the rest waits for rest. */
  function recompute(): void {
    const total = messages.value.length;
    const cont = chatContainer.value;
    if (!cont || (total <= VIRTUAL_THRESHOLD && !opening.value)) {
      opening.value = false;
      setWindow(0, total, total);
      return;
    }
    const vh = cont.clientHeight;
    const [s, e] = windowOf(cont.scrollTop, vh, HARD_MARGIN * vh);
    if (!stickToBottom() && (start.value > head(s) || end.value < e)) {
      const guard = start.value < e && end.value > s;
      setWindow(guard ? Math.min(s, start.value) : s, guard ? Math.max(e, end.value) : e, total);
      // Rows set on estimated heights: measured as soon as rendered, the view is completed before being painted.
      void nextTick(() => {
        measure();
        recompute();
      });
    }
    planIdle();
  }

  /** One step at rest: the window gains a message toward the reading window (the least covered side), loses those out of the margin; true if more to do. */
  function step(): boolean {
    const total = messages.value.length;
    const cont = chatContainer.value;
    if (total > VIRTUAL_THRESHOLD) opening.value = false;
    if (!cont || jumping || (total <= VIRTUAL_THRESHOLD && !opening.value)) return false;
    measure();
    const vh = cont.clientHeight;
    const st = stickToBottom() ? Math.max(0, sumTo(0, total) - vh) : cont.scrollTop;
    const [bs, be] = opening.value ? [0, total] : windowOf(st, vh, Infinity);
    const [vs, ve] = opening.value ? [0, total] : windowOf(st, vh, REST_MARGIN * vh);
    let s = Math.max(start.value, bs);
    let e = Math.min(end.value, be);
    if (s >= e) [s, e] = [vs, ve];
    else if (s > vs && (e >= ve || st - sumTo(0, s) < sumTo(0, e) - st - vh)) s--;
    else if (e < ve) e++;
    const [d0, f0] = [start.value, end.value];
    setWindow(s, e, total);
    if (opening.value && start.value === 0 && end.value === total) opening.value = false;
    return (start.value !== d0 || end.value !== f0) && (start.value > head(vs) || end.value < ve);
  }

  /** Mounting at rest in time-bounded slices: each step is laid out before measuring the remaining time. */
  async function whenIdle(deadline: Pick<IdleDeadline, "timeRemaining">): Promise<void> {
    idle = null;
    while (step()) {
      await nextTick();
      chatContainer.value?.getBoundingClientRect();
      if (deadline.timeRemaining() < 4) return planIdle();
    }
  }

  function planIdle(): void {
    if (idle) return;
    if (typeof requestIdleCallback === "function") {
      const id = requestIdleCallback((d) => void whenIdle(d), { timeout: 200 });
      idle = () => cancelIdleCallback(id);
    } else {
      const id = setTimeout(() => void whenIdle({ timeRemaining: () => 0 }), 50);
      idle = () => clearTimeout(id);
    }
  }

  function cancelIdle(): void {
    idle?.();
    idle = null;
  }

  /** The window set is painted first, its margin comes at the rest that follows. */
  function idleAfterPaint(): void {
    cancelIdle();
    const id = requestAnimationFrame(() => {
      idle = null;
      planIdle();
    });
    idle = () => cancelAnimationFrame(id);
  }

  function onChatScroll(): void {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = null;
      if (messages.value.length > VIRTUAL_THRESHOLD || opening.value) measure();
      recompute();
    });
  }

  // Stable entry per message (same object while the message, its rank and its continuation do not change): a flush does not reallocate the whole window.
  const entryCache = new WeakMap<object, ListEntry>();
  function entryOf(m: ListMessage, idx: number, suite?: ListEntry[]): ListEntry {
    const fresh = (): ListEntry => (suite ? { msg: m, idx, suite } : { msg: m, idx });
    if (!m || typeof m !== "object") return fresh();
    const cached = entryCache.get(m);
    const sameSuite =
      cached?.suite === suite ||
      (!!cached?.suite &&
        !!suite &&
        cached.suite.length === suite.length &&
        cached.suite.every((x, k) => x === suite[k]));
    if (cached && cached.idx === idx && sameSuite) return cached;
    const created = fresh();
    entryCache.set(m, created);
    return created;
  }

  const visibleMessages = computed(() => {
    const msgs = messages.value;
    const total = msgs.length;
    const virtual = total > VIRTUAL_THRESHOLD || opening.value;
    const e = virtual ? Math.min(end.value, total) : total;
    const out: ListEntry[] = [];
    let i = virtual ? head(start.value) : 0;
    while (i < e) {
      let j = i + 1;
      const suite: ListEntry[] = [];
      for (; j < total && absorbs(msgs, j); j++) suite.push(entryOf(msgs[j] as ListMessage, j));
      out.push(entryOf(msgs[i] as ListMessage, i, suite.length ? suite : undefined));
      i = j;
    }
    return out;
  });

  const lastAssistantIdx = computed(() => {
    const msgs = messages.value;
    for (let i = msgs.length - 1; i >= 0; i--) if (msgs[i]?.role === "assistant") return i;
    return -1;
  });

  function cancelRaf(): void {
    if (raf) {
      cancelAnimationFrame(raf);
      raf = null;
    }
  }

  function _vsReset(): void {
    cancelRaf();
    cancelIdle();
    opening.value = false;
    jumpSeq++;
    jumping = false;
    heights.length = 0;
    start.value = 0;
    end.value = 0;
    vsTopPad.value = 0;
    vsBotPad.value = 0;
  }

  /** Window set on the tail BEFORE the first render of a loaded chat: the last messages in the first frame, the rest at rest after it. */
  function _vsInitTail(total: number): void {
    cancelIdle();
    opening.value = total > FIRST_FRAME && total <= VIRTUAL_THRESHOLD;
    setWindow(Math.max(0, total - FIRST_FRAME), total, total);
    if (total > FIRST_FRAME) idleAfterPaint();
  }

  /** Visible tail during the stream: only added messages are mounted (at most TAIL_MAX); fast guard, called at each flush. */
  function _vsEnsureTail(): void {
    const total = messages.value.length;
    if (total <= VIRTUAL_THRESHOLD && !opening.value) return;
    const far = end.value <= total - FIRST_FRAME;
    const s = far ? total - FIRST_FRAME : Math.max(start.value, total - TAIL_MAX);
    if (start.value === head(s) && end.value === total) return;
    setWindow(s, total, total);
    if (far) idleAfterPaint();
  }

  function flash(idx: number): void {
    if (flashTimer) clearTimeout(flashTimer);
    vsFlashIdx.value = idx;
    flashTimer = setTimeout(() => {
      flashTimer = null;
      vsFlashIdx.value = null;
    }, 1200);
  }

  function correct(idx: number, opts: JumpOptions, seq: number, doFlash: boolean): void {
    const cont = chatContainer.value;
    if (!cont || idx >= messages.value.length) return;
    const row =
      cont.querySelector('[data-vs-idx="' + idx + '"]') || cont.querySelector('[data-vs-part="' + idx + '"]');
    if (!row) return;
    const el = (opts.place && row.querySelector(opts.place)) || row;
    const offset = opts.offset ?? (el === row ? 16 : cont.clientHeight / 3);
    const delta = el.getBoundingClientRect().top - cont.getBoundingClientRect().top - offset;
    if (Math.abs(delta) > 2) {
      lock();
      cont.scrollTop += delta;
    }
    if (doFlash && opts.highlight !== false && seq === jumpSeq) flash(idx);
  }

  /** Jump to a message (outline, search): auto-scroll frozen, anchoring cut, three correction passes. */
  function scrollToMessage(target: number, options?: JumpOptions | null): void {
    const opts = options || {};
    const total = messages.value.length;
    const cont = chatContainer.value;
    if (!cont || total === 0) return;
    const idx = Math.max(0, Math.min(Math.floor(target), total - 1));
    const seq = ++jumpSeq;
    cancelIdle();
    const toEnd = idx === total - 1 && !opts.place;
    jumping = !toEnd;
    if (opening.value) {
      opening.value = false;
      setWindow(0, total, total);
    }
    if (toEnd) {
      isUserScrolling.value = false;
      _vsEnsureTail();
      void nextTick(() => {
        lock();
        if (chatContainer.value) chatContainer.value.scrollTop = chatContainer.value.scrollHeight;
      });
      return;
    }
    isUserScrolling.value = true;
    lock();
    cancelRaf();
    const anchor = cont.style.overflowAnchor;
    cont.style.overflowAnchor = "none";
    if (total > VIRTUAL_THRESHOLD) {
      const inside = idx >= start.value + 2 && idx < end.value - 2;
      if (!inside)
        setWindow(Math.max(0, idx - VIRTUAL_MARGIN), Math.min(total, idx + VIRTUAL_MARGIN + 1), total);
    }
    void nextTick(() => {
      if (seq !== jumpSeq) return;
      measure();
      correct(idx, opts, seq, false);
      requestAnimationFrame(() => {
        if (seq !== jumpSeq) return;
        measure();
        correct(idx, opts, seq, false);
        setTimeout(() => {
          if (seq === jumpSeq) {
            measure();
            correct(idx, opts, seq, true);
            jumping = false;
          }
          cont.style.overflowAnchor = anchor || "";
        }, 250);
      });
    });
  }

  watch(
    () => messages.value.length,
    () => {
      void nextTick(() => {
        measure();
        if (!isUserScrolling.value) _vsEnsureTail();
        else recompute();
      });
    },
  );

  if (typeof ResizeObserver !== "undefined") {
    let ro: ResizeObserver | null = null;
    watch(
      chatContainer,
      (el) => {
        if (ro) {
          ro.disconnect();
          ro = null;
        }
        if (el) {
          ro = new ResizeObserver(() => onChatScroll());
          ro.observe(el);
        }
      },
      { immediate: true },
    );
    onScopeDispose(() => {
      if (ro) {
        ro.disconnect();
        ro = null;
      }
      cancelRaf();
      cancelIdle();
    });
  }

  return {
    visibleMessages,
    vsTopPad,
    vsBotPad,
    vsFlashIdx,
    lastAssistantIdx,
    onChatScroll,
    scrollToMessage,
    _vsReset,
    _vsEnsureTail,
    _vsInitTail,
  };
}
