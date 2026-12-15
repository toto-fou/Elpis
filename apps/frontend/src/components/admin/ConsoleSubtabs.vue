<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ConsoleSubtabs.vue — sub-tab selector of a console page, dot on the modified tab. -->
<script setup lang="ts">
import type { DisplayedTab } from "../../features/admin/tabs";
import { t } from "../../platform/i18n";

const props = defineProps<{ tabs: readonly DisplayedTab[]; label: string; page: string }>();
const chosen = defineModel<string>({ required: true });

function onKeyboard(ev: KeyboardEvent): void {
  const step = ev.key === "ArrowRight" ? 1 : ev.key === "ArrowLeft" ? -1 : 0;
  if (!step && ev.key !== "Home" && ev.key !== "End") return;
  ev.preventDefault();
  const n = props.tabs.length;
  const i = props.tabs.findIndex((o) => o.id === chosen.value);
  const target = ev.key === "Home" ? 0 : ev.key === "End" ? n - 1 : (i + step + n) % n;
  const nextTab = props.tabs[target];
  if (!nextTab) return;
  chosen.value = nextTab.id;
  const buttons = (ev.currentTarget as HTMLElement).querySelectorAll<HTMLElement>("[role=tab]");
  buttons[target]?.focus();
}
</script>

<template>
  <div class="adm-onglets" role="tablist" :aria-label="label" @keydown="onKeyboard">
    <button
      v-for="o in tabs"
      :id="'onglet-bouton-' + page + '-' + o.id"
      :key="o.id"
      type="button"
      role="tab"
      class="adm-onglets__btn"
      :class="{ 'is-active': chosen === o.id }"
      :aria-selected="chosen === o.id ? 'true' : 'false'"
      :aria-controls="'onglet-' + page + '-' + o.id"
      :tabindex="chosen === o.id ? 0 : -1"
      @click="chosen = o.id"
    >
      {{ o.label }}
      <span
        v-if="o.changed"
        class="adm-onglets__point"
        :title="t('admin:common.modified')"
        aria-hidden="true"
      ></span>
      <span v-if="o.changed" class="sr-only"> {{ t("admin:common.modified_paren") }}</span>
    </button>
  </div>
</template>
