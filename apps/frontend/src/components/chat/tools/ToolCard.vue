<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/tools/ToolCard.vue — detail card of a step: compaction statistics, or a tool's parameters and result. -->
<script setup lang="ts">
import { computed } from "vue";

import { resultAction, triggerAction } from "../../../features/chat/tools/result-actions";
import { fmtDuration, fmtToolArgVal, formatToolResult } from "../../../features/chat/tools/format";
import { RELOAD_RESULT_MAX } from "../../../features/chat/tools/segments";
import type { ToolStep } from "../../../features/chat/tools/types";
import { formatNumber } from "../../../platform/format";
import { t } from "../../../platform/i18n";

const props = defineProps<{ step: ToolStep; number: number; compactOpen: boolean }>();
const emit = defineEmits<{ close: []; compact: [open: boolean] }>();
const action = computed(() => resultAction(props.step));

function triggerText(s: ToolStep): string {
  if (s.reason === "manual") return t("chat:tools.card.trigger_manual");
  if (s.reason === "overflow") return t("chat:tools.card.trigger_overflow");
  if (s.threshold && s.ctx_size)
    return t("chat:tools.card.trigger_threshold_ctx", { threshold: s.threshold, ctx: s.ctx_size });
  if (s.threshold) return t("chat:tools.card.trigger_threshold", { threshold: s.threshold });
  return t("chat:tools.card.trigger_reached");
}

function toggleCompact(ev: Event): void {
  emit("compact", (ev.target as HTMLDetailsElement).open);
}
</script>

