<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/SettingsSubmenu.vue — horizontal bar of the parts of the open tab, one item per component, with the help of the part shown. -->
<script setup lang="ts">
import { computed, ref, useId, watch } from "vue";

import { useSettingsDomain } from "../../features/settings/domain";
import { railEntry } from "../../features/settings/rail";
import { currentSection, sectionLock } from "../../features/settings/sections";
import { t } from "../../platform/i18n";

const settings = useSettingsDomain();
const tab = computed(() => settings.settingsTab);
const sections = computed(() => railEntry(tab.value)?.sections ?? []);
const current = computed(() => currentSection(settings, tab.value));
const title = computed(() => {
  const entry = railEntry(tab.value);
  return entry ? t(entry.label) : "";
});
// Skill detail and form: full frame with their feedback; a tab clicked by mistake would lose the input.
const hidden = computed(() => tab.value === "skills" && !!settings.skillEditMode);
const helpOpen = ref(false);
const helpId = useId();

watch(current, () => {
  helpOpen.value = false;
});

function choose(id: string): void {
  settings.settingsSections[tab.value] = id;
}
</script>

<template>
  <div v-if="sections.length && !hidden" class="elpis-sous-menu" data-sous-menu>
    <div class="elpis-sous-menu__ligne">
      <nav class="elpis-sous-menu__liste" :aria-label="t('settings:submenu.parts_of', { title })">
        <button
          v-for="s in sections"
          :key="s.id"
          type="button"
          class="elpis-sous-menu__item"
          :aria-current="current?.id === s.id ? 'page' : undefined"
          :data-section="s.id"
          @click="choose(s.id)"
        >
          <i class="ph" :class="s.icon" aria-hidden="true"></i>
          {{ t(s.label) }}
          <template v-if="sectionLock(settings, tab, s.id)">
            <i class="ph ph-lock-simple" aria-hidden="true"></i>
            <span class="sr-only">{{ t("settings:submenu.unavailable") }}</span>
          </template>
        </button>
      </nav>
      <button
        type="button"
        class="elpis-sous-menu__aide"
        :aria-expanded="helpOpen ? 'true' : 'false'"
        :aria-controls="helpId"
        :title="t('settings:help.show')"
        data-aide-bouton
        @click="helpOpen = !helpOpen"
      >
        <i class="ph ph-question" aria-hidden="true"></i>
        {{ t("settings:help.label") }}
      </button>
    </div>
    <p v-show="helpOpen" :id="helpId" class="elpis-sous-menu__ligne-aide" data-aide-ligne>
      {{ current ? t(current.help) : "" }}
    </p>
  </div>
</template>
