<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/TransferModal.vue — transfer window (import, export, backup, restore): progress in the application, server wait, error. -->
<script setup lang="ts">
import { useAdminDomain } from "../../features/admin/domain";
import { formatBytes } from "../../features/admin/formats";
import { t } from "../../platform/i18n";
import { fmtElapsed } from "../../utils/pure-utils";

const adm = useAdminDomain();
</script>

<template>
  <!-- ═══ Transfer modal (import/export: backup, restore, exports) ═══ -->
  <Transition name="modal">
    <div
      v-if="adm.transferModal.active"
      role="dialog"
      aria-modal="true"
      :aria-label="adm.transferModal.title"
      class="fixed inset-0 z-[6000] flex items-center justify-center bg-slate-900/80 p-4"
    >
      <div class="bg-white p-5 rounded-2xl w-full max-w-md shadow-2xl border border-slate-200">
        <div class="flex items-center gap-3 mb-4">
          <div
            class="w-9 h-9 rounded-lg flex items-center justify-center shrink-0"
            :class="
              adm.transferModal.error
                ? 'bg-red-50 text-red-500'
                : adm.transferModal.done
                  ? 'bg-emerald-50 text-emerald-600'
                  : 'bg-blue-50 text-blue-600'
            "
          >
            <!-- Server at work: the icon becomes a turning wheel. -->
            <i
              class="ph text-lg"
              aria-hidden="true"
              :class="
                adm.transferModal.error
                  ? 'ph-warning-circle'
                  : adm.transferModal.done
                    ? 'ph-check-circle'
                    : adm.transferModal.waiting
                      ? 'ph-spinner-gap animate-spin'
                      : adm.transferModal.mode === 'upload'
                        ? 'ph-upload-simple'
                        : 'ph-download-simple'
              "
            ></i>
          </div>
          <div class="min-w-0 flex-1">
            <div class="text-sm font-semibold text-slate-800 truncate">{{ adm.transferModal.title }}</div>
            <div class="text-[11px] text-slate-500 font-mono truncate">
              {{ adm.transferModal.filename || "…" }}
            </div>
          </div>
        </div>
        <div
          class="h-2 bg-slate-100 rounded-full overflow-hidden"
          role="progressbar"
          aria-valuemin="0"
          aria-valuemax="100"
          :aria-valuenow="adm.transferModal.indeterminate ? undefined : Math.round(adm.transferModal.percent)"
        >
          <!-- unknown size (no Content-Length) or server at work → pulsing bar -->
          <div
            v-if="adm.transferModal.indeterminate && !adm.transferModal.done && !adm.transferModal.error"
            class="h-full w-full bg-blue-500/60 animate-pulse motion-reduce:animate-none rounded-full"
          ></div>
          <div
            v-else
            class="h-full w-full rounded-full transition-transform duration-300"
            :class="
              adm.transferModal.error
                ? 'bg-red-400'
                : adm.transferModal.done
                  ? 'bg-emerald-500'
                  : 'bg-blue-500'
            "
            :style="{
              transformOrigin: 'left',
              transform: 'scaleX(' + (adm.transferModal.done ? 100 : adm.transferModal.percent) / 100 + ')',
            }"
          ></div>
        </div>
        <div class="flex items-center justify-between mt-2 text-[11px] text-slate-500 tabular-nums gap-2">
          <span v-if="adm.transferModal.error" class="text-red-600 truncate">{{
            adm.transferModal.error
          }}</span>
          <span v-else-if="adm.transferModal.done" class="text-emerald-600 font-medium">{{
            t("chat:modals.transfer.done")
          }}</span>
          <!-- Server at work, no bytes flowing (archive in progress
                           compression, restore): label + elapsed time (the wheel is
                           in the header), to show that nothing is blocked. -->
          <span
            v-else-if="adm.transferModal.waiting"
            class="inline-flex items-center gap-1.5 text-slate-600 min-w-0"
          >
            <span role="status" class="truncate">{{ adm.transferModal.waitLabel }}</span>
            <span v-if="adm.transferModal.elapsed >= 1" class="text-slate-400 shrink-0" aria-hidden="true">{{
              fmtElapsed(adm.transferModal.elapsed)
            }}</span>
          </span>
          <span v-else
            >{{ formatBytes(adm.transferModal.loaded)
            }}<template v-if="adm.transferModal.total">
              / {{ formatBytes(adm.transferModal.total) }}</template
            ></span
          >
          <span
            v-if="
              !adm.transferModal.indeterminate &&
              adm.transferModal.total &&
              !adm.transferModal.error &&
              !adm.transferModal.done
            "
            >{{ Math.round(adm.transferModal.percent) }}%</span
          >
        </div>
        <div class="flex justify-end mt-4">
          <button
            class="px-4 py-2 rounded-lg font-medium transition-colors text-sm"
            :class="
              adm.transferModal.done || adm.transferModal.error
                ? 'bg-slate-900 hover:bg-slate-800 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100'
            "
            @click="adm.closeTransferModal"
          >
            {{
              adm.transferModal.done || adm.transferModal.error
                ? t("common:actions.close")
                : t("common:actions.cancel")
            }}
          </button>
        </div>
      </div>
    </div>
  </Transition>
</template>
