<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/LoggingPage.vue — System › Logging page: retention, purge freeze, forwarding, storage and writers of the security log (admins). -->
<script setup lang="ts">
import { useAdminDomain } from "../../features/admin/domain";
import { formatNumber } from "../../platform/format";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { dateFormatter, localDateTime, isoUtc, formatServerDay } from "../../features/admin/timestamps";
import { formatBytes } from "../../features/admin/formats";
import { inMonths, certificateState } from "../../features/admin/logging";

const adm = useAdminDomain();

const DURATIONS = [
  { n: 180, l: "admin:logging.preset.six_months" },
  { n: 365, l: "admin:logging.preset.one_year" },
  { n: 1095, l: "admin:logging.preset.three_years" },
] as const satisfies readonly { n: number; l: TextKey }[];
const CODE = {
  example: "deploy/rsyslog/60-elpis.conf.example",
  target: "/etc/rsyslog.d/60-elpis.conf",
  setup: "sudo ./elpis audit setup",
  guide: "docs/operations/security-journal.md",
  testEvent: "audit.test",
  purgeEvent: "audit.purge",
  key: "/etc/elpis/audit.key",
} as const;
const count = (n: number): { count: number; n: string } => ({ count: n, n: formatNumber(n) });

const localDay = dateFormatter({ year: "numeric", month: "numeric", day: "numeric" });
const dayLabel = (iso: string | null): string => {
  const time = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(time) ? "" : localDay(time);
};
const stateIcon = (e: string): string =>
  e === "ok" ? "ph-check-circle" : e === "unknown" ? "ph-question" : "ph-warning";
</script>

