<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/tabs/ModelsTab.vue — "ai_models" tab of Settings. -->
<script setup lang="ts">
import TabHelp from "../TabHelp.vue";
import { useSettingsDomain } from "../../../features/settings/domain";
import { t } from "../../../platform/i18n";

const settings = useSettingsDomain();
</script>

<template>
  <!-- eslint-disable vue/multiline-html-element-content-newline -->
  <div class="space-y-5 max-w-xl">
    <TabHelp :title="t('settings:rail.ai_models.label')">{{ t("settings:models.help") }}</TabHelp>

    <div v-if="settings.llmConnShared.length" class="set-block">
      <div class="flex items-center gap-2 mb-2.5">
        <i class="ph ph-broadcast text-slate-400 text-sm"></i>
        <span class="text-xs font-semibold text-slate-700">{{ t("settings:models.by_admin") }}</span>
      </div>
      <div class="space-y-1.5">
        <div v-for="c in settings.llmConnShared" :key="'sh' + c.id" class="flex items-center gap-2.5 text-sm">
          <i class="ph ph-plugs-connected text-slate-400 text-sm"></i>
          <span class="font-medium text-slate-700 truncate">{{
            c.label || settings.llmPresetLabel(c.provider_type)
          }}</span>
          <span class="text-xs text-slate-400">{{ settings.llmPresetLabel(c.provider_type) }}</span>
          <span
            v-if="c.default_model"
            class="ml-auto text-xs font-mono text-slate-400 truncate max-w-[45%]"
            :title="c.default_model"
            >{{ c.default_model }}</span
          >
        </div>
      </div>
    </div>

    <div>
      <div class="flex items-center justify-between mb-2">
        <span class="text-xs font-semibold text-slate-700">{{ t("settings:models.mine") }}</span>
        <button
          v-if="!settings.llmConnForm && settings.llmConnectors.length && settings.llmConnAllowed.length"
          class="text-xs font-medium text-blue-600 hover:text-blue-700 flex items-center gap-1"
          @click="settings.newLlmConnector()"
        >
          <i class="ph ph-plus"></i> {{ t("common:actions.add") }}
        </button>
      </div>

      <p
        v-if="settings.llmConnectors.length && !settings.llmConnAllowed.length && !settings.llmConnForm"
        class="text-xs text-slate-400 mb-2"
      >
        {{ t("settings:models.none_open") }}
      </p>
      <div
        v-if="settings.llmConnectors.length"
        class="set-block !p-0 divide-y divide-slate-100 overflow-hidden"
      >
        <div
          v-for="c in settings.llmConnectors"
          :key="'lc' + c.id"
          class="group flex items-center gap-3 px-3.5 py-2.5"
        >
          <i class="ph ph-plugs-connected text-slate-400"></i>
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2">
              <span class="text-sm font-medium text-slate-800 truncate">{{
                c.label || settings.llmPresetLabel(c.provider_type)
              }}</span>
              <span class="text-xs px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 shrink-0">{{
                settings.llmPresetLabel(c.provider_type)
              }}</span>
              <span
                v-if="'provider_allowed' in c && c.provider_allowed === false"
                class="text-xs px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 shrink-0"
                :title="t('settings:models.closed_title')"
                >{{ t("settings:models.closed") }}</span
              >
            </div>
            <div class="flex items-center gap-2 mt-0.5 text-xs text-slate-400 min-w-0">
              <span v-if="c.default_model" class="font-mono truncate" :title="c.default_model">{{
                c.default_model
              }}</span>
              <span v-else>{{ t("settings:models.chosen_in_chat") }}</span>
              <template v-if="settings.llmConnTest[c.id]">
                <span class="text-slate-300">·</span>
                <span v-if="settings.llmConnTest[c.id]?.testing" class="flex items-center gap-0.5 shrink-0"
                  ><i class="ph ph-spinner-gap animate-spin"></i> {{ t("settings:models.testing") }}</span
                >
                <span
                  v-else-if="settings.llmConnTest[c.id]?.ok"
                  class="text-emerald-600 flex items-center gap-0.5 shrink-0"
                  ><i class="ph ph-check-circle"></i>
                  {{
                    t("settings:models.models_count", {
                      count: settings.llmConnTest[c.id]?.models_count ?? 0,
                    })
                  }}</span
                >
                <span
                  v-else
                  class="text-red-500 flex items-center gap-0.5 shrink-0"
                  :title="settings.llmConnTest[c.id]?.hint || settings.llmConnTest[c.id]?.error"
                  ><i class="ph ph-warning-circle"></i> {{ t("settings:models.failed") }}</span
                >
              </template>
            </div>
          </div>
          <div class="flex items-center gap-0.5 opacity-50 group-hover:opacity-100 transition-opacity">
            <button
              class="w-7 h-7 flex items-center justify-center rounded-md text-slate-400 hover:text-blue-600 hover:bg-blue-50 transition-colors"
              :title="t('settings:test_connection')"
              @click="settings.testLlmConnector(c)"
            >
              <i class="ph ph-pulse"></i>
            </button>
            <button
              class="w-7 h-7 flex items-center justify-center rounded-md text-slate-400 hover:text-blue-600 hover:bg-blue-50 transition-colors"
              :title="t('common:actions.edit')"
              @click="settings.editLlmConnector(c)"
            >
              <i class="ph ph-pencil-simple"></i>
            </button>
            <button
              class="w-7 h-7 flex items-center justify-center rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors"
              :title="t('common:actions.delete')"
              @click="settings.deleteLlmConnector(c)"
            >
              <i class="ph ph-trash"></i>
            </button>
          </div>
        </div>
      </div>

      <div v-else-if="!settings.llmConnForm" class="set-block text-center py-7">
        <i class="ph ph-sparkle text-2xl text-slate-300"></i>
        <p class="text-sm text-slate-500 mt-2">{{ t("settings:models.none_connected") }}</p>
        <p class="text-xs text-slate-400 mt-0.5 mb-3.5 max-w-xs mx-auto">
          {{ t("settings:models.none_help") }}
        </p>
        <button
          v-if="settings.llmConnAllowed.length"
          class="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm font-medium inline-flex items-center gap-1.5 transition-colors"
          @click="settings.newLlmConnector()"
        >
          <i class="ph ph-plus"></i> {{ t("settings:models.add_provider") }}
        </button>
        <p v-else class="text-xs text-slate-400 max-w-xs mx-auto">
          {{ t("settings:models.none_open") }}
        </p>
      </div>

      <div v-if="settings.llmConnForm" class="set-block mt-2 space-y-3">
        <div class="flex items-center gap-2">
          <i class="ph ph-plus-circle text-blue-500"></i>
          <span class="text-sm font-semibold text-slate-700">{{
            settings.llmConnForm.id ? t("settings:models.form.edit") : t("settings:models.form.new")
          }}</span>
        </div>
        <div v-if="!settings.llmConnForm.id">
          <label class="text-xs font-medium text-slate-500 block mb-1">{{
            t("settings:models.form.provider")
          }}</label>
          <select v-model="settings.llmConnForm.provider_type" class="set-select w-full">
            <option v-for="pt in settings.llmConnAllowed" :key="pt" :value="pt">
              {{ settings.llmPresetLabel(pt) }}
            </option>
          </select>
          <p
            v-if="settings.llmConnPresets[settings.llmConnForm.provider_type]"
            class="text-xs text-slate-400 mt-1 font-mono truncate"
          >
            → {{ settings.llmConnPresets[settings.llmConnForm.provider_type]?.base_url }}
          </p>
        </div>
        <div>
          <label class="text-xs font-medium text-slate-500 block mb-1">{{
            t("settings:models.form.api_key")
          }}</label>
          <input
            v-model="settings.llmConnForm.api_key"
            type="password"
            :placeholder="settings.llmConnForm.id ? t('settings:models.form.key_unchanged') : 'sk-…'"
            class="set-input"
          />
        </div>
        <div class="grid grid-cols-2 gap-3">
          <div>
            <label class="text-xs font-medium text-slate-500 block mb-1"
              >{{ t("settings:models.form.default_model") }}
              <span class="text-slate-400 font-normal">{{ t("settings:optional") }}</span></label
            >
            <input
              v-model="settings.llmConnForm.default_model"
              :placeholder="t('settings:models.form.default_model_placeholder')"
              class="set-input"
            />
          </div>
          <div>
            <label class="text-xs font-medium text-slate-500 block mb-1"
              >{{ t("settings:models.form.name") }}
              <span class="text-slate-400 font-normal">{{ t("settings:optional") }}</span></label
            >
            <input
              v-model="settings.llmConnForm.label"
              :placeholder="t('settings:models.form.name_placeholder')"
              class="set-input"
            />
          </div>
        </div>
        <div class="flex items-center gap-2 pt-0.5">
          <button
            :disabled="settings.llmConnBusy"
            class="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm font-medium disabled:opacity-50 inline-flex items-center gap-1.5 transition-colors"
            @click="settings.saveLlmConnector()"
          >
            <i v-if="settings.llmConnBusy" class="ph ph-spinner-gap animate-spin"></i>
            {{ settings.llmConnForm.id ? t("common:actions.save") : t("common:actions.add") }}
          </button>
          <button
            class="px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
            @click="settings.cancelLlmConnector()"
          >
            {{ t("common:actions.cancel") }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
