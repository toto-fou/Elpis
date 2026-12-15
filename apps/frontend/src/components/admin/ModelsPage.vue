<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ModelsPage.vue — the Compression page and the default LLM access rights. -->
<script setup lang="ts">
import { useAdminDomain } from "../../features/admin/domain";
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
        <header class="adm-card__head">
          <i class="ph ph-arrows-in-line-vertical adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 class="adm-card__title">{{ t("admin:models.compression.rules") }}</h3>
          </div>
        </header>
        <div v-if="adm.compressionCfg" class="adm-rows">
          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:models.compression.allowed_help')"
                for="llm-comp-enabled"
                >{{ t("admin:models.compression.allowed") }}</label
              >
              <span class="sr-only">{{ t("admin:models.compression.allowed_help") }}</span>
            </div>
            <ConsoleSwitch
              id="llm-comp-enabled"
              v-model="adm.compressionCfg.enabled"
              data-field="compression:enabled"
              :on-label="t('admin:models.compression.allowed')"
              :off-label="t('admin:models.compression.forbidden')"
            />
          </div>

          <div v-if="adm.compressionCfg.enabled" class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:models.compression.max_help')"
                for="llm-comp-max"
                >{{ t("admin:models.compression.max") }}</label
              >
              <span class="sr-only">{{ t("admin:models.compression.max_help") }}</span>
            </div>
            <input
              id="llm-comp-max"
              v-model.number="adm.compressionCfg.max_per_chat"
              data-field="compression:max_per_chat"
              type="number"
              min="0"
              max="10"
              class="set-input adm-num"
            />
          </div>

          <div v-if="adm.compressionCfg.enabled" class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:models.compression.threshold_pct_help')"
                for="llm-comp-threshold"
                >{{ t("admin:models.compression.threshold_pct") }}</label
              >
              <span class="sr-only">{{ t("admin:models.compression.threshold_pct_help") }}</span>
            </div>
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
          </div>

          <div v-if="adm.compressionCfg.enabled" class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:models.compression.threshold_tokens_help')"
                for="llm-comp-threshold-tk"
                >{{ t("admin:models.compression.threshold_tokens") }}</label
              >
              <span class="sr-only">{{ t("admin:models.compression.threshold_tokens_help") }}</span>
            </div>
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
          </div>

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
        <header class="adm-card__head">
          <i class="ph ph-users adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 class="adm-card__title">{{ t("admin:models.access.title") }}</h3>
            <span class="sr-only">{{ t("admin:models.access.help") }}</span>
          </div>
        </header>
        <div class="adm-rows">
          <div class="adm-row adm-row--top">
            <div>
              <span class="adm-row__label" :title="t('admin:models.access.providers_help')">{{
                t("admin:models.access.providers")
              }}</span>
              <span class="sr-only">{{ t("admin:models.access.providers_help") }}</span>
            </div>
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
          </div>

          <div v-if="adm.configForm && adm.configForm.app" class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:models.access.selector_help')"
                for="llm-model-selector"
                >{{ t("admin:models.access.selector") }}</label
              >
              <span class="sr-only">{{ t("admin:models.access.selector_help") }}</span>
            </div>
            <ConsoleSwitch
              id="llm-model-selector"
              v-model="adm.configForm.app.enable_model_selector"
              data-field="config:app.enable_model_selector"
              :on-label="t('admin:models.access.shown')"
              :off-label="t('admin:models.access.hidden')"
            />
          </div>
        </div>
      </section>
    </div>
  </div>
</template>
