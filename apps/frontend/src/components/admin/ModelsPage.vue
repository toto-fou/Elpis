<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ModelsPage.vue — the Compression page and the default LLM access rights. -->
<script setup lang="ts">
import { useAdminDomain } from "../../features/admin/domain";
import ConsoleCardHead from "./ConsoleCardHead.vue";
import ConsoleRow from "./ConsoleRow.vue";
import ConsoleSwitch from "./ConsoleSwitch.vue";
import { t } from "../../platform/i18n";

const adm = useAdminDomain();
const COMPACT_COMMAND = "/compact";
const TOKENS_PLACEHOLDER = "80000";
</script>

<template>
  <!-- eslint-disable vue/multiline-html-element-content-newline -->
  <div v-if="['compression', 'rights'].includes(adm.adminTab)" class="animate-[fadeIn_0.2s]">
    <div class="space-y-6 min-w-0">
      <section v-if="adm.adminTab === 'compression'" id="compression-rules" class="adm-card scroll-mt-32">
        <ConsoleCardHead icon="ph-arrows-in-line-vertical" :title="t('admin:models.compression.rules')" />
        <div v-if="adm.compressionCfg" class="adm-rows">
          <ConsoleRow
            :label="t('admin:models.compression.allowed')"
            :hint="t('admin:models.compression.allowed_help')"
            for="llm-comp-enabled"
          >
            <ConsoleSwitch
              id="llm-comp-enabled"
              v-model="adm.compressionCfg.enabled"
              data-field="compression:enabled"
              :on-label="t('admin:models.compression.allowed')"
              :off-label="t('admin:models.compression.forbidden')"
            />
          </ConsoleRow>

          <ConsoleRow
            v-if="adm.compressionCfg.enabled"
            :label="t('admin:models.compression.max')"
            :hint="t('admin:models.compression.max_help')"
            for="llm-comp-max"
          >
            <input
              id="llm-comp-max"
              v-model.number="adm.compressionCfg.max_per_chat"
              data-field="compression:max_per_chat"
              type="number"
              min="0"
              max="10"
              class="set-input adm-num"
            />
          </ConsoleRow>

          <ConsoleRow
            v-if="adm.compressionCfg.enabled"
            :label="t('admin:models.compression.threshold_pct')"
            :hint="t('admin:models.compression.threshold_pct_help')"
            for="llm-comp-threshold"
          >
            <input
              id="llm-comp-threshold"
              v-model.number="adm.compressionCfg.threshold_pct"
              data-field="compression:threshold_pct"
              type="number"
              min="0"
              max="100"
              step="5"
              class="set-input adm-num"
            />
          </ConsoleRow>

          <ConsoleRow
            v-if="adm.compressionCfg.enabled"
            :label="t('admin:models.compression.threshold_tokens')"
            :hint="t('admin:models.compression.threshold_tokens_help')"
            for="llm-comp-threshold-tk"
          >
            <input
              id="llm-comp-threshold-tk"
              v-model.number="adm.compressionCfg.threshold_tokens"
              data-field="compression:threshold_tokens"
              type="number"
              min="0"
              max="4000000"
              step="1000"
              :placeholder="TOKENS_PLACEHOLDER"
              class="set-input adm-num"
            />
          </ConsoleRow>

          <details v-if="adm.compressionCfg.enabled" class="adm-details">
            <summary>{{ t("admin:models.compression.when") }}</summary>
            <p class="text-xs text-slate-500 mt-2 max-w-[68ch]">
              <i18next :translation="t('admin:models.compression.when_help')">
                <template #command
                  ><code class="font-mono">{{ COMPACT_COMMAND }}</code></template
                >
              </i18next>
            </p>
          </details>
        </div>
        <div v-else class="px-5 py-6"><div class="adm-skeleton w-48"></div></div>
      </section>

      <section v-if="adm.adminTab === 'rights'" id="llm-access" class="adm-card scroll-mt-32">
        <ConsoleCardHead
          icon="ph-users"
          :title="t('admin:models.access.title')"
          :hint="t('admin:models.access.help')"
        />
        <div class="adm-rows">
          <ConsoleRow
            :label="t('admin:models.access.providers')"
            :hint="t('admin:models.access.providers_help')"
            class="adm-row--top"
          >
            <div>
              <div class="flex flex-wrap gap-2">
                <button
                  v-for="pt in adm.admLlmCloudTypes"
                  :key="pt"
                  :aria-pressed="adm.admLlmAllowed.includes(pt) ? 'true' : 'false'"
                  class="px-2.5 py-1 rounded-full text-xs font-medium border transition-colors"
                  :class="
                    adm.admLlmAllowed.includes(pt)
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-white text-slate-600 border-slate-300 hover:border-blue-300'
                  "
                  @click="adm.toggleAdmAllowed(pt)"
                >
                  {{ adm.admLlmLabel(pt) }}
                </button>
              </div>
              <p v-if="!adm.admLlmCloudTypes.length" class="adm-empty">
                {{ t("admin:models.access.no_provider") }}
              </p>
              <p v-else-if="!adm.admLlmAllowed.length" class="adm-empty">
                {{ t("admin:models.access.none_open") }}
              </p>
            </div>
          </ConsoleRow>

          <ConsoleRow
            v-if="adm.configForm && adm.configForm.app"
            :label="t('admin:models.access.selector')"
            :hint="t('admin:models.access.selector_help')"
            for="llm-model-selector"
          >
            <ConsoleSwitch
              id="llm-model-selector"
              v-model="adm.configForm.app.enable_model_selector"
              data-field="config:app.enable_model_selector"
              :on-label="t('admin:models.access.shown')"
              :off-label="t('admin:models.access.hidden')"
            />
          </ConsoleRow>
        </div>
      </section>
    </div>
  </div>
</template>
