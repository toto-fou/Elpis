<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/SideMenu.vue — button and the menu it opens beside itself, or below, over the page: arrows, focus given then taken back; an entry, Escape or a press outside closes it, a box to tick leaves it open. -->
<script setup lang="ts">
import { nextTick, ref, useTemplateRef, watch } from "vue";

import { useLayer } from "../../utils/layers";
import { focusFirst, navigateMenu } from "../../utils/menu-keyboard";
import TransitionMenu from "../common/TransitionMenu.vue";

defineOptions({ inheritAttrs: false });
/** `below`: the menu unfolds under its button, as wide at least. */
const props = defineProps<{ label: string; below?: boolean }>();
const emit = defineEmits<{ closed: [] }>();
/** Space kept between the button, the menu and the edges of the window. */
const GAP = 8;

const isOpen = ref(false);
const at = ref({ left: 0, top: 0 });
/** Widest the button gets while its menu is open: what is ticked there moves nothing. */
const width = ref(0);
const button = useTemplateRef<HTMLButtonElement>("button");
const menu = useTemplateRef<HTMLElement>("menu");

/** Beside the button, on the side that has room; under it on a narrow screen or when asked, above it without room there. */
function place(): void {
  if (!button.value || !menu.value) return;
  const { left, right, top, bottom } = button.value.getBoundingClientRect();
  const { offsetWidth: width, offsetHeight: height } = menu.value;
  const { innerWidth, innerHeight } = globalThis;
  const farthest = innerWidth - width - GAP;
  const beside = right + GAP <= farthest ? right + GAP : left - GAP - width;
  const under = props.below || beside < GAP;
  const lower = bottom + GAP / 2;
  const above = top - GAP / 2 - height;
  const fits = lower + height + GAP <= innerHeight || above < GAP;
  at.value = {
    left: under ? Math.max(GAP, Math.min(left, farthest)) : beside,
    top: Math.max(GAP, Math.min(under ? (fits ? lower : above) : top, innerHeight - height - GAP)),
  };
}
/** Follows its button while the page scrolls, and its own size. */
watch(menu, (el, _, onCleanup) => {
  if (!el) return;
  const { document } = globalThis;
  const sizes = new ResizeObserver(place);
  sizes.observe(el);
  document.addEventListener("scroll", place, true);
  document.addEventListener("pointerdown", onPress, true);
  onCleanup(() => {
    sizes.disconnect();
    document.removeEventListener("scroll", place, true);
    document.removeEventListener("pointerdown", onPress, true);
  });
});
watch(isOpen, (open) => {
  if (!open) emit("closed");
});

/** Opens the menu, the focus on what is chosen, or on the whole menu after a click: no entry then looks pointed at. */
async function open(clicked = false): Promise<void> {
  width.value = button.value?.offsetWidth ?? 0;
  isOpen.value = true;
  await nextTick();
  place();
  const chosen = menu.value?.querySelector<HTMLElement>('[aria-checked="true"]');
  if (clicked) menu.value?.focus();
  else if (chosen) chosen.focus();
  else focusFirst(menu.value);
}
/** Closes the menu, the focus back on its button. */
function leave(): void {
  isOpen.value = false;
  button.value?.focus();
}
useLayer(() => isOpen.value, leave);

/** Arrows open the menu then move in it; the left one and Tab leave it, from its button. */
function onKey(e: KeyboardEvent): void {
  if (!isOpen.value) {
    if (!e.key.startsWith("Arrow")) return;
    e.preventDefault();
    void open();
  } else if (e.key === "Tab" || e.key === "ArrowLeft") leave();
  else if (menu.value) navigateMenu(e, menu.value);
}
/** The menu closes before its entry acts: the window it opens gives the focus back to the button. */
function choose(e: Event): void {
  const entry = (e.target as Element).closest('[role="menuitem"], [role="menuitemradio"]');
  if (entry && !entry.hasAttribute("aria-haspopup")) leave();
}
/** A press elsewhere closes the menu, the focus going elsewhere too. */
function elsewhere(target: EventTarget | null): void {
  if (![button.value, menu.value].some((el) => el?.contains(target as Node | null))) isOpen.value = false;
}
const onPress = (e: Event): void => elsewhere(e.target);
</script>

<template>
  <button
    ref="button"
    type="button"
    v-bind="$attrs"
    :style="{ maxWidth: isOpen ? `${width}px` : undefined }"
    aria-haspopup="menu"
    :aria-expanded="isOpen"
    @mousedown.prevent
    @click="isOpen ? leave() : open($event.detail > 0)"
    @keydown="onKey"
    @focusout="elsewhere($event.relatedTarget)"
  >
    <slot name="button"></slot>
  </button>
  <Teleport to="body">
    <TransitionMenu>
      <div
        v-if="isOpen"
        ref="menu"
        role="menu"
        tabindex="-1"
        :aria-label="label"
        class="sm-menu menu-ancre-gauche"
        :class="{ 'sm-menu--below': below }"
        :style="{
          left: `${at.left}px`,
          top: `${at.top}px`,
          minWidth: below ? `max(13rem, ${width}px)` : undefined,
        }"
        @mousedown.prevent
        @click.capture="choose"
        @keydown="onKey"
        @focusout="elsewhere($event.relatedTarget)"
      >
        <slot></slot>
      </div>
    </TransitionMenu>
  </Teleport>
</template>
