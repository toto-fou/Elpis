<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/LogVerificationResult.vue — Logs › Security: result of "Check integrity" (running, intact, anomalies, unverified, empty, or refused). -->
<script setup lang="ts">
import { computed, nextTick } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { formatNumber } from "../../platform/format";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { boundedAnomalies, unverifiedReasons, periodText } from "../../features/admin/security-log-display";

const emit = defineEmits<{ again: [] }>();
const adm = useAdminDomain();
const VERIFY_COMMAND = "./elpis audit verify";
const v = computed(() => adm.securityVerification);
const res = computed(() => (v.value?.status === "result" ? v.value : null));
const periodLabel = computed(() => (res.value ? periodText(res.value.from, res.value.to) : ""));
const bounded = computed(() => (res.value ? boundedAnomalies(res.value.result) : { rows: [], others: 0 }));
const anomalies = computed(() => bounded.value.rows);
const unlisted = computed(() => bounded.value.others);
/** "Check" takes the focus back when the result is closed. */
function closeResult(): void {
  adm.closeVerification();
  void nextTick(() => globalThis.document.getElementById("secu-verifier")?.focus());
}
const reasons = computed(() => (res.value ? unverifiedReasons(res.value.result) : []));

/** Number tiles of the result; zero ones are hidden, except the first three. */
const tiles = computed(() => {
  const r = res.value?.result;
  if (!r) return [];
  const totals = r.totals;
  const list: { label: TextKey; value: number; tint?: "warn" | "danger"; visible?: boolean }[] = [
    { label: "admin:security_log.verify.tile.files", value: r.files },
    { label: "admin:security_log.verify.tile.lines", value: r.lines },
    { label: "admin:security_log.verify.tile.valid", value: r.valid },
    {
      label: "admin:security_log.verify.tile.unsigned",
      value: r.unsigned,
      tint: "warn",
      visible: r.status === "non_verifie" || r.unsigned > 0,
    },
    {
      label: "admin:security_log.verify.tile.unknown_key",
      value: r.unknown_key,
      tint: "warn",
      visible: r.unknown_key > 0,
    },
    {
      label: "admin:security_log.verify.tile.invalid_signatures",
      value: totals.invalid_signatures,
      tint: "danger",
      visible: totals.invalid_signatures > 0,
    },
    {
      label: "admin:security_log.verify.tile.gaps",
      value: totals.gaps,
      tint: "danger",
      visible: totals.gaps > 0,
    },
    {
      label: "admin:security_log.verify.tile.unreadable",
      value: totals.unreadable,
      tint: "danger",
      visible: totals.unreadable > 0,
    },
    {
      label: "admin:security_log.verify.tile.late_v0",
      value: totals.late_v0,
      tint: "danger",
      visible: totals.late_v0 > 0,
    },
    {
      label: "admin:security_log.verify.tile.uncertain_ends",
      value: r.uncertain_ends.length,
      tint: "warn",
      visible: r.uncertain_ends.length > 0,
    },
  ];
  return list.filter((x) => x.visible ?? true);
});

const ICONS: Record<string, string> = {
  intact: "ph-seal-check",
  anomalies: "ph-seal-warning",
  non_verifie: "ph-seal-question",
  vide: "ph-tray",
};
/** `data-statut` values the skins style: the server statuses, and these two for the local states. */
const STATE_ATTRIBUTE = { running: "en_cours", error: "erreur" } as const;
const TITLES: Record<string, TextKey> = {
  intact: "admin:security_log.verify.title.intact",
  anomalies: "admin:security_log.verify.title.anomalies",
  non_verifie: "admin:security_log.verify.title.unverified",
  vide: "admin:security_log.verify.title.empty",
};
</script>

