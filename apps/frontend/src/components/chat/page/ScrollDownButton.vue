<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/ScrollDownButton.vue — "scroll down" button above the composer: jump up to one screen from the bottom, then a short slide (immediate under reduced motion). -->
<script setup lang="ts">
import { nextTick, useTemplateRef } from "vue";

import { CHAT_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { followSlidePanels } from "../../../features/common/glide";
import { t } from "../../../platform/i18n";
import { reducedMotion } from "../../../utils/dom";

const conv = useDomain(CHAT_DOMAIN_KEY);
const btn = useTemplateRef<HTMLButtonElement>("button");
followSlidePanels({ block: () => btn.value, anchor: () => "center" });
const GESTURES = ["wheel", "touchstart", "touchmove", "pointerdown", "keydown"] as const;
const TOP_KEYS = new Set(["PageUp", "Home", "ArrowUp"]);
let interrupt: (() => void) | null = null;

// Slide over the last screen toward the real bottom (re-read each frame); only an intent to scroll up interrupts it.
function slide(thread: HTMLElement, from: number, done: () => void): () => void {
  const g = globalThis;
  const duration =
    parseFloat(g.getComputedStyle(g.document.documentElement).getPropertyValue("--duree-longue")) || 260;
  const t0 = g.performance.now();
  let active = true;
  let keyY = 0;
  const drop = (): void => {
    active = false;
    for (const gesture of GESTURES) thread.removeEventListener(gesture, onGesture);
  };
  // Same intents as the thread (app/root/defilement.ts); interrupted near the bottom, tracking resumes anyway.
  const onGesture = (e: Event): void => {
    const y = (e as TouchEvent).touches?.[0]?.clientY ?? 0;
    if (e.type === "touchstart") keyY = y;
    const raised =
      (e.type === "wheel" && (e as WheelEvent).deltaY < 0) ||
      (e.type === "touchmove" && y - keyY > 10) ||
      (e.type === "keydown" && TOP_KEYS.has((e as KeyboardEvent).key)) ||
      (e.type === "pointerdown" && e.target === thread);
    if (!raised) return;
    drop();
    if (thread.scrollHeight - thread.scrollTop - thread.clientHeight <= 30) done();
  };
  for (const gesture of GESTURES) thread.addEventListener(gesture, onGesture, { passive: true });
  thread.scrollTop = from;
  const step = (t: number): void => {
    if (!active) return;
    const u = Math.min(1, (t - t0) / duration);
    thread.scrollTop = from + (thread.scrollHeight - thread.clientHeight - from) * (1 - (1 - u) ** 3);
    if (u < 1) {
      g.requestAnimationFrame(step);
      return;
    }
    drop();
    done();
  };
  g.requestAnimationFrame(step);
  return drop;
}

// Jump by scrollToBottom (tail mounted, lock set), then slide with tracking cut: the stream heartbeat resumes at the end.
async function descend(): Promise<void> {
  interrupt?.();
  const thread = btn.value?.closest("main")?.querySelector<HTMLElement>(".elpis-fil") ?? null;
  const before = thread?.scrollTop ?? 0;
  conv.isUserScrolling = false;
  conv.scrollToBottom(true);
  if (!thread || reducedMotion()) return;
  conv.isUserScrolling = true;
  await nextTick();
  const from = Math.max(before, thread.scrollHeight - 2 * thread.clientHeight);
  interrupt = slide(thread, from, () => (conv.isUserScrolling = false));
}
</script>

<template>
  <transition name="fade">
    <button
      v-if="conv.messages.length >= 3 && conv.chatAwayFromBottom"
      ref="button"
      type="button"
      :title="t('chat:page.scroll_down.label')"
      :aria-label="t('chat:page.scroll_down.label')"
      :style="{ bottom: conv.scrollBtnBottom + 'px' }"
      class="absolute left-1/2 -translate-x-1/2 z-30 w-9 h-9 bg-white border border-slate-200 rounded-full shadow-lg flex items-center justify-center text-slate-500 hover:text-blue-600 hover:border-blue-300 transition-all"
      @click="descend"
    >
      <i class="ph ph-arrow-down text-base" aria-hidden="true"></i>
    </button>
  </transition>
</template>
