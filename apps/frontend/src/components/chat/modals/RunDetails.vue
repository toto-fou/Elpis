<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/modals/RunDetails.vue — "Details" of a reply: execution totals then expandable timestamped events (model turns, tools, sub-runs), tabs after "Continue", JSON export; chat and console. -->
<script setup lang="ts">
import { computed } from "vue";

import { COMMON_MODALS_KEY } from "../../../features/chat/modals/domain";
import { t } from "../../../platform/i18n";
import { useDomain } from "../../../utils/domain";

const m = useDomain(COMMON_MODALS_KEY);
const run = computed(() => m.runDetails?.data?.run ?? null);
</script>

<template>
  <Transition name="modal">
    <div
      v-if="m.runDetails"
      data-a11y-modal
      role="dialog"
      aria-modal="true"
      :aria-label="t('chat:modals.run_details.label')"
      class="fixed inset-0 z-[6000] flex items-center justify-center bg-slate-900/80 p-4"
      @click.self="m.closeRunDetails()"
    >
      <div
        class="bg-white rounded-2xl shadow-2xl ring-1 ring-slate-200 w-full max-w-4xl overflow-hidden flex flex-col h-[85vh]"
      >
        <div class="px-5 py-4 border-b border-slate-100 flex items-center justify-between shrink-0">
          <div class="flex items-center gap-2.5 min-w-0">
            <div
              class="w-8 h-8 rounded-lg bg-blue-100 text-blue-600 flex items-center justify-center shrink-0"
            >
              <i class="ph ph-list-magnifying-glass"></i>
            </div>
            <div class="min-w-0">
              <h3 class="font-bold text-slate-800 text-sm truncate">
                {{ t("chat:modals.run_details.label") }}
              </h3>
              <div class="text-xs text-slate-500 truncate">{{ m.runDetails.runId }}</div>
            </div>
          </div>
          <div class="flex items-center gap-1 shrink-0">
            <button
              v-if="m.runDetails.admin"
              type="button"
              :title="t('chat:modals.run_details.export_title')"
              class="h-8 px-3 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-100 flex items-center gap-1.5 transition-colors"
              @click="m.exportRun(m.runDetails.runId)"
            >
              <i class="ph ph-download-simple"></i> {{ t("chat:modals.run_details.export") }}
            </button>
            <a
              v-else
              :href="m.runExportHref(m.runDetails.runId)"
              :title="t('chat:modals.run_details.export_title')"
              class="h-8 px-3 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-100 flex items-center gap-1.5 transition-colors"
            >
              <i class="ph ph-download-simple"></i> {{ t("chat:modals.run_details.export") }}
            </a>
            <button
              :aria-label="t('common:actions.close')"
              class="w-8 h-8 rounded-lg text-slate-500 hover:bg-slate-100 flex items-center justify-center"
              @click="m.closeRunDetails()"
            >
              <i class="ph ph-x"></i>
            </button>
          </div>
        </div>

        <div v-if="m.runDetails.exportError" class="px-5 pt-3 text-xs text-red-600 shrink-0" role="alert">
          {{ m.runDetails.exportError }}
        </div>

        <div v-if="m.runDetails.ids.length > 1" class="px-5 pt-3 flex flex-wrap gap-1 shrink-0">
          <button
            v-for="(rid, i) in m.runDetails.ids"
            :key="rid"
            class="h-7 px-2.5 rounded-md text-xs transition-colors"
            :class="
              rid === m.runDetails.runId
                ? 'bg-blue-50 text-blue-700 font-semibold'
                : 'text-slate-600 hover:bg-slate-100'
            "
            @click="m.showRunDetails(rid, m.runDetails.ids)"
          >
            {{
              i === 0
                ? t("chat:modals.run_details.answer")
                : t("chat:modals.run_details.continuation", { n: i })
            }}
          </button>
        </div>

        <div class="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-5 text-sm text-slate-700">
          <div v-if="m.runDetails.loading" class="text-slate-500 flex items-center gap-2">
            <i class="ph ph-circle-notch animate-spin"></i> {{ t("common:states.loading") }}
          </div>
          <div v-else-if="m.runDetails.error" class="text-slate-500">{{ m.runDetails.error }}</div>
          <template v-else-if="m.runDetails.data">
            <template v-if="run">
              <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-5">
                <div class="rounded-lg bg-slate-50 p-2.5">
                  <div class="text-[11px] text-slate-500">
                    {{ t("chat:modals.run_details.status_duration") }}
                  </div>
                  <div class="font-semibold">
                    {{ run.status }} ·
                    {{ m.runDuration(((run.ended_at || run.started_at) - run.started_at) * 1000) }}
                  </div>
                </div>
                <div class="rounded-lg bg-slate-50 p-2.5" :title="m.runTokensTitle(run)">
                  <div class="text-[11px] text-slate-500">{{ t("chat:modals.run_details.input") }}</div>
                  <div class="font-semibold">{{ m.runInput(run) }}</div>
                </div>
                <div class="rounded-lg bg-slate-50 p-2.5" :title="m.runTokensTitle(run)">
                  <div class="text-[11px] text-slate-500">{{ t("chat:modals.run_details.output") }}</div>
                  <div class="font-semibold">{{ m.runOutput(run) }}</div>
                </div>
                <div class="rounded-lg bg-slate-50 p-2.5">
                  <div class="text-[11px] text-slate-500">{{ t("chat:modals.run_details.tool_calls") }}</div>
                  <div class="font-semibold">{{ run.tool_calls }} ({{ run.tool_errors }})</div>
                </div>
                <div
                  class="rounded-lg bg-slate-50 p-2.5"
                  :title="
                    t('chat:modals.run_details.prefill_title', {
                      prefill: m.runDuration(run.prefill_ms),
                      decode: m.runDuration(run.decode_ms),
                    })
                  "
                >
                  <div class="text-[11px] text-slate-500">{{ t("chat:modals.run_details.prefill") }}</div>
                  <div class="font-semibold">
                    {{ m.runDuration(run.prefill_ms) }} + {{ m.runDuration(run.decode_ms) }}
                  </div>
                </div>
                <div class="rounded-lg bg-slate-50 p-2.5">
                  <div class="text-[11px] text-slate-500">
                    {{ t("chat:modals.run_details.files_changed") }}
                  </div>
                  <div class="font-semibold">{{ run.files_changed }}</div>
                </div>
                <div class="rounded-lg bg-slate-50 p-2.5">
                  <div class="text-[11px] text-slate-500">{{ t("chat:modals.run_details.engine") }}</div>
                  <div class="font-semibold truncate" :title="run.model">{{ run.engine || "—" }}</div>
                </div>
                <div class="rounded-lg bg-slate-50 p-2.5" :title="t('chat:modals.run_details.sandbox_title')">
                  <div class="text-[11px] text-slate-500">{{ t("chat:modals.run_details.sandbox") }}</div>
                  <div class="font-semibold">
                    {{
                      run.sandbox_cpu_peak != null
                        ? t("chat:modals.run_details.cpu", { value: Math.round(run.sandbox_cpu_peak) })
                        : "—"
                    }}<span v-if="run.sandbox_mem_peak_mb != null">
                      ·
                      {{
                        t("chat:modals.run_details.memory", { value: Math.round(run.sandbox_mem_peak_mb) })
                      }}</span
                    >
                  </div>
                </div>
              </div>
            </template>

            <div v-if="!m.runDetails.data.events.length" class="text-slate-500">
              {{ t("chat:modals.run_details.no_events") }}
            </div>
            <ol class="space-y-1">
              <li v-for="(ev, i) in m.runDetails.data.events" :key="i">
                <button
                  class="w-full flex items-center gap-2 px-2 py-1.5 rounded-md hover:bg-slate-50 text-left"
                  @click="m.toggleRunEvent(i)"
                >
                  <span class="text-[11px] text-slate-400 font-mono w-16 shrink-0">{{
                    m.runClock(ev.at)
                  }}</span>
                  <i
                    class="ph text-[14px] shrink-0"
                    :class="[
                      ev.type === 'llm' ? 'ph-brain' : ev.type === 'tool' ? 'ph-wrench' : 'ph-tree-structure',
                      m.runEventState(ev) === 'ok'
                        ? 'text-slate-500'
                        : m.runEventState(ev) === 'stop'
                          ? 'text-amber-500'
                          : 'text-red-500',
                    ]"
                  ></i>
                  <span class="font-medium text-slate-700 shrink-0">{{ m.runEventLabel(ev) }}</span>
                  <span class="text-xs text-slate-500 truncate">{{ m.runEventMeta(ev) }}</span>
                  <span class="ml-auto text-xs text-slate-400 shrink-0">{{
                    m.runDuration(ev.duration_ms)
                  }}</span>
                </button>
                <div
                  v-if="m.runDetails.open[i]"
                  class="ml-20 mb-2 rounded-lg bg-slate-50 p-3 text-xs space-y-1.5"
                >
                  <template v-if="ev.type === 'tool'">
                    <div v-if="ev.argument">
                      <span class="text-slate-500">{{ t("chat:modals.run_details.argument") }}</span>
                      <code class="break-all">{{ ev.argument }}</code>
                    </div>
                    <div v-if="ev.error_short" class="text-red-600 whitespace-pre-wrap break-words">
                      {{ ev.error_short }}
                    </div>
                    <pre
                      v-if="ev.result"
                      class="whitespace-pre-wrap break-words font-mono text-[11px] text-slate-600 max-h-60 overflow-y-auto custom-scrollbar"
                      >{{ ev.result }}</pre>
                    <div class="text-slate-400">
                      {{
                        t("chat:modals.run_details.category_status", {
                          category: ev.category || "",
                          status: ev.status,
                        })
                      }}
                      <template v-if="ev.args_bytes != null">
                        <span aria-hidden="true"> · </span
                        >{{ t("chat:modals.run_details.args_bytes", { n: ev.args_bytes }) }}
                      </template>
                      <template v-if="ev.result_bytes != null">
                        <span aria-hidden="true"> · </span
                        >{{ t("chat:modals.run_details.result_bytes", { n: ev.result_bytes }) }}
                      </template>
                    </div>
                  </template>
                  <template v-else-if="ev.type === 'llm'">
                    <div>
                      {{ t("chat:modals.run_details.llm_source", { source: ev.source, status: ev.status })
                      }}<template v-if="ev.error_kind"> ({{ ev.error_kind }})</template>
                    </div>
                    <div class="whitespace-pre-line">{{ m.runTokensTitle(ev) }}</div>
                    <div v-if="ev.iterations">
                      {{ t("chat:modals.run_details.iterations", { n: ev.iterations }) }}
                    </div>
                  </template>
                  <template v-else>
                    <button
                      class="text-blue-600 hover:underline"
                      @click="m.showRunDetails(String(ev.run_id), [String(ev.run_id)])"
                    >
                      {{
                        t("chat:modals.run_details.open_event", {
                          label: m.runEventLabel(ev).toLowerCase(),
                          id: ev.run_id,
                        })
                      }}
                    </button>
                  </template>
                </div>
              </li>
            </ol>
          </template>
        </div>
      </div>
    </div>
  </Transition>
</template>
