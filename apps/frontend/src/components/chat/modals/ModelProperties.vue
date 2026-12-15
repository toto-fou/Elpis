<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/modals/ModelProperties.vue — technical properties of the chosen model (context, modalities, capabilities, generation parameters), read from /props. -->
<script setup lang="ts">
import { computed } from "vue";

import { useModalsDomain } from "../../../features/chat/modals/domain";
import { formatNumber } from "../../../platform/format";
import { t } from "../../../platform/i18n";

interface LlmProperties {
  id?: string;
  model_alias?: string;
  model_path?: string;
  total_slots?: number;
  modalities?: { vision?: boolean; audio?: boolean };
  chat_template_caps?: Record<string, boolean>;
  default_generation_settings?: { n_ctx?: number; params?: Record<string, unknown> };
  openai_compat?: boolean;
  build_info?: string;
  [key: string]: unknown;
}

const m = useModalsDomain();
// Engine `/props` reply: read as is (display only, each field is optional).
const p = computed(() => {
  const d = m.modelPropsData;
  return d && typeof d === "object" ? (d as LlmProperties) : null;
});
</script>

<template>
  <Transition name="modal">
    <div
      v-if="m.showModelProps"
      data-a11y-modal
      role="dialog"
      aria-modal="true"
      :aria-label="t('chat:modals.model_props.label')"
      class="fixed inset-0 z-[6000] flex items-center justify-center bg-slate-900/80 p-4"
      @click.self="m.showModelProps = false"
    >
      <div
        class="bg-white rounded-2xl shadow-2xl ring-1 ring-slate-200 w-full max-w-2xl overflow-hidden flex flex-col max-h-[85vh]"
      >
        <div class="px-5 py-4 border-b border-slate-100 flex items-center justify-between shrink-0">
          <div class="flex items-center gap-2.5">
            <div class="w-8 h-8 rounded-lg bg-blue-100 text-blue-600 flex items-center justify-center">
              <i class="ph ph-brain"></i>
            </div>
            <div>
              <h3 class="font-bold text-slate-800 text-sm">{{ t("chat:modals.model_props.label") }}</h3>
              <p v-if="p" class="text-[10px] text-slate-400 font-mono truncate max-w-[400px]">
                {{ p.model_alias || p.id || "" }}
              </p>
            </div>
          </div>
          <button
            :title="t('common:actions.close')"
            :aria-label="t('common:actions.close')"
            class="w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-400 transition-colors flex items-center justify-center"
            @click="m.showModelProps = false"
          >
            <i class="ph ph-x text-lg"></i>
          </button>
        </div>
        <div class="flex-1 overflow-y-auto p-5 custom-scrollbar">
          <div v-if="m.modelPropsLoading" class="flex items-center justify-center py-12">
            <i class="ph ph-spinner-gap animate-spin text-2xl text-blue-500"></i>
          </div>
          <div v-else-if="p">
            <!-- General info -->
            <div class="grid grid-cols-2 gap-x-6 gap-y-3 mb-5">
              <div v-if="p.model_alias" class="flex flex-col gap-0.5">
                <span class="text-xs font-semibold text-slate-500">{{
                  t("chat:modals.model_props.alias")
                }}</span>
                <span class="text-xs text-slate-700 font-mono break-all">{{ p.model_alias }}</span>
              </div>
              <div v-if="p.model_path" class="flex flex-col gap-0.5">
                <span class="text-xs font-semibold text-slate-500">{{
                  t("chat:modals.model_props.file")
                }}</span>
                <span class="text-xs text-slate-500 font-mono break-all">{{ p.model_path }}</span>
              </div>
              <div v-if="p.default_generation_settings?.n_ctx" class="flex flex-col gap-0.5">
                <span class="text-xs font-semibold text-slate-500">{{
                  t("chat:modals.model_props.context")
                }}</span>
                <span class="text-xs text-slate-700 font-semibold">{{
                  t("chat:modals.model_props.tokens", {
                    n: formatNumber(p.default_generation_settings.n_ctx),
                  })
                }}</span>
              </div>
              <div v-if="p.total_slots" class="flex flex-col gap-0.5">
                <span class="text-xs font-semibold text-slate-500">{{
                  t("chat:modals.model_props.slots")
                }}</span>
                <span class="text-xs text-slate-700">{{ p.total_slots }}</span>
              </div>
            </div>

            <!-- Modalities + Capabilities side by side -->
            <div class="grid grid-cols-2 gap-6 mb-5">
              <div v-if="p.modalities">
                <h4 class="text-xs font-semibold text-slate-500 mb-2">
                  {{ t("chat:modals.model_props.modalities") }}
                </h4>
                <div class="flex gap-2">
                  <span
                    class="px-2 py-0.5 rounded-full text-[10px] font-bold"
                    :class="
                      p.modalities.vision ? 'bg-green-100 text-green-700' : 'bg-slate-100 text-slate-400'
                    "
                  >
                    <i class="ph ph-eye mr-0.5"></i> {{ t("chat:modals.model_props.vision") }}
                  </span>
                  <span
                    class="px-2 py-0.5 rounded-full text-[10px] font-bold"
                    :class="
                      p.modalities.audio ? 'bg-green-100 text-green-700' : 'bg-slate-100 text-slate-400'
                    "
                  >
                    <i class="ph ph-microphone mr-0.5"></i> {{ t("chat:modals.model_props.audio") }}
                  </span>
                </div>
              </div>
              <div v-if="p.chat_template_caps">
                <h4 class="text-xs font-semibold text-slate-500 mb-2">
                  {{ t("chat:modals.model_props.capabilities") }}
                </h4>
                <div class="flex flex-wrap gap-1.5">
                  <span
                    v-for="(val, key) in p.chat_template_caps"
                    :key="key"
                    class="px-2 py-0.5 rounded-full text-[10px] font-medium"
                    :class="
                      val
                        ? 'bg-green-50 text-green-700 border border-green-200'
                        : 'bg-slate-50 text-slate-400 border border-slate-200'
                    "
                  >
                    <i class="ph mr-0.5" :class="val ? 'ph-check text-green-500' : 'ph-x text-slate-300'"></i>
                    {{ key.replace(/_/g, " ").replace("supports ", "") }}
                  </span>
                </div>
              </div>
            </div>

            <!-- Generation settings -->
            <div v-if="p.default_generation_settings?.params">
              <h4 class="text-xs font-semibold text-slate-500 mb-2">
                {{ t("chat:modals.model_props.generation") }}
              </h4>
              <div class="bg-slate-50 rounded-lg border border-slate-200 divide-y divide-slate-200 text-xs">
                <div
                  v-for="(val, key) in p.default_generation_settings.params"
                  :key="key"
                  class="flex items-start justify-between gap-4 px-3 py-1.5"
                >
                  <span class="text-slate-600 font-mono text-[11px] shrink-0">{{ key }}</span>
                  <span
                    class="text-slate-800 font-semibold font-mono text-[11px] text-right break-all whitespace-pre-wrap"
                    >{{ m.fmtPropVal(val) }}</span
                  >
                </div>
              </div>
            </div>

            <!-- OpenAI compat fallback -->
            <div v-if="p.openai_compat && !p.default_generation_settings">
              <div
                class="bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 text-xs text-amber-700 mb-4"
              >
                <i class="ph ph-info mr-1"></i> {{ t("chat:modals.model_props.compat") }}
              </div>
              <div class="bg-slate-50 rounded-lg border border-slate-200 divide-y divide-slate-200 text-xs">
                <div
                  v-for="(val, key) in p"
                  v-show="key !== 'openai_compat'"
                  :key="key"
                  class="flex items-start justify-between gap-4 px-3 py-1.5"
                >
                  <span class="text-slate-600 font-mono text-[11px] shrink-0">{{ key }}</span>
                  <span
                    class="text-slate-800 font-mono text-[11px] text-right break-all whitespace-pre-wrap"
                    >{{ m.fmtPropVal(val) }}</span
                  >
                </div>
              </div>
            </div>

            <!-- Build info -->
            <div v-if="p.build_info" class="mt-4 text-center">
              <span class="text-[10px] text-slate-400 font-mono">{{
                t("chat:modals.model_props.build", { info: p.build_info })
              }}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  </Transition>
</template>