<template>
  <div class="mt-2 rounded-xl border border-slate-200/80 bg-white/60 overflow-hidden text-[11px] shadow-sm">
    <div
      class="flex items-center gap-2 px-3 py-2 border-b"
      :class="
        step._kind === 'compression' ? 'border-slate-100 bg-slate-50/60' : 'border-slate-100 bg-slate-50/80'
      "
    >
      <i
        :class="
          step._kind === 'compression'
            ? 'ph ph-arrows-in-simple text-slate-400'
            : 'ph ph-terminal-window text-slate-400'
        "
        style="font-size: 12px"
      ></i>
      <span class="font-mono font-semibold truncate text-slate-600">
        <template v-if="step._kind === 'compression'">{{ t("chat:message.context_compaction") }}</template>
        <template v-else>{{ step.name }}</template>
      </span>
      <button
        type="button"
        class="ml-auto w-6 h-6 flex items-center justify-center rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors"
        :aria-label="t('chat:tools.card.close_detail')"
        @click="emit('close')"
      >
        <i class="ph ph-x" style="font-size: 11px" aria-hidden="true"></i>
      </button>
    </div>

    <template v-if="step._kind === 'compression'">
      <div class="px-3 py-2.5">
        <div v-if="step.status === 'running'" class="text-slate-400 italic flex items-center gap-1.5">
          <i class="ph ph-arrows-in-simple animate-pulse text-xs"></i>
          <span>{{ t("chat:tools.card.compacting") }}</span>
          <span
            v-if="step.est_ms"
            class="ml-auto text-[10px] font-mono tabular-nums text-slate-400"
            :title="t('chat:tools.card.estimate_title', { path: step.path })"
          >
            {{ t("chat:tools.card.estimate", { value: Math.round(step.est_ms / 1000) }) }}
          </span>
        </div>
        <div v-else>
          <div class="text-xs font-semibold text-slate-500 mb-2">
            {{ t("chat:message.context_compaction") }}
          </div>
          <div class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 font-mono leading-relaxed">
            <template v-if="step.reason">
              <span class="text-slate-400 select-none">{{ t("chat:tools.card.trigger") }}</span>
              <span class="text-slate-700">{{ triggerText(step) }}</span>
            </template>
            <span class="text-slate-400 select-none">{{ t("chat:tools.card.tokens") }}</span>
            <span class="text-slate-700">
              <template v-if="step.stats">
                {{ step.stats.tokens_before }}
                →
                {{ step.stats.tokens_after }}
                <span v-if="step.stats.tokens_saved" class="text-slate-400">
                  (−{{ step.stats.tokens_saved }})
                </span>
              </template>
            </span>

            <span class="text-slate-400 select-none">{{ t("chat:tools.card.messages") }}</span>
            <span class="text-slate-700">
              <template v-if="step.stats">
                {{ step.stats.messages_before }}
                →
                {{ step.stats.messages_after }}
              </template>
            </span>

            <span class="text-slate-400 select-none">{{ t("chat:tools.card.ratio") }}</span>
            <span class="text-slate-700">
              <template v-if="step.stats">
                {{ t("chat:tools.card.ratio_value", { pct: Math.round((step.stats.ratio || 0) * 100) }) }}
              </template>
            </span>

            <span class="text-slate-400 select-none">{{ t("chat:tools.card.turns_summarized") }}</span>
            <span class="text-slate-700">
              <template v-if="step.stats">
                {{ step.stats.turns_compressed }}
              </template>
            </span>

            <span class="text-slate-400 select-none">{{ t("chat:tools.card.duration") }}</span>
            <span class="text-slate-700 tabular-nums">
              <template v-if="step.stats && step.stats.duration_ms">
                {{ fmtDuration(step.stats.duration_ms) }}
              </template>
            </span>

            <span class="text-slate-400 select-none">{{ t("chat:tools.card.model") }}</span>
            <span class="text-slate-700 truncate">
              <template v-if="step.stats && step.stats.model_used">
                {{ step.stats.model_used }}
              </template>
              <template v-else-if="step.model">
                {{ step.model }}
              </template>
            </span>

            <span class="text-slate-400 select-none">{{ t("chat:tools.card.path") }}</span>
            <span class="text-slate-700">
              <template v-if="step.stats">
                <template v-if="step.stats.path === 'endpoint'">{{
                  t("chat:tools.card.path_endpoint")
                }}</template>
                <template v-else-if="step.stats.path === 'external_model'">{{
                  t("chat:tools.card.path_external")
                }}</template>
                <template v-else>{{ t("chat:tools.card.path_current") }}</template>
              </template>
            </span>

            <span class="text-slate-400 select-none">{{ t("chat:tools.card.cumulative") }}</span>
            <span class="text-slate-700">
              <template v-if="step.stats">
                <template v-if="step.stats.had_previous_summary">{{
                  t("chat:tools.card.merged_summary")
                }}</template>
                <template v-else>{{ t("chat:tools.card.first_compaction") }}</template>
              </template>
            </span>
          </div>
          <details
            v-if="step.stats && step.stats.new_state && step.stats.new_state.summary_xml"
            class="mt-2 group/compact"
            :open="props.compactOpen"
            @toggle="toggleCompact"
          >
            <summary
              class="list-none flex items-center gap-1.5 cursor-pointer select-none w-fit py-0.5 text-slate-400 hover:text-slate-600 transition-colors"
            >
              <span class="text-[11px] font-medium">{{ t("chat:message.row.view_summary") }}</span>
              <i
                class="ph ph-caret-right text-slate-300 transition-transform group-open/compact:rotate-90 shrink-0"
                style="font-size: 9px"
              ></i>
            </summary>
            <pre
              class="mt-1 pl-3 border-l-2 border-slate-200 text-[11px] leading-relaxed text-slate-500 whitespace-pre-wrap break-words max-h-56 overflow-y-auto custom-scrollbar"
              >{{ step.stats.new_state.summary_xml }}</pre>
          </details>
        </div>
      </div>
    </template>

    <template v-else>
      <div
        v-if="step.args && Object.keys(step.args).length > 0"
        class="px-3 py-2 border-b border-slate-100/80"
      >
        <div class="text-xs font-semibold text-slate-500 mb-1.5">{{ t("chat:tools.card.parameters") }}</div>
        <div v-for="(val, key) in step.args" :key="key" class="flex gap-2 mb-0.5 font-mono leading-relaxed">
          <span class="text-slate-400 shrink-0 select-none" style="min-width: 80px">{{ key }}</span>
          <span class="text-slate-600 break-words whitespace-pre-wrap">{{ fmtToolArgVal(val) }}</span>
        </div>
      </div>

      <div class="px-3 py-2">
        <div class="text-xs font-semibold text-slate-500 mb-1.5">{{ t("chat:tools.card.result") }}</div>
        <div v-if="step.status === 'running'" class="text-slate-500 flex items-center gap-1">
          <i class="ph ph-spinner-gap animate-spin text-xs text-blue-500" aria-hidden="true"></i>
          {{ t("chat:tools.card.running") }}
        </div>
        <div v-else-if="step.status === 'stopped' && !step.result" class="text-slate-500">
          {{ t("chat:tools.card.stopped") }}
        </div>
        <pre
          v-else
          class="font-mono text-slate-600 whitespace-pre-wrap break-all leading-relaxed max-h-48 overflow-y-auto custom-scrollbar m-0 bg-transparent"
          >{{ formatToolResult(step.result) }}</pre>
        <p
          v-if="step.resultLength"
          class="mt-1.5 text-slate-500"
          :title="t('chat:tools.card.result_full_title', { chars: formatNumber(step.resultLength) })"
          data-resultat-tronque
        >
          {{ t("chat:tools.card.result_truncated", { max: formatNumber(RELOAD_RESULT_MAX) }) }}
        </p>
        <button
          v-if="action"
          type="button"
          class="mt-2 inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50 transition-colors"
          data-action-resultat
          @click="triggerAction(action)"
        >
          <i class="ph" :class="action.iconClass"></i> {{ action.label }}
        </button>
      </div>
    </template>
  </div>
</template>
