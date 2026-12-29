<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/editor/DropdownRow.vue — row of a skin-linked editor menu: icon, label (slot), then the shortcut, or the tick once checked; checkable when `checked` is given. -->
<script setup lang="ts">
const { keys = undefined, checked = undefined } = defineProps<{
  icon: string;
  keys?: string;
  checked?: boolean;
}>();
</script>

<template>
  <button
    :role="checked === undefined ? 'menuitem' : 'menuitemcheckbox'"
    class="ed2-menu__item"
    :aria-checked="checked"
  >
    <i :class="['ph', icon]" aria-hidden="true"></i>
    <span class="ed2-menu__libelle"><slot></slot></span>
    <kbd v-if="keys" class="ed2-kbd">{{ keys }}</kbd>
    <i v-else-if="checked" class="ph ph-check" aria-hidden="true"></i>
  </button>
</template>
