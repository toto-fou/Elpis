<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/common/TransitionMenu.vue — opening and closing of a floating menu: "popover" downwards, "popover-up" if it is anchored at the bottom; the leaving menu is inert and drops focus, as if it were already removed. -->
<script setup lang="ts">
const props = defineProps<{ up?: boolean }>();

/** The leaving menu takes no more focus or keyboard; the focus it held falls back on the page. */
function leave(el: Element): void {
  el.setAttribute("inert", "");
  const active = globalThis.document.activeElement;
  if (active instanceof HTMLElement && el.contains(active)) active.blur();
}

/** A reopened menu (v-show) becomes active again. */
function enter(el: Element): void {
  el.removeAttribute("inert");
}
</script>

<template>
  <Transition :name="props.up ? 'popover-up' : 'popover'" @before-enter="enter" @before-leave="leave">
    <slot></slot>
  </Transition>
</template>