<template>
  <div v-if="adm.adminTab === 'audit-logging'" class="animate-[fadeIn_0.2s]">
    <div v-if="!adm.auditState || !adm.auditForm" class="space-y-6 min-w-0" aria-busy="true">
      <section v-for="n in 3" :key="n" class="adm-card">
        <div class="adm-card__head"><div class="adm-skeleton w-40"></div></div>
        <div class="adm-rows">
          <div class="adm-row">
            <div class="adm-skeleton w-32"></div>
            <div class="adm-skeleton w-full"></div>
          </div>
        </div>
      </section>
    </div>

    <div v-else class="space-y-6 min-w-0">
      <section id="audit-logging" class="adm-card scroll-mt-32">
        <header class="adm-card__head">
          <i class="ph ph-clock-counter-clockwise adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 class="adm-card__title">{{ t("admin:logging.retention.title") }}</h3>
            <p class="adm-card__hint">
              <i18next :translation="t('admin:logging.retention.hint')">
                <template #event>
                  <span class="sup-mono">{{ CODE.purgeEvent }}</span>
                </template>
              </i18next>
            </p>
          </div>
        </header>
        <div class="adm-rows">
          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                for="jnl-duree"
                :title="t('admin:logging.retention.duration_hint')"
                >{{ t("admin:logging.retention.duration") }}</label
              >
            </div>
            <div>
              <div class="flex items-center gap-2 flex-wrap">
                <input
                  id="jnl-duree"
                  v-model.number="adm.auditForm.retention_days"
                  type="number"
                  min="180"
                  max="1095"
                  step="1"
                  class="set-input adm-num"
                  data-field="audit:retention_days"
                  aria-describedby="jnl-duree-aide"
                  :aria-invalid="adm.auditValidDuration ? undefined : 'true'"
                />
                <span id="jnl-duree-aide" class="adm-unit"
                  >{{ t("admin:logging.days")
                  }}{{ adm.auditValidDuration ? " · " + inMonths(adm.auditForm.retention_days) : "" }}</span
                >
                <span class="sup-puces" role="group" :aria-label="t('admin:logging.retention.presets')">
                  <button
                    v-for="d in DURATIONS"
                    :key="d.n"
                    type="button"
                    class="adm-chip"
                    :aria-pressed="adm.auditForm.retention_days === d.n ? 'true' : 'false'"
                    @click="adm.auditForm.retention_days = d.n"
                  >
                    {{ t(d.l) }}
                  </button>
                </span>
              </div>
              <div v-if="!adm.auditValidDuration" class="jnl-champ-err" role="alert">
                {{ t("admin:logging.retention.out_of_range") }}
              </div>
              <div v-else-if="adm.auditDeleted" class="jnl-avertir">
                <i class="ph ph-warning" aria-hidden="true"></i>
                {{
                  t(
                    adm.auditSettings?.hold
                      ? "admin:logging.purge_will_delete_hold"
                      : "admin:logging.purge_will_delete",
                    {
                      ...count(adm.auditDeleted),
                    },
                  )
                }}
              </div>
              <div v-if="adm.auditSaveError" class="jnl-champ-err" role="alert">
                {{ adm.auditSaveError }}
              </div>
            </div>
          </div>
          <div
            v-if="
              adm.auditState.retention.invalid ||
              adm.auditState.retention.from_witness ||
              adm.auditState.retention.out_of_bounds
            "
            class="adm-row adm-row--full"
          >
            <div class="jnl-avertir" role="status">
              <i class="ph ph-warning" aria-hidden="true"></i>
              <template v-if="adm.auditState.retention.invalid">
                {{ t("admin:logging.retention.unreadable") }}
              </template>
              <template v-else-if="adm.auditState.retention.from_witness">
                {{ t("admin:logging.retention.from_witness") }}
              </template>
              <template v-else>
                {{ t("admin:logging.retention.out_of_bounds") }}
              </template>
              <button
                id="jnl-reecrire"
                type="button"
                class="adm-btn adm-tool adm-btn--sm"
                :disabled="!adm.auditValidDuration"
                @click="adm.rewriteAudit()"
              >
                {{ t("admin:logging.retention.rewrite") }}
              </button>
            </div>
          </div>
          <div class="adm-row">
            <div>
              <span class="adm-row__label">{{ t("admin:logging.current_log") }}</span>
            </div>
            <div class="text-sm adm-muted">
              {{ t("admin:logging.files", count(adm.auditState.files)) }} ·
              {{ formatBytes(adm.auditState.bytes) }}
              <template v-if="adm.auditState.oldest">
                ·
                {{
                  t("admin:logging.from_to", {
                    from: formatServerDay(adm.auditState.oldest),
                    to: formatServerDay(adm.auditState.newest ?? ""),
                  })
                }}
              </template>
            </div>
          </div>
          <div class="adm-row">
            <div>
              <span class="adm-row__label">{{ t("admin:logging.next_purge") }}</span>
            </div>
            <div>
              <span v-if="adm.auditState.retention.hold" class="adm-status" data-state="unknown">
                <i class="ph ph-snowflake" aria-hidden="true"></i> {{ t("admin:logging.suspended_hold") }}
              </span>
              <span
                v-else-if="
                  adm.auditState.retention.invalid ||
                  (adm.auditState.forwarding.expected &&
                    (!adm.auditState.forwarding.agent ||
                      !adm.auditState.forwarding.rule ||
                      adm.auditState.forwarding.active !== true))
                "
                class="adm-status"
                data-state="down"
              >
                <i class="ph ph-warning-octagon" aria-hidden="true"></i>
                {{
                  adm.auditState.retention.invalid
                    ? t("admin:logging.suspended_unreadable")
                    : t("admin:logging.suspended_forwarding")
                }}
              </span>
              <span v-else class="adm-status" data-state="ok">
                <i class="ph ph-check-circle" aria-hidden="true"></i> {{ t("admin:logging.tonight") }}
              </span>
            </div>
          </div>
        </div>
      </section>

      <section class="adm-card">
        <header class="adm-card__head">
          <i class="ph ph-snowflake adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 class="adm-card__title">{{ t("admin:logging.hold.title") }}</h3>
            <p class="adm-card__hint">
              {{ t("admin:logging.hold.hint") }}
            </p>
          </div>
        </header>
        <div class="adm-rows">
          <template v-if="adm.auditState.retention.hold">
            <div class="adm-row adm-row--full">
              <div class="jnl-gel-actif" role="status">
                <i class="ph ph-snowflake" aria-hidden="true"></i>
                <div>
                  <b>{{ t("admin:logging.hold_active") }}</b><br />
                  {{ t("admin:logging.reason_is", { reason: adm.auditState.retention.hold_reason }) }}
                  <template v-if="adm.auditState.retention.eligible_files">
                    <br /><span class="adm-muted">{{
                      t("admin:logging.kept_beyond", count(adm.auditState.retention.eligible_files))
                    }}</span>
                  </template>
                </div>
              </div>
            </div>
            <div class="adm-row">
              <div></div>
              <div>
                <button
                  id="jnl-lever"
                  type="button"
                  class="adm-btn adm-btn--danger"
                  :disabled="adm.auditFreezeInProgress"
                  @click="adm.liftFreeze()"
                >
                  <i class="ph ph-sun" aria-hidden="true"></i> {{ t("admin:logging.hold.lift") }}
                </button>
                <div v-if="adm.auditFreezeError" class="jnl-champ-err" role="alert">
                  {{ adm.auditFreezeError }}
                </div>
              </div>
            </div>
          </template>
          <div v-else class="adm-row">
            <div>
              <label class="adm-row__label" for="jnl-motif" :title="t('admin:logging.hold.reason_hint')">{{
                t("admin:logging.hold.reason")
              }}</label>
            </div>
            <div>
              <div class="flex items-center gap-2 flex-wrap">
                <input
                  id="jnl-motif"
                  v-model="adm.auditReason"
                  class="set-input"
                  style="flex: 1; min-width: 14rem"
                  maxlength="500"
                  :placeholder="t('admin:logging.hold.reason_placeholder')"
                  @keydown.enter.prevent="adm.geler()"
                />
                <button
                  id="jnl-geler"
                  type="button"
                  class="adm-btn adm-btn--warn"
                  :disabled="adm.auditReason.trim().length < 5 || adm.auditFreezeInProgress"
                  :title="
                    adm.auditReason.trim().length < 5 ? t('admin:logging.freeze_reason_hint') : undefined
                  "
                  @click="adm.geler()"
                >
                  <i class="ph ph-snowflake" aria-hidden="true"></i> {{ t("admin:logging.hold.freeze") }}
                </button>
              </div>
              <div v-if="adm.auditFreezeError" class="jnl-champ-err" role="alert">
                {{ adm.auditFreezeError }}
              </div>
            </div>
          </div>
        </div>
      </section>

      <section class="adm-card">
        <header class="adm-card__head">
          <i class="ph ph-share-network adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 class="adm-card__title">{{ t("admin:logging.forwarding.title") }}</h3>
            <p class="adm-card__hint">
              {{ t("admin:logging.forwarding.hint") }}
            </p>
          </div>
        </header>
        <div class="adm-rows">
          <div class="adm-row">
            <div>
              <span class="adm-row__label" :title="t('admin:logging.forwarding.expected_hint')">{{
                t("admin:logging.forwarding.expected")
              }}</span>
            </div>
            <div>
              <label class="relative inline-flex items-center gap-2 cursor-pointer">
                <input
                  v-model="adm.auditForm.forwarding_expected"
                  type="checkbox"
                  class="sr-only peer"
                  data-field="audit:forwarding_expected"
                  :aria-label="t('admin:logging.forwarding.expected')"
                />
                <span
                  class="set-switch-track block peer-checked:bg-blue-600 peer-checked:border-blue-600"
                ></span>
                <span class="text-sm">{{
                  adm.auditForm.forwarding_expected
                    ? t("admin:logging.expected_yes")
                    : t("admin:logging.expected_no")
                }}</span>
              </label>
            </div>
          </div>
          <div class="adm-row adm-row--top">
            <div>
              <span class="adm-row__label">{{ t("admin:logging.forwarding.host_state") }}</span>
              <span class="adm-row__hint" :title="isoUtc(adm.auditState.generated_at)">{{
                t("admin:logging.read_at", { time: localDateTime(adm.auditState.generated_at) })
              }}</span>
            </div>
            <dl class="sup-champs sup-champs--page">
              <dt>{{ t("admin:logging.forwarding.agent") }}</dt>
              <dd>
                <template v-if="adm.auditState.forwarding.agent">
                  {{ adm.auditState.forwarding.agent }}
                </template>
                <span v-else class="adm-status" data-state="down"
                  ><i class="ph ph-x-circle" aria-hidden="true"></i>
                  {{ t("admin:logging.forwarding.no_agent") }}</span
                >
              </dd>
              <dt>{{ t("admin:logging.forwarding.service") }}</dt>
              <dd>
                <span v-if="adm.auditState.forwarding.active === true" class="adm-status" data-state="ok"
                  ><i class="ph ph-check-circle" aria-hidden="true"></i>
                  {{ t("admin:logging.forwarding.active") }}</span
                >
                <span
                  v-else-if="adm.auditState.forwarding.active === false"
                  class="adm-status"
                  data-state="down"
                  ><i class="ph ph-x-circle" aria-hidden="true"></i>
                  {{ t("admin:logging.forwarding.stopped") }}</span
                >
                <span v-else class="adm-status" data-state="unknown"
                  ><i class="ph ph-question" aria-hidden="true"></i>
                  {{ t("admin:logging.forwarding.unknown") }}</span
                >
              </dd>
              <dt>{{ t("admin:logging.forwarding.rule") }}</dt>
              <dd class="sup-mono">{{ adm.auditState.forwarding.rule || t("admin:logging.rule_absent") }}</dd>
              <dt>{{ t("admin:logging.forwarding.collector") }}</dt>
              <dd>
                <template v-if="adm.auditState.forwarding.collector">
                  <span class="sup-mono">{{ adm.auditState.forwarding.collector }}</span><span
                    v-if="adm.auditState.forwarding.transport"
                    class="adm-muted"
                  >
                    · {{ adm.auditState.forwarding.transport }}</span
                  >
                </template>
                <template v-else>—</template>
              </dd>
              <dt>{{ t("admin:logging.forwarding.queue") }}</dt>
              <dd>
                <template v-if="adm.auditState.forwarding.queue">
                  {{ adm.auditState.forwarding.queue.type }}
                  <template v-if="adm.auditState.forwarding.queue.file">
                    · <span class="sup-mono">{{ adm.auditState.forwarding.queue.file }}</span>
                  </template>
                  <template v-if="adm.auditState.forwarding.queue.max_disk">
                    · {{ t("admin:logging.queue_max", { size: adm.auditState.forwarding.queue.max_disk }) }}
                  </template>
                </template>
                <template v-else>—</template>
              </dd>
              <template v-for="c in adm.auditState.forwarding.certificates" :key="c.path">
                <dt>{{ c.role === "ca" ? t("admin:logging.cert_ca") : t("admin:logging.cert_client") }}</dt>
                <dd>
                  <span class="sup-mono">{{ c.path }}</span><br />
                  <span class="adm-status" :data-state="certificateState(c.days_left)">
                    <i class="ph" :class="stateIcon(certificateState(c.days_left))" aria-hidden="true"></i>
                    <template v-if="c.readable && c.days_left !== null">
                      <span :title="c.expires_at ?? undefined">{{
                        t(c.days_left < 0 ? "admin:logging.expired_on" : "admin:logging.expires_on", {
                          date: dayLabel(c.expires_at),
                        })
                      }}</span>
                      ·
                      {{
                        c.days_left === 0
                          ? t("admin:logging.today")
                          : t(
                              c.days_left < 0 ? "admin:logging.since_days" : "admin:logging.in_days",
                              count(Math.abs(c.days_left)),
                            )
                      }}
                    </template>
                    <template v-else>{{ t("admin:logging.unreadable_by_elpis") }}</template>
                  </span>
                </dd>
              </template>
            </dl>
          </div>
          <details v-if="!adm.auditState.forwarding.rule" class="adm-details adm-details--rows">
            <summary>{{ t("admin:logging.forwarding.setup_summary") }}</summary>
            <div class="adm-row adm-row--full">
              <div class="space-y-2 text-sm adm-muted">
                <p>
                  <i18next :translation="t('admin:logging.setup_no_rule')">
                    <template #file>
                      <span class="sup-mono">{{ CODE.example }}</span>
                    </template>
                  </i18next>
                </p>
                <p>
                  <i18next :translation="t('admin:logging.setup_steps')">
                    <template #target>
                      <span class="sup-mono">{{ CODE.target }}</span>
                    </template>
                    <template #command>
                      <span class="sup-mono">{{ CODE.setup }}</span>
                    </template>
                    <template #guide>
                      <span class="sup-mono">{{ CODE.guide }}</span>
                    </template>
                  </i18next>
                </p>
              </div>
            </div>
          </details>
          <div class="adm-row adm-row--top">
            <div>
              <span class="adm-row__label" :title="t('admin:logging.test.hint')">{{
                t("admin:logging.test.label")
              }}</span>
            </div>
            <div>
              <button
                id="jnl-test"
                type="button"
                class="adm-btn adm-tool"
                :disabled="adm.auditTestInProgress || adm.auditTestPending"
                @click="adm.writeTestAudit()"
              >
                <i class="ph ph-paper-plane-tilt" aria-hidden="true"></i> {{ t("admin:logging.test.write") }}
              </button>
              <span v-if="adm.auditTestPending" class="adm-unit"> {{ t("admin:logging.test_wait") }}</span>
              <div v-if="adm.auditTestError" class="jnl-champ-err" role="alert">
                {{ adm.auditTestError }}
              </div>
              <div v-if="adm.auditTest" class="jnl-nonce" role="status">
                <i class="ph ph-check-circle" aria-hidden="true"></i>
                <span
                  ><i18next :translation="t('admin:logging.test_written')">
                    <template #event
                      ><span class="sup-mono">{{ CODE.testEvent }}</span></template
                    >
                    <template #time
                      ><span :title="isoUtc(adm.auditTest.ts)">{{
                        localDateTime(adm.auditTest.ts)
                      }}</span></template
                    >
                  </i18next></span
                >
                <code>{{ adm.auditTest.nonce }}</code>
                <button
                  type="button"
                  class="adm-btn adm-btn--icon"
                  :title="t('admin:logging.test.copy')"
                  :aria-label="t('admin:logging.test.copy')"
                  @click="adm.copyNonce()"
                >
                  <i class="ph ph-copy" aria-hidden="true"></i>
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section class="adm-card">
        <header class="adm-card__head">
          <i class="ph ph-folder-lock adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 class="adm-card__title">{{ t("admin:logging.storage.title") }}</h3>
          </div>
          <div class="adm-card__actions">
            <button
              type="button"
              class="adm-btn adm-btn--quiet adm-btn--sm"
              @click="adm.goAdminPage('logs', 'security')"
            >
              {{ t("admin:logging.storage.open_log") }} <i class="ph ph-arrow-right" aria-hidden="true"></i>
            </button>
          </div>
        </header>
        <div class="adm-rows">
          <div class="adm-row adm-row--full">
            <dl class="sup-champs sup-champs--page">
              <dt>{{ t("admin:logging.storage.folder") }}</dt>
              <dd>
                <span class="sup-mono">{{ adm.auditState.directory }}</span>
                <span v-if="adm.auditState.mode" class="adm-muted">
                  · {{ t("admin:logging.permissions", { mode: adm.auditState.mode }) }}</span
                >
                <span v-if="adm.auditState.world_readable" class="adm-status" data-state="down">
                  <i class="ph ph-warning-octagon" aria-hidden="true"></i>
                  {{ t("admin:logging.storage.world_readable") }}
                </span>
                <template v-if="adm.auditState.fallback_directory">
                  <br /><span class="adm-status" data-state="warn"
                    ><i class="ph ph-warning" aria-hidden="true"></i>
                    {{ t("admin:logging.fallback_directory") }}</span
                  >
                </template>
              </dd>
              <dt>{{ t("admin:logging.storage.signature") }}</dt>
              <dd>
                <template v-if="adm.auditState.signed">
                  <span class="adm-status" data-state="ok"
                    ><i class="ph ph-seal-check" aria-hidden="true"></i>
                    {{ t("admin:logging.storage.signature_active") }}</span
                  >
                  <span v-if="adm.auditState.kid" class="adm-muted">
                    · {{ t("admin:logging.hmac_key", { kid: adm.auditState.kid }) }}</span
                  >
                </template>
                <template v-else>
                  <span class="adm-status" data-state="warn"
                    ><i class="ph ph-seal-warning" aria-hidden="true"></i>
                    {{ t("admin:logging.storage.signature_absent") }}</span
                  >
                  <span class="adm-muted">
                    · {{ t("admin:logging.storage.key_missing", { path: CODE.key }) }}</span
                  >
                </template>
              </dd>
              <dt>{{ t("admin:logging.storage.files") }}</dt>
              <dd>
                {{ t("admin:logging.files", count(adm.auditState.files)) }} ·
                {{ formatBytes(adm.auditState.bytes) }}
                <span v-if="adm.auditState.oldest" class="adm-muted"
                  >· {{ t("admin:logging.oldest", { day: formatServerDay(adm.auditState.oldest) }) }}</span
                >
              </dd>
              <dt>{{ t("admin:logging.storage.disk") }}</dt>
              <dd>
                <template v-if="adm.auditState.disk">
                  {{
                    t("admin:logging.disk_free", {
                      free: formatBytes(adm.auditState.disk.free_bytes),
                      total: formatBytes(adm.auditState.disk.total_bytes),
                    })
                  }}
                  <span v-if="adm.auditState.disk.days_left !== null" class="adm-muted"
                    >·
                    {{
                      adm.auditState.disk.days_left === 0
                        ? t("admin:logging.full_today")
                        : t("admin:logging.full_in", count(adm.auditState.disk.days_left))
                    }}</span
                  >
                </template>
                <span v-else class="adm-muted">{{ t("admin:logging.forwarding.unknown") }}</span>
              </dd>
              <dt>{{ t("admin:logging.storage.writes") }}</dt>
              <dd>
                <template v-if="adm.auditState.write_failures.count">
                  <span class="adm-status" data-state="down"
                    ><i class="ph ph-warning-octagon" aria-hidden="true"></i>
                    {{ t("admin:logging.write_failures", count(adm.auditState.write_failures.count)) }}</span
                  >
                  <br /><span class="sup-mono adm-muted">{{ adm.auditState.write_failures.last_error }}</span>
                </template>
                <span v-else class="adm-status" data-state="ok"
                  ><i class="ph ph-check-circle" aria-hidden="true"></i>
                  {{ t("admin:logging.storage.no_failure") }}</span
                >
              </dd>
              <dt>{{ t("admin:logging.storage.clock") }}</dt>
              <dd>
                <span v-if="adm.auditState.clock_synchronized === true" class="adm-status" data-state="ok"
                  ><i class="ph ph-check-circle" aria-hidden="true"></i>
                  {{ t("admin:logging.storage.clock_synced") }}</span
                >
                <template v-else-if="adm.auditState.clock_synchronized === false">
                  <span class="adm-status" data-state="warn"
                    ><i class="ph ph-warning" aria-hidden="true"></i>
                    {{ t("admin:logging.storage.clock_not_synced") }}</span
                  >
                  <span class="adm-muted"> · {{ t("admin:logging.storage.configure_chrony") }}</span>
                </template>
                <span v-else class="adm-status" data-state="unknown"
                  ><i class="ph ph-question" aria-hidden="true"></i>
                  {{ t("admin:logging.storage.clock_unknown") }}</span
                >
              </dd>
            </dl>
          </div>
          <div class="adm-row adm-row--full">
            <table class="adm-table w-full jnl-ecrivains">
              <thead>
                <tr>
                  <th class="text-left">{{ t("admin:logging.writers.writer") }}</th>
                  <th class="text-left">{{ t("admin:logging.writers.last_line") }}</th>
                  <th class="text-left">{{ t("admin:logging.writers.last_action") }}</th>
                  <th class="text-left">{{ t("admin:logging.writers.state") }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-if="!adm.auditState.writers.length">
                  <td colspan="4" class="text-center adm-empty">
                    {{ t("admin:logging.writers.none") }}
                  </td>
                </tr>
                <tr v-for="w in adm.auditState.writers" :key="w.host + w.service + w.boot">
                  <td>
                    {{ w.service }}
                    <span class="adm-muted sup-mono" :title="w.host + ' · ' + w.boot"
                      >{{ w.boot.slice(0, 8) }}…</span
                    >
                  </td>
                  <td class="sup-quand" :title="isoUtc(w.last_ts)">{{ localDateTime(w.last_ts) }}</td>
                  <td>
                    <span class="sup-mono">{{ w.last_action }}</span>
                  </td>
                  <td>
                    <span v-if="w.stopped" class="adm-status" data-state="off"
                      ><i class="ph ph-stop-circle" aria-hidden="true"></i>
                      {{ t("admin:logging.writers.stopped_cleanly") }}</span
                    >
                    <span v-else-if="(w.failures ?? 0) > 0" class="adm-status" data-state="down"
                      ><i class="ph ph-warning-octagon" aria-hidden="true"></i>
                      {{ t("admin:logging.failures", count(w.failures ?? 0)) }}</span
                    >
                    <span v-else class="adm-status" data-state="ok"
                      ><i class="ph ph-check-circle" aria-hidden="true"></i>
                      {{ t("admin:logging.writers.running") }}</span
                    >
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>
