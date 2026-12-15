<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/LogExportModal.vue — Logs › Security: export form (period, format) before the download by the transfer modal. -->
<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";

import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { focusKeeper, trapTab } from "../../utils/focus";

import { useAdminDomain } from "../../features/admin/domain";
import { effectiveAction } from "../../features/admin/security-log";

const adm = useAdminDomain();
const guard = focusKeeper();
const dialogue = ref<HTMLElement | null>(null);
/** Focus inside the modal on opening, given back to the Export button on closing. */
watch(
  () => adm.securityExportOpen,
  (open) => {
    if (open) {
      guard.remember();
      void nextTick(() => dialogue.value?.focus());
    } else void nextTick(() => guard.restore());
  },
);
function key(ev: KeyboardEvent): void {
  trapTab(ev, dialogue.value);
  if (ev.key === "Escape") adm.closeExport();
}
const FORMAT_NAMES = { jsonl: "JSONL", csv: "CSV" } as const;
const SUMMARY_FIELDS: [keyof typeof adm.securityFilters, TextKey][] = [
  ["account", "admin:security_log.export.filter.account"],
  ["ip", "admin:security_log.export.filter.ip"],
  ["service", "admin:security_log.export.filter.service"],
  ["outcome", "admin:security_log.export.filter.result"],
  ["text", "admin:security_log.export.filter.text"],
];
const filterTexts = computed(() => {
  const read: string[] = [];
  const action = effectiveAction(adm.securityFilters);
  if (action)
    read.push(
      t("admin:security_log.export.filter_item", {
        name: t("admin:security_log.export.filter.action"),
        value: action,
      }),
    );
  for (const [field, labelKey] of SUMMARY_FIELDS)
    if (adm.securityFilters[field])
      read.push(
        t("admin:security_log.export.filter_item", { name: t(labelKey), value: adm.securityFilters[field] }),
      );
  return read;
});
</script>

<template>
  <Transition name="modal">
    <div
      v-if="adm.securityExportOpen"
      class="fixed inset-0 z-[6000] flex items-center justify-center bg-slate-900/80 p-4"
      @click.self="adm.closeExport()"
    >
      <div
        ref="dialogue"
        class="sup-secu-modale"
        role="dialog"
        aria-modal="true"
        aria-labelledby="secu-export-titre"
        tabindex="-1"
        data-a11y-modal
        @keydown="key"
      >
        <h3 id="secu-export-titre" class="sup-secu-modale__titre">
          <i class="ph ph-download-simple" aria-hidden="true"></i> {{ t("admin:security_log.export.title") }}
        </h3>
        <div class="sup-secu-modale__periode">
          <label for="secu-export-du">{{ t("admin:security_log.export.from") }}</label>
          <input id="secu-export-du" v-model="adm.securityExportFrom" type="date" class="set-input" />
          <label for="secu-export-au">{{ t("admin:security_log.export.to") }}</label>
          <input id="secu-export-au" v-model="adm.securityExportTo" type="date" class="set-input" />
        </div>
        <p class="sup-secu-modale__resume">
          {{
            t("admin:security_log.export.summary", {
              filters: filterTexts.length
                ? filterTexts.join(", ")
                : t("admin:security_log.export.no_filters"),
            })
          }}
        </p>
        <fieldset class="sup-secu-modale__choix">
          <legend class="sr-only">{{ t("admin:security_log.export.format") }}</legend>
          <label>
            <input v-model="adm.securityExportFormat" type="radio" name="secu-format" value="jsonl" />
            <span
              ><b>{{ FORMAT_NAMES.jsonl }}</b> {{ t("admin:security_log.export.jsonl_desc") }}
              <small>{{ t("admin:security_log.export.jsonl_note") }}</small></span
            >
          </label>
          <label>
            <input v-model="adm.securityExportFormat" type="radio" name="secu-format" value="csv" />
            <span
              ><b>{{ FORMAT_NAMES.csv }}</b> {{ t("admin:security_log.export.csv_desc") }}
              <small>{{ t("admin:security_log.export.csv_note") }}</small></span
            >
          </label>
        </fieldset>
        <p class="sup-secu-modale__note">
          <i class="ph ph-info" aria-hidden="true"></i> {{ t("admin:security_log.export.note") }}
        </p>
        <p v-if="adm.securityExportError" class="sup-secu-modale__erreur" role="alert">
          {{ adm.securityExportError }}
        </p>
        <div class="flex justify-end gap-2">
          <button type="button" class="adm-btn adm-btn--quiet" @click="adm.closeExport()">
            {{ t("common:actions.cancel") }}
          </button>
          <button type="button" class="adm-btn adm-btn--primary" @click="adm.startExport()">
            <i class="ph ph-download-simple" aria-hidden="true"></i>
            {{ t("admin:security_log.export.submit") }}
          </button>
        </div>
      </div>
    </div>
  </Transition>
</template>