<template>
  <section
    v-if="v"
    class="adm-card sup-secu-verif"
    :data-statut="v.status === 'result' ? v.result.status : STATE_ATTRIBUTE[v.status]"
    :aria-busy="v.status === 'running' ? 'true' : 'false'"
  >
    <header
      class="adm-card__head"
      :role="v.status === 'result' && v.result.status === 'anomalies' ? 'alert' : 'status'"
    >
      <i
        class="ph sup-secu-verif__icone"
        :class="
          v.status === 'running'
            ? 'ph-spinner-gap animate-spin'
            : v.status === 'error'
              ? 'ph-warning-circle'
              : ICONS[v.result.status]
        "
        aria-hidden="true"
      ></i>
      <div>
        <h3 class="adm-card__title">
          <template v-if="v.status === 'running'">{{ t("admin:security_log.verify.verifying") }}</template>
          <template v-else-if="v.status === 'error'">{{ t("admin:security_log.verify.failed") }}</template>
          <template v-else>
            {{ t(TITLES[v.result.status] ?? "admin:security_log.verify.title.empty") }}
          </template>
        </h3>
        <p class="adm-card__hint sup-hint-large">
          <template v-if="v.status === 'running'">
            {{ t("admin:security_log.verify.running_hint") }}
          </template>
          <template v-else-if="v.status === 'error'">{{ v.message }}</template>
          <template v-else-if="v.result.status === 'intact'">
            {{ t("admin:security_log.verify.intact_hint", { period: periodLabel }) }}
          </template>
          <template v-else-if="v.result.status === 'vide'">
            {{ t("admin:security_log.verify.empty_hint", { period: periodLabel }) }}
          </template>
          <template v-else-if="v.result.status === 'non_verifie'">
            {{ t("admin:security_log.verify.unverified_hint", { period: periodLabel }) }}
          </template>
          <template v-else>
            {{ t("admin:security_log.verify.anomalies_hint", { period: periodLabel }) }}
          </template>
        </p>
      </div>
      <div v-if="v.status !== 'running'" class="adm-card__actions">
        <button type="button" class="adm-btn adm-btn--quiet adm-btn--sm" @click="emit('again')">
          <i class="ph ph-arrows-clockwise" aria-hidden="true"></i> {{ t("admin:security_log.verify.rerun") }}
        </button>
        <button
          type="button"
          class="adm-btn adm-btn--icon"
          :aria-label="t('admin:security_log.verify.close_result')"
          :title="t('common:actions.close')"
          @click="closeResult()"
        >
          <i class="ph ph-x" aria-hidden="true"></i>
        </button>
      </div>
    </header>

    <template v-if="res && res.result.status !== 'vide'">
      <div class="sup-secu-verif__chiffres">
        <div
          v-for="tile in tiles"
          :key="tile.label"
          class="adm-stat"
          :class="tile.tint ? 'adm-stat--' + tile.tint : ''"
        >
          <div class="adm-stat__label">{{ t(tile.label) }}</div>
          <div class="adm-stat__value tabular-nums">{{ formatNumber(tile.value) }}</div>
        </div>
        <div class="adm-stat">
          <div class="adm-stat__label">{{ t("admin:security_log.verify.writers") }}</div>
          <div class="adm-stat__value tabular-nums">
            {{ res.result.writers
            }}<span v-if="res.result.writers_without_stop" class="text-xs font-normal adm-muted">
              {{
                t("admin:security_log.verify.writers_abrupt", {
                  count: res.result.writers_without_stop,
                  n: formatNumber(res.result.writers_without_stop),
                })
              }}</span
            >
          </div>
        </div>
      </div>
      <ul v-if="res.result.status === 'non_verifie' && reasons.length" class="sup-secu-verif__liste">
        <li v-for="(reason, i) in reasons" :key="'m' + i">
          <span class="sup-secu-verif__type">{{
            t("admin:security_log.verify.not_established")
          }}</span><span>{{ reason }}</span>
        </li>
      </ul>
      <ul v-if="anomalies.length || unlisted > 0" class="sup-secu-verif__liste">
        <li v-for="(a, i) in anomalies" :key="'a' + i">
          <span class="sup-secu-verif__type">{{ a.type }}</span><span>{{ a.text }}</span>
        </li>
        <li v-if="unlisted > 0">
          <span class="sup-secu-verif__type">{{ t("admin:security_log.verify.and_others") }}</span>
          <span>{{
            t("admin:security_log.verify.others", { count: unlisted, n: formatNumber(unlisted) })
          }}</span>
        </li>
      </ul>
      <p
        v-if="res.result.status === 'anomalies' || res.result.status === 'intact'"
        class="sup-secu-verif__note"
      >
        <i18next :translation="t('admin:security_log.verify.note')">
          <template #command>
            <code class="sup-mono">{{ VERIFY_COMMAND }}</code>
          </template>
        </i18next>
      </p>
    </template>
  </section>
</template>
