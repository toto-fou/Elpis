<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/editor/DropdownMenu.vue — dropdown menu of the skin-linked editor: trigger provided, arrows, Home/End, Escape returns focus, click outside or on an entry closes it. -->
<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from "vue";

import { activeElement, pushLayer, keepInFrame } from "../../features/editor/layers";
import TransitionMenu from "../common/TransitionMenu.vue";

const props = withDefaults(
  defineProps<{ label: string; side?: "left" | "right"; direction?: "down" | "up"; width?: string }>(),
  { side: "left", direction: "down", width: undefined },
);
/** Position modifiers of the menu in the skin's stylesheet. */
const SIDE_CLASS = { left: "gauche", right: "droite" } as const;
const DIRECTION_CLASS = { down: "bas", up: "haut" } as const;
const open = defineModel<boolean>({ default: false });
const root = ref<HTMLElement | null>(null);
const menu = ref<HTMLElement | null>(null);

function entries(): HTMLElement[] {
  return menu.value
    ? Array.from(menu.value.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)'))
    : [];
}

// Open, the menu is the top layer for Escape (global cascade).
let remove: (() => void) | null = null;
watch(open, (o) => {
  remove?.();
  remove = o ? pushLayer(() => close()) : null;
  if (o)
    void nextTick(() => {
      keepInFrame(menu.value);
      first()?.focus();
    });
});

/** Entry that gets focus: the checked choice of a choice menu only, else the first. */
function first(): HTMLElement | undefined {
  const l = entries();
  const choice = l.every((x) => x.getAttribute("role") === "menuitemradio");
  return (choice ? l.find((x) => x.getAttribute("aria-checked") === "true") : undefined) ?? l[0];
}
onBeforeUnmount(() => remove?.());

function close(restoreFocus = true): void {
  open.value = false;
  if (restoreFocus) root.value?.querySelector<HTMLElement>("[aria-haspopup]")?.focus();
}

function toggle(): void {
  open.value = !open.value;
}

function keyDown(e: KeyboardEvent): void {
  const l = entries();
  const i = l.indexOf(activeElement() as HTMLElement);
  const go = (j: number): void => {
    e.preventDefault();
    l[(j + l.length) % l.length]?.focus();
  };
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    close();
  } else if (e.key === "ArrowDown") go(i + 1);
  else if (e.key === "ArrowUp") go(i < 0 ? -1 : i - 1);
  else if (e.key === "Home") go(0);
  else if (e.key === "End") go(-1);
  else if (e.key === "Tab") close(false);
}

/** A chosen entry closes the menu, except those marked `data-garder`. */
function clickInside(e: MouseEvent): void {
  const target = (e.target as HTMLElement | null)?.closest?.('[role^="menuitem"]');
  if (target && !target.hasAttribute("data-garder")) close(false);
}
</script>

<template>
  <div ref="root" class="ed2-ancre">
    <slot name="trigger" :open="open" :toggle="toggle"></slot>
    <div v-if="open" class="ed2-capture" @click="close(false)" @contextmenu.prevent="close(false)"></div>
    <TransitionMenu :up="props.direction === 'up'">
      <div
        v-if="open"
        ref="menu"
        role="menu"
        :aria-label="props.label"
        class="ed2-menu"
        :class="['ed2-menu--' + SIDE_CLASS[props.side], 'ed2-menu--' + DIRECTION_CLASS[props.direction]]"
        :style="props.width ? { width: props.width } : undefined"
        @keydown="keyDown"
        @click="clickInside"
      >
        <slot :close="close"></slot>
      </div>
    </TransitionMenu>
  </div>
</template>
