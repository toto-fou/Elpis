<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/tabs/LanguageTab.vue — Settings › Language: the account's interface language, among those the instance offers. -->
<script setup lang="ts">
import TabHelp from "../TabHelp.vue";
import { useSettingsDomain } from "../../../features/settings/domain";
import { t } from "../../../platform/i18n";

const settings = useSettingsDomain();
</script>

<template>
  <!-- eslint-disable vue/multiline-html-element-content-newline -->
  <div class="space-y-5 max-w-2xl">
    <TabHelp :title="t('settings:rail.language.label')">{{ t("settings:rail.language.help") }}</TabHelp>
    <div>
      <label class="block text-xs font-medium text-slate-600 mb-2" for="set-langue">{{
        t("settings:language.label")
      }}</label>
      <select
        id="set-langue"
        class="set-select w-full"
        :value="settings.chosenLanguage"
        :disabled="!settings.severalLanguages"
        aria-describedby="set-langue-aide"
        @change="settings.chooseLanguage(($event.target as HTMLSelectElement).value)"
      >
        <option v-for="l in settings.languagesOffered" :key="l.code" :value="l.code" :lang="l.code">
          {{ l.name }}
        </option>
      </select>
      <p id="set-langue-aide" class="text-xs text-slate-500 mt-1.5 leading-snug">
        {{ settings.severalLanguages ? t("settings:language.hint") : t("settings:locked.ask_admin") }}
      </p>
    </div>
  </div>
</template>
