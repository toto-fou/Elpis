<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/EngineCapabilities.vue — probe report of an engine (declared type, addresses, detected capabilities). -->
<script setup lang="ts">
import { ADDRESS_ROLES } from "@elpis/contracts";
import type { RapportMoteur } from "@elpis/contracts";
import { computed } from "vue";

import { loadSummary } from "../../features/chat/models/engine-load";
import { formatNumber } from "../../platform/format";
import type { TextKey } from "../../platform/i18n";
import { t } from "../../platform/i18n";

const props = defineProps<{ report: RapportMoteur | null; inProgress?: boolean; testable?: boolean }>();
defineEmits<{ test: [] }>();

const yes = (v: boolean | null): string =>
  v === null ? "—" : t(v ? "admin:engines.capabilities.yes" : "admin:engines.capabilities.no");
const integer = (n: number | null): string => (n === null ? "—" : formatNumber(n));

// Capabilities shown: a label, a value, a state (good, missing, not applicable).
const rows = computed(() => {
  const r = props.report;
  if (!r || !r.joignable) return [];
  const outputs: { key: string; label: TextKey; value: string; state: "ok" | "manque" | "neutre" }[] = [
    {
      key: "modele",
      label: "admin:engines.capabilities.model",
      value: r.modele_servi ?? t("admin:engines.capabilities.no_model"),
      state: r.modele_servi ? "ok" : "manque",
    },
    {
      key: "contexte",
      label: "admin:engines.capabilities.context",
      value: r.contexte
        ? t("admin:engines.capabilities.context_tokens", { value: integer(r.contexte) })
        : t("admin:engines.capabilities.unknown"),
      state: r.contexte ? "ok" : "manque",
    },
    {
      key: "metriques",
      label: "admin:engines.capabilities.metrics",
      value: yes(r.metriques),
      state: r.metriques === null ? "neutre" : r.metriques ? "ok" : "manque",
    },
    {
      key: "tokenisation",
      label: "admin:engines.capabilities.exact_tokens",
      value: yes(r.tokenisation),
      state: r.tokenisation === null ? "neutre" : r.tokenisation ? "ok" : "manque",
    },
    {
      key: "cache",
      label: "admin:engines.capabilities.cached_tokens",
      value:
        r.jetons_en_cache === null ? t("admin:engines.capabilities.not_checked") : yes(r.jetons_en_cache),
      state: r.jetons_en_cache === null ? "neutre" : r.jetons_en_cache ? "ok" : "manque",
    },
    {
      key: "concurrence",
      label: "admin:engines.capabilities.concurrency",
      value: r.concurrence.max
        ? t("admin:engines.capabilities.by_engine_max", { max: r.concurrence.max })
        : t("admin:engines.capabilities.by_engine"),
      state: "neutre",
    },
    {
      key: "chargement",
      label: "admin:engines.capabilities.loading",
      value: r.chargement
        ? t("admin:engines.capabilities.on_demand")
        : t("admin:engines.capabilities.at_launch"),
      state: "neutre",
    },
    {
      key: "cle",
      label: "admin:engines.capabilities.api_key",
      value: r.cle_api ? t("admin:engines.capabilities.key_sent") : t("admin:engines.capabilities.no_key"),
      state: "neutre",
    },
  ];
  if (r.parseurs_connus) {
    outputs.push(
      {
        key: "reflexion",
        label: "admin:engines.capabilities.thinking",
        value: r.parseur_reflexion ?? t("admin:engines.capabilities.no_parser"),
        state: r.parseur_reflexion ? "ok" : "manque",
      },
      {
        key: "outils",
        label: "admin:engines.capabilities.tools",
        value: r.parseur_outils ?? t("admin:engines.capabilities.no_parser"),
        state: r.parseur_outils ? "ok" : "manque",
      },
    );
  }
  return outputs;
});

const heading = computed(() =>
  props.report ? [props.report.libelle, props.report.version ?? ""].filter((part) => part).join(" ") : "",
);

const loaded = computed(() => {
  const c = props.report?.charge;
  if (!c) return "";
  const kv = c.kv ? t("admin:engines.capabilities.kv_cache", { pct: formatNumber(c.kv.pct) }) : "";
  return [kv, loadSummary(c)].filter((part) => part).join(" · ");
});
</script>

