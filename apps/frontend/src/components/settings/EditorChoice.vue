<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/EditorChoice.vue — editor choice in Appearance (depending on the skin or classic), label above, explanation below. -->
<script setup lang="ts">
import { computed } from "vue";

import { NO_SKIN_EDITOR_HELP, EDITOR_UI_CHOICES, readEditorUi } from "../../features/editor/interface";
import type { EditorUi } from "../../features/editor/interface";
import { useSettingsDomain } from "../../features/settings/domain";
import { t } from "../../platform/i18n";

defineProps<{ fieldId: string }>();

const settings = useSettingsDomain();
const choice = computed(() => readEditorUi(settings.settings));
const help = computed(() => {
  if (choice.value === "skin" && !settings.currentSkin.editor_css_url) return t(NO_SKIN_EDITOR_HELP);
  const found = EDITOR_UI_CHOICES.find((c) => c.value === choice.value);
  return found ? t(found.help) : "";
});

function choose(e: Event): void {
  settings.settings.editor_ui = (e.target as HTMLSelectElement).value as EditorUi;
}
</script>

<template>
  <div>
    <label :for="fieldId" class="block text-xs font-medium text-slate-600 mb-2">{{
      t("settings:appearance.editor.label")
    }}</label>
    <select
      :id="fieldId"
      class="set-select w-full"
      :value="choice"
      :aria-describedby="fieldId + '-aide'"
      @change="choose"
    >
      <option v-for="c in EDITOR_UI_CHOICES" :key="c.value" :value="c.value">{{ t(c.label) }}</option>
    </select>
    <p :id="fieldId + '-aide'" class="text-xs text-slate-500 mt-1.5 leading-snug">{{ help }}</p>
  </div>
</template>
