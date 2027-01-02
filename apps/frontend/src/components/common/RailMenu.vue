<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/common/RailMenu.vue — button of a rail (more pages, account) and the bubble it opens, beside the rail, or above the button with `up`: arrows, focus given then taken back; an entry, Escape or a press outside closes it. -->
<script setup lang="ts">
import { nextTick, ref, useTemplateRef, watch } from "vue";

import { useLayer } from "../../utils/layers";
import { focusFirst, navigateMenu } from "../../utils/menu-keyboard";
import TransitionMenu from "./TransitionMenu.vue";

defineOptions({ inheritAttrs: false });
defineProps<{ label: string; up?: boolean }>();
const isOpen = ref(false);
const top = ref(0);
const root = useTemplateRef<HTMLElement>("root");
const button = useTemplateRef<HTMLButtonElement>("button");
const menu = useTemplateRef<HTMLElement>("menu");

/** The menu starts at the height of its button, and follows it while the pages scroll. */
function place(): void {
  top.value = button.value!.getBoundingClientRect().top;
}
watch(isOpen, (open, _, onCleanup) => {
  if (!open) return;
  place();
  const { document } = globalThis;
  document.addEventListener("scroll", place, true);
  document.addEventListener("pointerdown", onPress, true);
  onCleanup(() => {
    document.removeEventListener("scroll", place, true);
    document.removeEventListener("pointerdown", onPress, true);
  });
});

/** Opens the menu, the focus on its first entry, or on the whole menu after a click: no entry then looks chosen. */
async function open(clicked = false): Promise<void> {
  isOpen.value = true;
  await nextTick();
  if (clicked) menu.value?.focus();
  else focusFirst(menu.value);
}

/** Closes the menu, the focus back on its button. */
function leave(): void {
  isOpen.value = false;
  button.value?.focus();
}
useLayer(() => isOpen.value, leave);

/** Arrows open the menu then move in it; the left one and Tab leave it. */
function onKey(e: KeyboardEvent): void {
  if (e.key === "Tab") isOpen.value = false;
  else if (isOpen.value && e.key === "ArrowLeft") leave();
  else if (isOpen.value && menu.value) navigateMenu(e, menu.value);
  else if (e.key.startsWith("Arrow")) {
    e.preventDefault();
    void open();
  }
}

/** The menu closes before its entry acts: the window it opens gives the focus back to the button. */
function choose(e: Event): void {
  if ((e.target as Element).closest('[role="menuitem"]')) leave();
}

/** A press elsewhere closes the menu, the focus going elsewhere too: a frame of the page tells nothing of its presses. */
function elsewhere(target: EventTarget | null): void {
  if (!root.value?.contains(target as Node | null)) isOpen.value = false;
}
const onPress = (e: Event): void => elsewhere(e.target);
</script>

<template>
  <div ref="root" @focusout="elsewhere($event.relatedTarget)" @keydown="onKey">
    <button
      ref="button"
      type="button"
      v-bind="$attrs"
      aria-haspopup="menu"
      :aria-expanded="isOpen"
      @mousedown.prevent
      @click="isOpen ? leave() : open($event.detail > 0)"
    >
      <slot name="button"></slot>
    </button>
    <TransitionMenu :up="up">
      <div
        v-if="isOpen"
        ref="menu"
        role="menu"
        tabindex="-1"
        :aria-label="label"
        class="menu-ancre-gauche elpis-bubble"
        :class="{ 'elpis-bubble--up': up }"
        :style="up ? null : { top: `${top - 7}px`, '--tip-top': '16px' }"
        @mousedown.prevent
        @click.capture="choose"
      >
        <slot></slot>
      </div>
    </TransitionMenu>
  </div>
</template>
