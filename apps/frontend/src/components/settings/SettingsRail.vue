<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/SettingsRail.vue — settings rail in four groups, with search. -->
<script setup lang="ts">
import { computed, ref } from "vue";

import { useSettingsDomain } from "../../features/settings/domain";
import { filterRail } from "../../features/settings/rail";
import { foundSection } from "../../features/settings/sections";
import BetaBadge from "../common/BetaBadge.vue";
import { t } from "../../platform/i18n";

const settings = useSettingsDomain();
const query = ref("");

const groups = computed(() => filterRail(query.value, settings.isBetaAvailable));

function choose(id: string): void {
  settings.settingsTab = id;
  const section = foundSection(id, query.value);
  if (section) settings.settingsSections[id] = section;
  void settings.loadTab(id);
}

function chooseFromList(ev: Event): void {
  choose((ev.target as HTMLSelectElement).value);
}
</script>

<template>
  <aside
    class="w-full md:w-52 shrink-0 bg-slate-50 border-b md:border-b-0 md:border-r border-slate-200 md:overflow-y-auto custom-scrollbar p-3"
    data-rail-parametres
  >
    <div class="relative mb-2">
      <i
        class="ph ph-magnifying-glass absolute left-2 top-1/2 -translate-y-1/2 text-slate-400 text-sm"
        aria-hidden="true"
      ></i>
      <input
        v-model="query"
        type="search"
        :placeholder="t('settings:rail.search.placeholder')"
        :aria-label="t('settings:rail.search.label')"
        class="w-full h-8 pl-7 pr-2 text-sm rounded-md border border-slate-200 bg-white text-slate-800 placeholder:text-slate-400"
        data-rail-recherche
      />
    </div>

    <select
      class="md:hidden w-full h-8 text-sm rounded-md border border-slate-200 bg-white text-slate-800"
      :aria-label="t('settings:rail.section')"
      :value="settings.settingsTab"
      @change="chooseFromList"
    >
      <optgroup v-for="g in groups" :key="g.title" :label="t(g.title)">
        <option v-for="e in g.entries" :key="e.id" :value="e.id">{{ t(e.label) }}</option>
      </optgroup>
    </select>

    <nav class="hidden md:block" :aria-label="t('settings:rail.sections')">
      <p v-if="!groups.length" class="text-xs text-slate-500 px-2.5 py-1.5" role="status">
        {{ t("settings:rail.none_found") }}
      </p>
      <div v-for="g in groups" :key="g.title" class="mb-1">
        <div class="text-xs font-semibold text-slate-500 px-2.5 mb-0.5 mt-1">{{ t(g.title) }}</div>
        <button
          v-for="e in g.entries"
          :key="e.id"
          type="button"
          :aria-current="settings.settingsTab === e.id ? 'page' : undefined"
          :class="
            settings.settingsTab === e.id
              ? 'bg-white text-blue-600 shadow-sm font-medium'
              : 'text-slate-600 hover:bg-white/60 hover:text-slate-800'
          "
          class="w-full flex items-center gap-2.5 px-2.5 py-1 rounded-md text-sm transition-colors"
          @click="choose(e.id)"
        >
          <i class="ph text-base" :class="e.icon" aria-hidden="true"></i>
          {{ t(e.label) }}<BetaBadge v-if="e.beta" />
        </button>
      </div>
    </nav>
  </aside>
</template>
