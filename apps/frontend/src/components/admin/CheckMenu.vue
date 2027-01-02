<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/CheckMenu.vue — list that unfolds on boxes to tick, or on names of which one is taken, closed on what is chosen; once they are many, a field narrows them. -->
<script setup lang="ts" generic="V extends string | number">
import { computed, ref } from "vue";

import { t } from "../../platform/i18n";
import MenuBox from "../common/MenuBox.vue";
import SideMenu from "./SideMenu.vue";

const props = defineProps<{
  label: string;
  options: readonly { readonly value: V; readonly text: string; readonly title?: string }[];
  chosen: readonly V[];
  /** One name at a time, a choice closing the list. */
  single?: boolean;
  /** What the closed list says instead of what is chosen. */
  words?: string | undefined;
}>();
defineEmits<{ toggle: [value: V] }>();
const MANY = 12;
const typed = ref("");
const shown = computed(() => {
  const wanted = typed.value.trim().toLowerCase();
  return props.options.filter((o) => o.text.toLowerCase().includes(wanted));
});
const said = computed(
  () =>
    props.words ??
    (props.options
      .filter((o) => props.chosen.includes(o.value))
      .map((o) => o.text)
      .join(", ") ||
      t("admin:settings.none")),
);
</script>

<template>
  <SideMenu
    class="set-select ck-button"
    below
    :label="label"
    :aria-label="`${label}, ${said}`"
    :title="said"
    @closed="typed = ''"
  >
    <template #button>
      <span>{{ said }}</span><i class="ph ph-caret-down" aria-hidden="true"></i>
    </template>
    <input
      v-if="options.length > MANY"
      v-model="typed"
      type="search"
      class="set-input ck-words"
      :placeholder="t('admin:settings.filter')"
      :aria-label="t('admin:settings.filter')"
      @mousedown.stop
      @keydown.left.stop
    />
    <button
      v-for="o in shown"
      :key="o.value"
      type="button"
      :role="single ? 'menuitemradio' : 'menuitemcheckbox'"
      class="adm-menu__item"
      :aria-checked="chosen.includes(o.value)"
      :title="o.title"
      @click="$emit('toggle', o.value)"
    >
      <MenuBox v-if="!single" :checked="chosen.includes(o.value)" />
      <span>{{ o.text }}</span>
      <i v-if="single && chosen.includes(o.value)" class="ph ph-check" aria-hidden="true"></i>
    </button>
  </SideMenu>
</template>
