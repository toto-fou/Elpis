<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/SandboxPage.vue — pages Sandbox. -->
<script setup lang="ts">
import { useAdminDomain } from "../../features/admin/domain";
import ConsoleSwitch from "./ConsoleSwitch.vue";
import ConsoleNumberField from "./ConsoleNumberField.vue";
import NetworkProfilePanel from "./NetworkProfilePanel.vue";
import { t } from "../../platform/i18n";

const adm = useAdminDomain();
const RUNTIME_PLACEHOLDER = "runsc";
const IDENTITY_PLACEHOLDER = "10001:10001";
const FLAGS_PLACEHOLDER = "--shm-size=2g\n--ulimit=nofile=4096:8192";
</script>

<template>
  <div
    v-if="
      ['sandbox-limits', 'sandbox-network', 'sandbox-toolhosts', 'sandbox-containers'].includes(adm.adminTab)
    "
    class="animate-[fadeIn_0.2s]"
  >
    <div class="space-y-6 min-w-0">
      <div
        v-if="adm.execHealthcheck"
        :class="[
          'rounded-lg px-4 py-2.5 text-xs flex items-center gap-3 flex-wrap border',
          adm.execHealthcheck.daemon_ok && adm.execHealthcheck.image_loaded
            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
            : adm.execHealthcheck.daemon_ok
              ? 'bg-amber-50 text-amber-800 border-amber-200'
              : 'bg-red-50 text-red-800 border-red-200',
        ]"
      >
        <i
          :class="[
            'ph text-base',
            adm.execHealthcheck.daemon_ok && adm.execHealthcheck.image_loaded
              ? 'ph-check-circle'
              : adm.execHealthcheck.daemon_ok
                ? 'ph-warning'
                : 'ph-x-circle',
          ]"
          aria-hidden="true"
        ></i>
        <span
          >{{ t("admin:sandbox.docker.title") }}
          <span class="font-mono">{{ adm.execHealthcheck.server_version || "?" }}</span></span
        >
        <span class="opacity-30" aria-hidden="true">•</span>
        <span class="flex items-center gap-1.5 min-w-0">
          <span class="truncate"
            >{{ t("admin:sandbox.docker.image") }}
            <code class="font-mono">{{ adm.execHealthcheck.image }}</code></span
          >
          <i
            :class="
              adm.execHealthcheck.image_loaded ? 'ph ph-check text-emerald-700' : 'ph ph-x text-red-600'
            "
            :title="
              adm.execHealthcheck.image_loaded
                ? t('admin:sandbox.docker.image_loaded')
                : t('admin:sandbox.docker.image_missing')
            "
          ></i>
        </span>
        <button
          :title="t('admin:sandbox.docker.refresh_title')"
          class="ml-auto opacity-70 hover:opacity-100 transition-opacity"
          @click="adm.loadExecConfig"
        >
          <i class="ph ph-arrow-clockwise" aria-hidden="true"></i>
        </button>
      </div>

      <div
        v-if="adm.execHealthcheck && adm.execHealthcheck.daemon_ok && !adm.execHealthcheck.image_loaded"
        class="text-xs text-amber-800 bg-amber-50/60 border border-amber-200 rounded-lg px-3 py-2 font-mono whitespace-pre-line"
      >
        {{ adm.execHealthcheck.image_hint }}
      </div>

      <div
        v-if="['sandbox-limits', 'sandbox-network'].includes(adm.adminTab) && !adm.execLoaded"
        class="adm-card"
        aria-busy="true"
      >
        <span class="sr-only" role="status">{{ t("admin:sandbox.loading") }}</span>
        <div class="adm-card__head"><div class="adm-skeleton w-40"></div></div>
        <div class="adm-rows">
          <div v-for="m in 3" :key="'sbk' + m" class="adm-row">
            <div class="adm-skeleton w-32"></div>
            <div class="adm-skeleton w-full"></div>
          </div>
        </div>
      </div>

      <div
        v-if="['sandbox-limits', 'sandbox-network'].includes(adm.adminTab) && adm.staleNetContainers.length"
        class="rounded-md border border-amber-200 bg-amber-50 px-3 py-2.5"
      >
        <p class="text-xs text-amber-800 font-medium flex items-center gap-1.5">
          <i class="ph ph-warning" aria-hidden="true"></i>
          {{ t("admin:sandbox.stale.title", { value: adm.staleNetContainers.length }) }}
        </p>
        <p class="text-[11px] text-amber-700 mt-0.5">
          {{ t("admin:sandbox.stale.help") }}
        </p>
        <div class="mt-1.5 flex items-center gap-2 flex-wrap">
          <span
            v-for="c in adm.staleNetContainers"
            :key="c.container"
            class="text-[11px] font-mono px-1.5 py-0.5 rounded bg-white border border-amber-200 text-amber-800"
            >{{ c.username || c.user_id }}</span
          >
          <button
            :disabled="adm.staleNetBusy"
            class="adm-btn adm-btn--warn adm-btn--sm"
            @click="adm.recreateStaleNetContainers"
          >
            <i
              class="ph"
              :class="adm.staleNetBusy ? 'ph-spinner animate-spin' : 'ph-arrows-clockwise'"
              aria-hidden="true"
            ></i>
            {{ t("admin:sandbox.stale.recreate") }}
          </button>
        </div>
      </div>

      <section
        v-if="adm.adminTab === 'sandbox-limits' && adm.execLoaded"
        id="sandbox-limits"
        class="adm-card scroll-mt-32"
      >
        <header class="adm-card__head">
          <i class="ph ph-gauge adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 class="adm-card__title">{{ t("admin:sandbox.limits.title") }}</h3>
            <span class="sr-only">{{ t("admin:sandbox.limits.help") }}</span>
          </div>
        </header>
        <div class="adm-rows">
          <div class="adm-row">
            <div>
              <label class="adm-row__label" :title="t('admin:sandbox.limits.memory_help')" for="sb-mem">{{
                t("admin:sandbox.limits.memory")
              }}</label>
              <span class="sr-only">{{ t("admin:sandbox.limits.memory_help") }}</span>
            </div>
            <ConsoleNumberField
              id="sb-mem"
              v-model="adm.execConfig.limits.memory_mb"
              data-field="exec:limits.memory_mb"
              min="256"
              max="65536"
              class="font-mono"
              :unit="t('admin:fields.unit_mb')"
            />
          </div>
          <div class="adm-row">
            <div>
              <label class="adm-row__label" :title="t('admin:sandbox.limits.cpu_help')" for="sb-cpu">{{
                t("admin:sandbox.limits.cpu")
              }}</label>
              <span class="sr-only">{{ t("admin:sandbox.limits.cpu_help") }}</span>
            </div>
            <ConsoleNumberField
              id="sb-cpu"
              v-model="adm.execConfig.limits.cpu_quota_pct"
              data-field="exec:limits.cpu_quota_pct"
              min="10"
              max="1600"
              class="font-mono"
              unit="%"
            />
          </div>
          <div class="adm-row">
            <div>
              <label class="adm-row__label" :title="t('admin:sandbox.limits.processes_help')" for="sb-pids">{{
                t("admin:sandbox.limits.processes")
              }}</label>
              <span class="sr-only">{{ t("admin:sandbox.limits.processes_help") }}</span>
            </div>
            <ConsoleNumberField
              id="sb-pids"
              v-model="adm.execConfig.limits.pids_max"
              data-field="exec:limits.pids_max"
              min="16"
              max="8192"
              class="font-mono"
              :unit="t('admin:sandbox.limits.pids_unit')"
            />
          </div>
          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:sandbox.limits.timeout_help')"
                for="sb-timeout"
                >{{ t("admin:sandbox.limits.timeout") }}</label
              >
              <span class="sr-only">{{ t("admin:sandbox.limits.timeout_help") }}</span>
            </div>
            <ConsoleNumberField
              id="sb-timeout"
              v-model="adm.execConfig.limits.timeout_s"
              data-field="exec:limits.timeout_s"
              min="5"
              max="7200"
              class="font-mono"
              :unit="t('admin:fields.unit_s')"
            />
          </div>
        </div>
      </section>

      <section
        v-if="adm.adminTab === 'sandbox-limits' && adm.execLoaded"
        id="sandbox-disk"
        class="adm-card scroll-mt-32"
      >
        <header class="adm-card__head">
          <i class="ph ph-hard-drives adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 class="adm-card__title">{{ t("admin:sandbox.disk.title") }}</h3>
            <span class="sr-only">{{ t("admin:sandbox.disk.help") }}</span>
          </div>
        </header>
        <div class="adm-rows">
          <div class="adm-row">
            <div>
              <label class="adm-row__label" :title="t('admin:sandbox.disk.warn_help')" for="sb-disk-warn">{{
                t("admin:sandbox.disk.warn")
              }}</label>
              <span class="sr-only">{{ t("admin:sandbox.disk.warn_help") }}</span>
            </div>
            <ConsoleNumberField
              id="sb-disk-warn"
              v-model="adm.execConfig.disk.warn_pct"
              data-field="exec:disk.warn_pct"
              min="10"
              max="99"
              class="font-mono"
              unit="%"
            />
          </div>
          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:sandbox.disk.refuse_help')"
                for="sb-disk-refuse"
                >{{ t("admin:sandbox.disk.refuse") }}</label
              >
              <span class="sr-only">{{ t("admin:sandbox.disk.refuse_help") }}</span>
            </div>
            <ConsoleNumberField
              id="sb-disk-refuse"
              v-model="adm.execConfig.disk.refuse_pct"
              data-field="exec:disk.refuse_pct"
              min="11"
              max="100"
              class="font-mono"
              unit="%"
            />
          </div>
          <p
            v-if="adm.execConfig.disk.warn_pct >= adm.execConfig.disk.refuse_pct"
            role="alert"
            class="py-2 text-[11px] text-red-600 flex items-center gap-1.5"
          >
            <i class="ph ph-warning-circle shrink-0" aria-hidden="true"></i>
            {{ t("admin:sandbox.disk.order_error") }}
          </p>
        </div>
      </section>

      <section
        v-if="adm.adminTab === 'sandbox-limits' && adm.execLoaded"
        id="sandbox-policy"
        class="adm-card scroll-mt-32"
      >
        <header class="adm-card__head">
          <i class="ph ph-shield adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 class="adm-card__title">{{ t("admin:sandbox.policy.title") }}</h3>
            <span class="sr-only">{{ t("admin:sandbox.policy.help") }}</span>
          </div>
        </header>
        <div class="adm-rows">
          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:sandbox.policy.force_docker_help')"
                for="sb-force-docker"
                >{{ t("admin:sandbox.policy.force_docker") }}</label
              >
              <span class="sr-only">{{ t("admin:sandbox.policy.force_docker_help") }}</span>
            </div>
            <ConsoleSwitch
              id="sb-force-docker"
              v-model="adm.execConfig.force_user_docker"
              data-field="exec:force_user_docker"
              :on-label="t('admin:sandbox.policy.forced')"
              :off-label="t('admin:sandbox.policy.optional')"
            />
          </div>

          <div class="adm-row">
            <div>
              <label class="adm-row__label" :title="t('admin:sandbox.policy.idle_help')" for="sb-idle">{{
                t("admin:sandbox.policy.idle")
              }}</label>
              <span class="sr-only">{{ t("admin:sandbox.policy.idle_help") }}</span>
            </div>
            <ConsoleNumberField
              id="sb-idle"
              v-model="adm.execConfig.idle_kill_hours"
              data-field="exec:idle_kill_hours"
              min="0"
              max="168"
              class="font-mono"
              :unit="t('admin:fields.unit_hours')"
            />
          </div>

          <details class="adm-details adm-details--rows">
            <summary :title="t('admin:sandbox.advanced.title_attr')">
              {{ t("admin:sandbox.advanced.title") }}
            </summary>
            <div class="adm-row">
              <div>
                <label
                  class="adm-row__label"
                  :title="t('admin:sandbox.advanced.sudo_help')"
                  for="sb-allow-sudo"
                  >{{ t("admin:sandbox.advanced.sudo") }}</label
                >
                <span class="sr-only">{{ t("admin:sandbox.advanced.sudo_help") }}</span>
              </div>
              <ConsoleSwitch
                id="sb-allow-sudo"
                v-model="adm.execConfig.allow_sudo"
                data-field="exec:allow_sudo"
                :on-label="t('admin:sandbox.advanced.sudo_allowed')"
                :off-label="t('admin:sandbox.advanced.sudo_refused')"
              />
            </div>
            <div class="adm-row">
              <div>
                <label
                  class="adm-row__label"
                  :title="t('admin:sandbox.advanced.identity_help')"
                  for="sb-exec-user"
                  >{{ t("admin:sandbox.advanced.identity") }}</label
                >
                <span class="sr-only">{{ t("admin:sandbox.advanced.identity_help") }}</span>
              </div>
              <input
                id="sb-exec-user"
                v-model="adm.execConfig.exec_user"
                data-field="exec:exec_user"
                :placeholder="IDENTITY_PLACEHOLDER"
                class="set-input font-mono text-xs max-w-[14rem]"
              />
            </div>
            <div class="adm-row">
              <div>
                <label
                  class="adm-row__label"
                  :title="t('admin:sandbox.advanced.runtime_help')"
                  for="sb-runtime"
                  >{{ t("admin:sandbox.advanced.runtime") }}</label
                >
                <span class="sr-only">{{ t("admin:sandbox.advanced.runtime_help") }}</span>
              </div>
              <input
                id="sb-runtime"
                v-model="adm.execConfig.runtime"
                data-field="exec:runtime"
                :placeholder="RUNTIME_PLACEHOLDER"
                class="set-input font-mono text-xs max-w-[14rem]"
              />
            </div>
            <div class="adm-row adm-row--top">
              <div>
                <label
                  class="adm-row__label"
                  :title="t('admin:sandbox.advanced.flags_help')"
                  for="sb-extra-args"
                  >{{ t("admin:sandbox.advanced.flags") }}
                  <code class="font-mono">{{ t("admin:sandbox.advanced.docker_run") }}</code></label
                >
                <span class="sr-only">{{ t("admin:sandbox.advanced.flags_help") }}</span>
              </div>
              <textarea
                id="sb-extra-args"
                v-model="adm.execExtraArgsText"
                rows="3"
                :placeholder="FLAGS_PLACEHOLDER"
                class="set-textarea font-mono text-xs"
              ></textarea>
            </div>
          </details>
        </div>
      </section>

      <section
        v-if="adm.adminTab === 'sandbox-limits' && adm.execLoaded"
        id="sandbox-jobs"
        class="adm-card scroll-mt-32"
      >
        <header class="adm-card__head">
          <i class="ph ph-timer adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 class="adm-card__title">{{ t("admin:sandbox.tasks.title") }}</h3>
            <span class="sr-only">{{ t("admin:sandbox.tasks.help") }}</span>
          </div>
        </header>
        <div class="adm-rows">
          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:sandbox.tasks.per_chat_help')"
                for="sb-job-max-per-chat"
                >{{ t("admin:sandbox.tasks.per_chat") }}</label
              >
              <span class="sr-only">{{ t("admin:sandbox.tasks.per_chat_help") }}</span>
            </div>
            <div class="flex items-center gap-2">
              <input
                id="sb-job-max-per-chat"
                v-model.number="adm.execConfig.jobs.max_per_chat"
                data-field="exec:jobs.max_per_chat"
                type="number"
                min="1"
                max="50"
                class="set-input adm-num font-mono"
              />
            </div>
          </div>
          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:sandbox.tasks.per_account_help')"
                for="sb-job-max-per-user"
                >{{ t("admin:sandbox.tasks.per_account") }}</label
              >
              <span class="sr-only">{{ t("admin:sandbox.tasks.per_account_help") }}</span>
            </div>
            <div class="flex items-center gap-2">
              <input
                id="sb-job-max-per-user"
                v-model.number="adm.execConfig.jobs.max_per_user"
                data-field="exec:jobs.max_per_user"
                type="number"
                min="1"
                max="200"
                class="set-input adm-num font-mono"
              />
            </div>
          </div>
          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:sandbox.tasks.depth_help')"
                for="sb-job-max-depth"
                >{{ t("admin:sandbox.tasks.depth") }}</label
              >
              <span class="sr-only">{{ t("admin:sandbox.tasks.depth_help") }}</span>
            </div>
            <div class="flex items-center gap-2">
              <input
                id="sb-job-max-depth"
                v-model.number="adm.execConfig.jobs.max_depth"
                data-field="exec:jobs.max_depth"
                type="number"
                min="1"
                max="50"
                class="set-input adm-num font-mono"
              />
            </div>
          </div>
          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:sandbox.tasks.wakes_help')"
                for="sb-job-wakes-per-hour"
                >{{ t("admin:sandbox.tasks.wakes") }}</label
              >
              <span class="sr-only">{{ t("admin:sandbox.tasks.wakes_help") }}</span>
            </div>
            <ConsoleNumberField
              id="sb-job-wakes-per-hour"
              v-model="adm.execConfig.jobs.wakes_per_hour"
              data-field="exec:jobs.wakes_per_hour"
              min="1"
              max="600"
              class="font-mono"
              :unit="t('admin:sandbox.tasks.wakes_unit')"
            />
          </div>
          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:sandbox.tasks.max_duration_help')"
                for="sb-job-max-runtime-h"
                >{{ t("admin:sandbox.tasks.max_duration") }}</label
              >
              <span class="sr-only">{{ t("admin:sandbox.tasks.max_duration_help") }}</span>
            </div>
            <ConsoleNumberField
              id="sb-job-max-runtime-h"
              v-model="adm.execConfig.jobs.max_runtime_h"
              data-field="exec:jobs.max_runtime_h"
              min="1"
              max="720"
              class="font-mono"
              :unit="t('admin:fields.unit_hours')"
            />
          </div>
          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:sandbox.tasks.event_size_help')"
                for="sb-job-event-max-bytes"
                >{{ t("admin:sandbox.tasks.event_size") }}</label
              >
              <span class="sr-only">{{ t("admin:sandbox.tasks.event_size_help") }}</span>
            </div>
            <ConsoleNumberField
              id="sb-job-event-max-bytes"
              v-model="adm.execConfig.jobs.event_max_bytes"
              data-field="exec:jobs.event_max_bytes"
              min="256"
              max="65536"
              class="font-mono"
              :unit="t('admin:fields.unit_bytes')"
            />
          </div>
          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:sandbox.tasks.wake_size_help')"
                for="sb-job-wake-max-bytes"
                >{{ t("admin:sandbox.tasks.wake_size") }}</label
              >
              <span class="sr-only">{{ t("admin:sandbox.tasks.wake_size_help") }}</span>
            </div>
            <ConsoleNumberField
              id="sb-job-wake-max-bytes"
              v-model="adm.execConfig.jobs.wake_max_bytes"
              data-field="exec:jobs.wake_max_bytes"
              min="1024"
              max="262144"
              class="font-mono"
              :unit="t('admin:fields.unit_bytes')"
            />
          </div>
          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:sandbox.tasks.concurrent_help')"
                for="sb-job-wake-concurrency"
                >{{ t("admin:sandbox.tasks.concurrent") }}</label
              >
              <span class="sr-only">{{ t("admin:sandbox.tasks.concurrent_help") }}</span>
            </div>
            <ConsoleNumberField
              id="sb-job-wake-concurrency"
              v-model="adm.execConfig.jobs.wake_concurrency"
              data-field="exec:jobs.wake_concurrency"
              min="1"
              max="8"
              class="font-mono"
              :unit="t('admin:fields.unit_turns')"
            />
          </div>
          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:sandbox.tasks.retention_help')"
                for="sb-job-retention-days"
                >{{ t("admin:sandbox.tasks.retention") }}</label
              >
              <span class="sr-only">{{ t("admin:sandbox.tasks.retention_help") }}</span>
            </div>
            <ConsoleNumberField
              id="sb-job-retention-days"
              v-model="adm.execConfig.jobs.retention_days"
              data-field="exec:jobs.retention_days"
              min="1"
              max="365"
              class="font-mono"
              :unit="t('admin:fields.unit_days')"
            />
          </div>
        </div>
      </section>

      <section
        v-if="adm.adminTab === 'sandbox-network' && adm.execLoaded"
        id="sandbox-network"
        class="adm-card scroll-mt-32"
      >
        <header class="adm-card__head">
          <i class="ph ph-network adm-card__icon" aria-hidden="true"></i>
          <div class="min-w-0">
            <h3 class="adm-card__title">
              {{ t("admin:sandbox.profiles.title") }}
              <span class="font-normal text-slate-500">· {{ adm.execConfig.network_profiles.length }}</span>
            </h3>
            <p class="adm-card__hint">
              {{ t("admin:sandbox.profiles.help") }}
            </p>
          </div>
          <div class="adm-card__actions">
            <button class="adm-btn adm-btn--primary" @click="adm.addNetworkProfile">
              <i class="ph ph-plus" aria-hidden="true"></i> {{ t("admin:sandbox.profiles.new") }}
            </button>
          </div>
        </header>

        <div class="px-5 py-3 space-y-2">
          <div
            v-for="(prof, idx) in adm.execConfig.network_profiles"
            :key="prof._uid || idx"
            :class="['np-card', prof._open ? 'np-card--open' : '']"
          >
            <div class="np-card__head">
              <button
                type="button"
                class="np-card__toggle"
                :aria-expanded="prof._open ? 'true' : 'false'"
                :aria-controls="'np-body-' + idx"
                :title="prof._open ? t('admin:sandbox.profiles.collapse') : t('admin:sandbox.profiles.edit')"
                @click="adm.toggleProfile(prof)"
              >
                <i class="ph ph-caret-right np-card__chev" aria-hidden="true"></i>
                <span :class="['np-badge', 'np-badge--' + adm.netModeKey(prof)]">
                  <i :class="['ph', adm.netModeIcon(prof)]" aria-hidden="true"></i
                  >{{ adm.netModeLabel(prof) }}
                </span>
                <span class="np-card__name">{{ prof.name || t("admin:sandbox.profiles.unnamed") }}</span>
                <span class="np-card__id">{{ prof.id }}</span>
                <span class="np-card__sum ml-auto pl-3">{{ adm.netProfileSummary(prof) }}</span>
                <span
                  v-if="adm.withoutSudo(prof)"
                  class="np-pastille np-pastille--durci"
                  :title="t('admin:sandbox.profiles.no_sudo_title')"
                  ><i class="ph ph-lock-simple" aria-hidden="true"></i
                  >{{ t("admin:sandbox.profiles.no_sudo") }}</span
                >
                <span v-if="adm.unresolvedDomains(prof).length" class="np-pastille np-pastille--warn"
                  ><i class="ph ph-warning" aria-hidden="true"></i
                  >{{
                    t("admin:sandbox.profiles.unresolved", { count: adm.unresolvedDomains(prof).length })
                  }}</span
                >
                <span
                  v-if="adm.networkAccounts"
                  class="np-pastille"
                  :title="
                    t('admin:sandbox.profiles.accounts_title', { count: adm.profileAccounts(prof).length })
                  "
                  ><i class="ph ph-users" aria-hidden="true"></i
                  ><span aria-hidden="true">{{ adm.profileAccounts(prof).length }}</span
                  ><span class="sr-only">{{
                    t("admin:sandbox.profiles.accounts_count", { count: adm.profileAccounts(prof).length })
                  }}</span></span
                >
                <i
                  v-if="adm.netProfileIssue(prof)"
                  class="ph ph-warning-circle text-red-600 shrink-0"
                  :title="adm.netProfileIssue(prof)"
                  aria-hidden="true"
                ></i>
              </button>
              <button
                v-if="prof.id !== 'isolated'"
                class="adm-btn adm-btn--icon adm-btn--icon-danger"
                :title="t('admin:sandbox.profiles.delete_title', { name: prof.name || prof.id })"
                @click="adm.removeNetworkProfile(idx)"
              >
                <i class="ph ph-x" aria-hidden="true"></i>
              </button>
            </div>

            <div class="np-depli">
              <div class="np-depli__in">
                <div :id="'np-body-' + idx" class="np-card__body">
                  <div class="np-grille">
                    <div class="min-w-0">
                      <div class="np-sec">
                        <p class="np-sec__t">
                          <i class="ph ph-identification-card" aria-hidden="true"></i
                          >{{ t("admin:sandbox.profiles.profile") }}
                        </p>
                        <div class="flex items-center gap-2 flex-wrap">
                          <input
                            v-model="prof.name"
                            :placeholder="t('admin:sandbox.profiles.name_placeholder')"
                            :aria-label="t('admin:sandbox.profiles.name_aria')"
                            class="set-input set-control--sm w-48"
                          />
                          <input
                            v-model="prof.id"
                            :disabled="prof.id === 'isolated'"
                            :aria-label="t('admin:sandbox.profiles.id_aria')"
                            :title="t('admin:sandbox.profiles.id_title')"
                            class="set-input set-control--sm font-mono w-32 disabled:opacity-60 disabled:cursor-not-allowed"
                          />
                          <input
                            v-model="prof.description"
                            :placeholder="t('admin:sandbox.profiles.description_placeholder')"
                            :aria-label="t('admin:sandbox.profiles.description_aria')"
                            class="set-input set-control--sm flex-1 min-w-40"
                          />
                        </div>
                        <p class="np-aide">{{ t("admin:sandbox.profiles.id_help") }}</p>
                        <p v-if="adm.idWarning(prof)" class="np-aide np-aide--warn">
                          <i class="ph ph-warning shrink-0" aria-hidden="true"></i>{{ adm.idWarning(prof) }}
                        </p>
                      </div>

                      <div class="np-sec">
                        <p class="np-sec__t">
                          <i class="ph ph-plugs" aria-hidden="true"></i
                          >{{ t("admin:sandbox.profiles.egress") }}
                        </p>
                        <div
                          class="np-seg"
                          role="group"
                          :aria-label="t('admin:sandbox.profiles.mode_aria', { name: prof.name || prof.id })"
                        >
                          <button
                            type="button"
                            :disabled="prof.id === 'isolated'"
                            :class="['np-seg__btn', prof.mode === 'none' ? 'is-on np-seg__btn--block' : '']"
                            :aria-pressed="prof.mode === 'none' ? 'true' : 'false'"
                            :title="
                              prof.id === 'isolated'
                                ? t('admin:sandbox.profiles.fallback_none')
                                : t('admin:sandbox.profiles.none_title')
                            "
                            @click="adm.setProfileMode(prof, 'none')"
                          >
                            <i class="ph ph-prohibit" aria-hidden="true"></i>
                            {{ t("admin:sandbox.profiles.block_all") }}
                          </button>
                          <button
                            type="button"
                            :disabled="prof.id === 'isolated'"
                            :class="[
                              'np-seg__btn',
                              prof.mode === 'allowlist_ip' ? 'is-on np-seg__btn--filter' : '',
                            ]"
                            :aria-pressed="prof.mode === 'allowlist_ip' ? 'true' : 'false'"
                            :title="t('admin:sandbox.profiles.list_title')"
                            @click="adm.setProfileMode(prof, 'allowlist_ip')"
                          >
                            <i class="ph ph-funnel" aria-hidden="true"></i>
                            {{ t("admin:sandbox.profiles.allowlist") }}
                          </button>
                          <button
                            type="button"
                            :disabled="prof.id === 'isolated'"
                            :class="['np-seg__btn', prof.mode === 'bridge' ? 'is-on np-seg__btn--open' : '']"
                            :aria-pressed="prof.mode === 'bridge' ? 'true' : 'false'"
                            :title="t('admin:sandbox.profiles.bridge_title')"
                            @click="adm.setProfileMode(prof, 'bridge')"
                          >
                            <i class="ph ph-globe-hemisphere-west" aria-hidden="true"></i>
                            {{ t("admin:sandbox.profiles.allow_all") }}
                          </button>
                        </div>
                        <p class="np-aide">{{ adm.modeHelp(prof) }}</p>
                      </div>

                      <div v-if="prof.mode === 'allowlist_ip'" class="np-sec">
                        <p class="np-sec__t">
                          <i class="ph ph-list-checks" aria-hidden="true"></i
                          >{{ t("admin:sandbox.profiles.destinations") }}
                        </p>
                        <div v-for="f in adm.netFields" :key="f.key" class="np-champ">
                          <div class="np-champ__l">
                            <label :for="'np-' + f.key + '-' + idx">{{ t(f.label) }}</label>
                            <div
                              v-if="f.key === 'ports'"
                              class="np-seg np-seg--xs"
                              role="group"
                              :aria-label="t('admin:sandbox.profiles.ports_policy_aria')"
                            >
                              <button
                                type="button"
                                :class="['np-seg__btn', adm.netPortsMode(prof) === 'all' ? 'is-on' : '']"
                                :aria-pressed="adm.netPortsMode(prof) === 'all' ? 'true' : 'false'"
                                :title="t('admin:sandbox.profiles.ports_all_title')"
                                @click="adm.setPortsMode(prof, 'all')"
                              >
                                {{ t("admin:sandbox.profiles.ports_all") }}
                              </button>
                              <button
                                type="button"
                                :class="['np-seg__btn', adm.netPortsMode(prof) === 'list' ? 'is-on' : '']"
                                :aria-pressed="adm.netPortsMode(prof) === 'list' ? 'true' : 'false'"
                                :title="t('admin:sandbox.profiles.ports_list_title')"
                                @click="adm.setPortsMode(prof, 'list')"
                              >
                                {{ t("admin:sandbox.profiles.ports_list") }}
                              </button>
                            </div>
                          </div>

                          <div v-if="f.key !== 'ports' || adm.netPortsMode(prof) === 'list'">
                            <div class="np-chips">
                              <span
                                v-for="(val, vi) in prof[f.key] || []"
                                :key="f.key + ':' + val"
                                class="np-chip"
                              >
                                <span class="np-chip__txt">{{ val }}</span>
                                <button
                                  type="button"
                                  class="np-chip__x"
                                  :aria-label="t('admin:sandbox.profiles.remove_value_aria', { value: val })"
                                  @click="adm.removeNetValue(prof, f.key, vi)"
                                >
                                  <i class="ph ph-x" aria-hidden="true"></i>
                                </button>
                              </span>
                              <span v-if="!(prof[f.key] || []).length" class="np-chips__empty">{{
                                t("admin:sandbox.profiles.no_entry")
                              }}</span>
                            </div>
                            <div class="flex items-center gap-1.5 mt-1.5">
                              <input
                                :id="'np-' + f.key + '-' + idx"
                                v-model="prof._draft[f.key]"
                                :placeholder="t(f.ph)"
                                :aria-label="t('admin:sandbox.profiles.add_aria', { field: t(f.label) })"
                                :title="t(f.title)"
                                class="set-input set-control--sm font-mono flex-1 min-w-0"
                                @keydown.enter.prevent="adm.commitNetValue(prof, f.key)"
                                @blur="adm.commitNetValue(prof, f.key)"
                              />
                              <button
                                type="button"
                                :aria-label="t('admin:sandbox.profiles.add_to_aria', { field: t(f.label) })"
                                class="adm-btn adm-btn--icon adm-tool"
                                @click="adm.commitNetValue(prof, f.key)"
                              >
                                <i class="ph ph-plus" aria-hidden="true"></i>
                              </button>
                              <button
                                v-for="q in f.quick || []"
                                :key="q.label"
                                type="button"
                                :title="
                                  t('admin:sandbox.profiles.add_preset_title', {
                                    values: q.values.join(', '),
                                  })
                                "
                                class="adm-btn adm-tool adm-btn--sm"
                                @click="adm.addNetPreset(prof, f.key, q.values)"
                              >
                                {{ t(q.label) }}
                              </button>
                            </div>
                            <p v-if="prof._err[f.key]" role="alert" class="np-aide np-aide--erreur">
                              <i class="ph ph-warning-circle shrink-0" aria-hidden="true"></i
                              >{{ prof._err[f.key] }}
                            </p>
                          </div>
                          <p class="np-aide">{{ t(f.help) }}</p>
                        </div>
                      </div>

                      <div v-if="prof.mode === 'bridge'" class="np-sec">
                        <p class="np-sec__t">
                          <i class="ph ph-shield-check" aria-hidden="true"></i
                          >{{ t("admin:sandbox.profiles.refuse_also") }}
                        </p>
                        <div class="np-cases">
                          <label v-for="pr in adm.netProtections" :key="pr.key" class="np-case">
                            <input v-model="prof[pr.key]" type="checkbox" />
                            <span class="min-w-0">
                              <span class="np-case__t">{{ t(pr.label) }}</span>
                              <span class="np-case__d">{{ t(pr.title) }}</span>
                            </span>
                          </label>
                        </div>
                        <p v-if="adm.netProtections.some((pr) => prof[pr.key] === true)" class="np-aide">
                          {{ t("admin:sandbox.profiles.protections_help") }}
                        </p>
                        <p v-else class="np-aide np-aide--warn">
                          <i class="ph ph-warning shrink-0" aria-hidden="true"></i>
                          {{ t("admin:sandbox.profiles.full_access") }}
                        </p>
                      </div>

                      <div class="np-sec">
                        <p class="np-sec__t">
                          <i class="ph ph-git-branch" aria-hidden="true"></i
                          >{{ t("admin:sandbox.profiles.git_relay") }}
                        </p>
                        <div
                          class="np-seg np-seg--xs"
                          role="group"
                          :aria-label="t('admin:sandbox.profiles.git_aria')"
                        >
                          <button
                            v-for="g in adm.gitAccess"
                            :key="g.key"
                            type="button"
                            :class="['np-seg__btn', (prof.git_access || 'all') === g.key ? 'is-on' : '']"
                            :aria-pressed="(prof.git_access || 'all') === g.key ? 'true' : 'false'"
                            :title="t(g.title)"
                            @click="prof.git_access = g.key"
                          >
                            {{ t(g.label) }}
                          </button>
                        </div>
                        <p class="np-aide">
                          {{ adm.gitAccessHelp(prof) }} {{ t("admin:sandbox.profiles.git_rule_note") }}
                        </p>
                        <template v-if="prof.git_access === 'servers'">
                          <textarea
                            v-model="prof._draft.git_servers"
                            rows="3"
                            :placeholder="t('admin:sandbox.profiles.git_servers_placeholder')"
                            :aria-label="t('admin:sandbox.profiles.git_servers_aria')"
                            :title="t('admin:sandbox.profiles.git_servers_title')"
                            class="set-input set-control--sm font-mono w-full mt-1.5"
                            @blur="adm.commitGitServers(prof)"
                          ></textarea>
                          <p v-if="prof._err.git_servers" role="alert" class="np-aide np-aide--erreur">
                            <i class="ph ph-warning-circle shrink-0" aria-hidden="true"></i
                            >{{ prof._err.git_servers }}
                          </p>
                          <p v-else-if="!(prof.git_servers || []).length" class="np-aide np-aide--warn">
                            <i class="ph ph-warning shrink-0" aria-hidden="true"></i
                            >{{ t("admin:sandbox.profiles.git_none") }}
                          </p>
                          <p class="np-aide">
                            {{ t("admin:sandbox.profiles.git_servers_help") }}
                          </p>
                        </template>
                      </div>

                      <p v-if="adm.netProfileIssue(prof)" role="alert" class="np-aide np-aide--erreur">
                        <i class="ph ph-warning-circle shrink-0" aria-hidden="true"></i>
                        {{ adm.netProfileIssue(prof) }}
                      </p>
                    </div>

                    <NetworkProfilePanel :profile="prof" />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <p class="px-5 py-2.5 border-t border-slate-100 text-xs text-slate-500">
          {{ t("admin:sandbox.profiles.applied_help") }}
        </p>
      </section>

      <section
        v-if="adm.adminTab === 'sandbox-toolhosts'"
        id="sandbox-toolhosts"
        class="adm-card scroll-mt-32"
      >
        <header class="adm-card__head">
          <i class="ph ph-hard-drives adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 class="adm-card__title">
              {{ t("admin:sandbox.hosts.title") }}
              <span v-if="adm.toolhosts" class="font-normal text-slate-500"
                >· {{ adm.toolhosts.hosts.length }}</span
              >
            </h3>
            <span class="sr-only">{{ t("admin:sandbox.hosts.help") }}</span>
          </div>
          <button
            type="button"
            class="ml-auto opacity-70 hover:opacity-100 transition-opacity"
            :title="t('admin:sandbox.hosts.refresh')"
            @click="adm.loadToolhosts"
          >
            <i class="ph ph-arrow-clockwise" aria-hidden="true"></i>
          </button>
        </header>
        <div v-if="!adm.toolhosts" class="text-xs text-slate-400 px-4 py-3">
          {{ t("common:states.loading") }}
        </div>
        <div v-else class="px-4 pb-3 space-y-3">
          <div class="text-xs text-slate-500">
            {{ t("admin:sandbox.hosts.placement") }}
            <span class="font-mono">{{ adm.toolhosts.placement.strategy || "single" }}</span><span
              v-if="adm.toolhosts.placement.host"
            >
              {{ t("admin:sandbox.hosts.default_suffix") }}
              <span class="font-mono">{{ adm.toolhosts.placement.host }}</span></span
            >
          </div>
          <table class="w-full text-xs">
            <thead>
              <tr class="text-left text-slate-500 border-b border-slate-200">
                <th class="py-1.5 pr-3 font-semibold">{{ t("admin:sandbox.hosts.host") }}</th>
                <th class="py-1.5 pr-3 font-semibold">{{ t("admin:sandbox.hosts.url") }}</th>
                <th class="py-1.5 pr-3 font-semibold">{{ t("admin:sandbox.hosts.status") }}</th>
                <th class="py-1.5 pr-3 font-semibold">{{ t("admin:sandbox.hosts.families") }}</th>
                <th class="py-1.5 pr-3 font-semibold">{{ t("admin:sandbox.hosts.accounts") }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="h in adm.toolhosts.hosts" :key="h.id" class="border-b border-slate-100 align-top">
                <td class="py-1.5 pr-3 font-mono">{{ h.id }}</td>
                <td class="py-1.5 pr-3 font-mono text-[11px] break-all">
                  {{ h.url
                  }}<span v-if="!h.has_token" class="ml-1 text-amber-700">{{
                    t("admin:sandbox.hosts.no_token")
                  }}</span>
                </td>
                <td class="py-1.5 pr-3">
                  <span v-if="h.reachable === true" class="text-emerald-700"
                    >{{ t("admin:sandbox.hosts.reachable")
                    }}<span v-if="h.health && h.health.tools">
                      {{ t("admin:sandbox.hosts.tools", { count: h.health.tools }) }}</span
                    ></span
                  >
                  <span v-else-if="h.reachable === false" class="text-red-700" :title="h.error || ''">{{
                    t("admin:sandbox.hosts.unreachable")
                  }}</span>
                  <span v-else class="text-slate-500">—</span>
                </td>
                <td class="py-1.5 pr-3 text-[11px]">
                  {{ h.health && h.health.families ? h.health.families.join(", ") : "—" }}
                </td>
                <td class="py-1.5 pr-3">{{ h.accounts }}</td>
              </tr>
            </tbody>
          </table>
          <div v-if="adm.toolhosts.placement.strategy === 'by_user'">
            <div class="text-xs font-semibold text-slate-600 mb-1">
              {{ t("admin:sandbox.hosts.assignments") }}
              <span class="font-normal text-slate-500">· {{ adm.toolhosts.placements.length }}</span>
            </div>
            <div v-if="adm.toolhosts.placements.length === 0" class="text-xs text-slate-400">
              {{ t("admin:sandbox.hosts.no_assignment") }}
            </div>
            <table v-else class="w-full text-xs">
              <tbody>
                <tr v-for="p in adm.toolhosts.placements" :key="p.user_id" class="border-b border-slate-100">
                  <td class="py-1 pr-3">{{ p.username || "#" + p.user_id }}</td>
                  <td class="py-1 pr-3 font-mono">{{ p.host_id }}</td>
                  <td class="py-1 pr-3">
                    <select v-model="adm.toolhostMoveTarget[p.user_id]" class="set-input text-[11px] py-0.5">
                      <option value="">{{ t("admin:sandbox.hosts.to") }}</option>
                      <option
                        v-for="h in adm.toolhosts.hosts"
                        :key="h.id"
                        :value="h.id"
                        :disabled="h.id === p.host_id"
                      >
                        {{ h.id }}
                      </option>
                    </select>
                  </td>
                  <td class="py-1 pr-3 whitespace-nowrap">
                    <button
                      type="button"
                      :disabled="!adm.toolhostMoveTarget[p.user_id] || adm.toolhostBusy"
                      class="adm-btn adm-tool adm-btn--sm"
                      @click="adm.migrateToolhostPlacement(p.user_id)"
                    >
                      {{ t("admin:sandbox.hosts.migrate") }}
                    </button>
                    <button
                      type="button"
                      :disabled="!adm.toolhostMoveTarget[p.user_id] || adm.toolhostBusy"
                      class="adm-btn adm-tool adm-btn--sm"
                      :title="t('admin:sandbox.hosts.reassign_title')"
                      @click="adm.assignToolhostPlacement(p.user_id)"
                    >
                      {{ t("admin:sandbox.hosts.assign") }}
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section
        v-if="adm.adminTab === 'sandbox-containers'"
        id="sandbox-containers"
        class="adm-card scroll-mt-32"
      >
        <header class="adm-card__head">
          <i class="ph ph-cube adm-card__icon" aria-hidden="true"></i>
          <div class="min-w-0">
            <h3 class="adm-card__title">
              {{ t("admin:sandbox.live.title") }}
              <span class="font-normal text-slate-500">· {{ adm.sandboxContainers.length }}</span>
            </h3>
            <span class="sr-only">{{ t("admin:sandbox.live.help") }}</span>
          </div>
          <div class="adm-card__actions">
            <button
              :title="t('admin:sandbox.live.recycle_title')"
              class="adm-btn adm-tool"
              @click="adm.triggerSandboxGc"
            >
              <i class="ph ph-broom" aria-hidden="true"></i> {{ t("admin:sandbox.live.recycle") }}
            </button>
            <button
              :title="t('admin:sandbox.live.refresh_title')"
              class="adm-btn adm-btn--icon"
              @click="adm.loadSandboxContainers"
            >
              <i class="ph ph-arrow-clockwise" aria-hidden="true"></i>
            </button>
          </div>
        </header>
        <div v-if="!adm.sandboxContainers.length" class="px-5">
          <p class="adm-empty">{{ t("admin:sandbox.live.none") }}</p>
        </div>
        <div v-else class="overflow-x-auto">
          <table class="w-full text-xs">
            <thead class="text-slate-500 border-b border-slate-100">
              <tr>
                <th scope="col" class="text-left px-5 py-2 font-medium">
                  {{ t("admin:sandbox.live.user") }}
                </th>
                <th scope="col" class="text-left px-2 py-2 font-medium">
                  {{ t("admin:sandbox.live.container") }}
                </th>
                <th scope="col" class="text-left px-2 py-2 font-medium w-20">
                  {{ t("admin:sandbox.hosts.status") }}
                </th>
                <th scope="col" class="text-left px-2 py-2 font-medium">
                  {{ t("admin:sandbox.live.status") }}
                </th>
                <th class="w-20">
                  <span class="sr-only">{{ t("admin:sandbox.live.actions") }}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="c in adm.sandboxContainers" :key="c.id" class="border-t border-slate-100">
                <td class="px-5 py-2 font-medium text-slate-800">{{ c.username || `#${c.user_id}` }}</td>
                <td class="px-2 py-2 font-mono text-slate-600">{{ c.name }}</td>
                <td class="px-2 py-2">
                  <span
                    :class="[
                      'text-[11px] px-1.5 py-0.5 rounded-full border',
                      c.state === 'running'
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : c.state === 'exited'
                          ? 'bg-slate-50 text-slate-600 border-slate-200'
                          : 'bg-amber-50 text-amber-800 border-amber-200',
                    ]"
                    >{{
                      {
                        running: t("admin:sandbox.live.state_running"),
                        exited: t("admin:sandbox.live.state_stopped"),
                        created: t("admin:sandbox.live.state_created"),
                        paused: t("admin:sandbox.live.state_paused"),
                        restarting: t("admin:sandbox.live.state_restarting"),
                      }[c.state] || c.state
                    }}</span
                  >
                </td>
                <td class="px-2 py-2 text-slate-500">{{ c.status }}</td>
                <td class="px-2 py-2 text-right">
                  <div class="flex items-center justify-end gap-1">
                    <button
                      v-if="c.state === 'running'"
                      class="adm-btn adm-btn--icon"
                      :title="t('admin:sandbox.live.stop_title')"
                      @click="adm.adminStopUserSandbox(c.user_id)"
                    >
                      <i class="ph ph-stop-circle" aria-hidden="true"></i>
                    </button>
                    <button
                      class="adm-btn adm-btn--icon adm-btn--icon-danger"
                      :title="t('admin:sandbox.live.destroy_title')"
                      @click="adm.adminDestroyUserSandbox(c.user_id)"
                    >
                      <i class="ph ph-trash" aria-hidden="true"></i>
                    </button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  </div>
</template>