<template>
  <div class="space-y-2 min-w-0" data-capacites-moteur>
    <div class="flex items-center gap-2 flex-wrap">
      <span
        v-if="report"
        class="adm-pill"
        :class="report.joignable ? 'text-emerald-700' : 'adm-pill--warn'"
        data-etat-moteur
      >
        <i
          class="ph"
          :class="report.joignable ? 'ph-check-circle' : 'ph-warning-circle'"
          aria-hidden="true"
        ></i>
        {{
          report.joignable
            ? t("admin:engines.capabilities.reachable")
            : t("admin:engines.capabilities.unreachable")
        }}
      </span>
      <span v-if="report" class="text-sm font-medium text-slate-800">{{ heading }}</span>
      <span v-if="report" class="text-[11px] text-slate-500 font-mono truncate min-w-0">{{
        report.base_url
      }}</span>
      <span v-if="!report && !inProgress" class="text-xs text-slate-500">{{
        t("admin:engines.capabilities.not_probed")
      }}</span>
      <button
        v-if="testable"
        type="button"
        class="adm-btn adm-tool adm-btn--sm ml-auto"
        :disabled="inProgress"
        :title="t('admin:engines.capabilities.test_title')"
        data-tester-moteur
        @click="$emit('test')"
      >
        <i class="ph ph-pulse" :class="inProgress ? 'animate-pulse' : ''" aria-hidden="true"></i>
        {{ inProgress ? t("admin:engines.capabilities.testing") : t("admin:engines.capabilities.test") }}
      </button>
    </div>

    <dl v-if="rows.length" class="grid grid-cols-2 sm:grid-cols-4 gap-2">
      <div
        v-for="l in rows"
        :key="l.key"
        class="rounded-lg border border-slate-200 px-2.5 py-1.5 min-w-0"
        :data-capacite="l.key"
      >
        <dt class="text-[10px] text-slate-500">{{ t(l.label) }}</dt>
        <dd
          class="text-xs font-medium truncate"
          :class="
            l.state === 'manque' ? 'text-amber-700' : l.state === 'ok' ? 'text-slate-800' : 'text-slate-600'
          "
          :title="l.value"
        >
          {{ l.value }}
        </dd>
      </div>
    </dl>

    <p v-if="loaded" class="text-[11px] text-slate-500 font-mono" data-charge-sonde>{{ loaded }}</p>

    <ul v-if="report && report.conseils.length" class="space-y-1" data-conseils-moteur>
      <li
        v-for="(c, i) in report.conseils"
        :key="c.code + i"
        class="flex items-start gap-1.5 text-xs"
        :class="
          c.niveau === 'erreur'
            ? 'text-red-600'
            : c.niveau === 'avertissement'
              ? 'text-amber-700'
              : 'text-slate-600'
        "
        :data-conseil="c.code"
      >
        <i
          class="ph mt-0.5 shrink-0"
          :class="
            c.niveau === 'erreur' ? 'ph-x-circle' : c.niveau === 'avertissement' ? 'ph-warning' : 'ph-info'
          "
          aria-hidden="true"
        ></i>
        <span class="min-w-0 break-words">{{ c.message }}</span>
      </li>
    </ul>

    <details v-if="report && report.adresses.length" class="adm-details">
      <summary>{{ t("admin:engines.capabilities.probed_addresses") }}</summary>
      <ul class="mt-1 space-y-0.5 text-[11px] font-mono">
        <li v-for="a in report.adresses" :key="a.role + a.chemin" class="flex items-center gap-2">
          <span :class="a.ok ? 'text-emerald-700' : 'text-red-600'">{{ a.ok ? "✓" : "✗" }}</span>
          <span class="text-slate-700">{{ a.chemin }}</span>
          <span class="text-slate-500">{{ t(ADDRESS_ROLES[a.role]) }}</span>
          <span class="text-slate-500 ml-auto">{{
            a.statut
              ? t("admin:engines.capabilities.http_status", { status: a.statut })
              : t("admin:engines.capabilities.no_response")
          }}</span>
        </li>
      </ul>
    </details>
  </div>
</template>
