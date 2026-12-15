<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/MaintenancePage.vue — Maintenance and HTTPS access pages. -->
<script setup lang="ts">
import { useAdminDomain } from "../../features/admin/domain";
import { formatNumber } from "../../platform/format";
import { t } from "../../platform/i18n";

const adm = useAdminDomain();
const RSYNC = "rsync";
</script>

<template>
  <div v-if="['upkeep', 'data', 'vision'].includes(adm.adminTab)" class="animate-[fadeIn_0.2s]">
    <div class="space-y-6 min-w-0">
      <section v-if="adm.adminTab === 'upkeep' && adm.configForm" id="upkeep" class="adm-card">
        <header class="adm-card__head">
          <i class="ph ph-broom adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 class="adm-card__title" :title="t('admin:maintenance.daily_pass_title')">
              {{ t("admin:maintenance.daily_pass") }}
            </h3>
          </div>
        </header>
        <div class="adm-rows">
          <div class="adm-row">
            <div>
              <label class="adm-row__label" for="upk-hour" :title="t('admin:maintenance.hour_hint')">{{
                t("admin:maintenance.hour")
              }}</label>
              <span class="sr-only">{{ t("admin:maintenance.hour_hint") }}</span>
            </div>
            <div class="flex items-center gap-2">
              <input
                id="upk-hour"
                v-model.number="adm.configForm.maintenance.hour"
                type="number"
                min="0"
                max="23"
                data-field="config:maintenance.hour"
                class="set-input w-24 tabular-nums"
              />
              <span class="adm-row__hint">{{ t("admin:maintenance.unit.hours") }}</span>
            </div>
          </div>
          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                for="upk-metrics_retention_days"
                :title="t('admin:maintenance.metrics_hint')"
                >{{ t("admin:maintenance.metrics") }}</label
              >
              <span class="sr-only">{{ t("admin:maintenance.metrics_hint") }}</span>
            </div>
            <div class="flex items-center gap-2">
              <input
                id="upk-metrics_retention_days"
                v-model.number="adm.configForm.maintenance.metrics_retention_days"
                type="number"
                min="0"
                data-field="config:maintenance.metrics_retention_days"
                class="set-input w-24 tabular-nums"
              />
              <span class="adm-row__hint">{{ t("admin:maintenance.unit.days") }}</span>
            </div>
          </div>
          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                for="upk-usage_events_retention_days"
                :title="t('admin:maintenance.usage_hint')"
                >{{ t("admin:maintenance.usage") }}</label
              >
              <span class="sr-only">{{ t("admin:maintenance.usage_hint") }}</span>
            </div>
            <div class="flex items-center gap-2">
              <input
                id="upk-usage_events_retention_days"
                v-model.number="adm.configForm.maintenance.usage_events_retention_days"
                type="number"
                min="0"
                data-field="config:maintenance.usage_events_retention_days"
                class="set-input w-24 tabular-nums"
              />
              <span class="adm-row__hint">{{ t("admin:maintenance.unit.days") }}</span>
            </div>
          </div>
          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                for="upk-session_messages_retention_days"
                :title="t('admin:maintenance.messages_hint')"
                >{{ t("admin:maintenance.messages") }}</label
              >
              <span class="sr-only">{{ t("admin:maintenance.messages_hint") }}</span>
            </div>
            <div class="flex items-center gap-2">
              <input
                id="upk-session_messages_retention_days"
                v-model.number="adm.configForm.maintenance.session_messages_retention_days"
                type="number"
                min="0"
                data-field="config:maintenance.session_messages_retention_days"
                class="set-input w-24 tabular-nums"
              />
              <span class="adm-row__hint">{{ t("admin:maintenance.unit.days") }}</span>
            </div>
          </div>
          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                for="upk-tool_metrics_retention_days"
                :title="t('admin:maintenance.tool_calls_hint')"
                >{{ t("admin:maintenance.tool_calls") }}</label
              >
              <span class="sr-only">{{ t("admin:maintenance.tool_calls_hint") }}</span>
            </div>
            <div class="flex items-center gap-2">
              <input
                id="upk-tool_metrics_retention_days"
                v-model.number="adm.configForm.maintenance.tool_metrics_retention_days"
                type="number"
                min="0"
                data-field="config:maintenance.tool_metrics_retention_days"
                class="set-input w-24 tabular-nums"
              />
              <span class="adm-row__hint">{{ t("admin:maintenance.unit.days") }}</span>
            </div>
          </div>
          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                for="upk-routine_runs_retention_days"
                :title="t('admin:maintenance.routine_runs_hint')"
                >{{ t("admin:maintenance.routine_runs") }}</label
              >
              <span class="sr-only">{{ t("admin:maintenance.routine_runs_hint") }}</span>
            </div>
            <div class="flex items-center gap-2">
              <input
                id="upk-routine_runs_retention_days"
                v-model.number="adm.configForm.maintenance.routine_runs_retention_days"
                type="number"
                min="0"
                data-field="config:maintenance.routine_runs_retention_days"
                class="set-input w-24 tabular-nums"
              />
              <span class="adm-row__hint">{{ t("admin:maintenance.unit.days") }}</span>
            </div>
          </div>
        </div>
      </section>

      <section
        v-if="adm.adminTab === 'upkeep'"
        id="upkeep-danger"
        class="adm-card adm-zone"
        aria-labelledby="upkeep-zone-h"
      >
        <header class="adm-card__head">
          <i class="ph ph-warning adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 id="upkeep-zone-h" class="adm-card__title">{{ t("admin:maintenance.danger_zone") }}</h3>
          </div>
        </header>
        <div class="adm-rows">
          <div class="adm-row">
            <div>
              <span class="adm-row__label" :title="t('admin:maintenance.server_hint')">{{
                t("admin:maintenance.server")
              }}</span>
              <span class="sr-only">{{ t("admin:maintenance.server_hint") }}</span>
            </div>
            <div>
              <button type="button" class="adm-btn adm-btn--danger" @click="adm.restartServer()">
                <i class="ph ph-power" aria-hidden="true"></i> {{ t("admin:shell.restart.restart") }}
              </button>
            </div>
          </div>
          <div class="adm-row">
            <div>
              <span class="adm-row__label" :title="t('admin:maintenance.metrics_reset_hint')">{{
                t("admin:maintenance.metrics_reset")
              }}</span>
              <span class="sr-only">{{ t("admin:maintenance.metrics_reset_hint") }}</span>
            </div>
            <div>
              <button type="button" class="adm-btn adm-btn--danger" @click="adm.resetAllMetrics()">
                <i class="ph ph-eraser" aria-hidden="true"></i> {{ t("admin:maintenance.reset_metrics") }}
              </button>
            </div>
          </div>
        </div>
      </section>

      <section v-if="adm.adminTab === 'data'" id="backup" class="adm-card scroll-mt-32">
        <header class="adm-card__head">
          <i class="ph ph-download-simple adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 class="adm-card__title">{{ t("admin:maintenance.backup") }}</h3>
            <span class="sr-only">{{ t("admin:maintenance.backup_hint") }}</span>
          </div>
        </header>
        <div class="adm-rows">
          <div class="adm-row adm-row--top">
            <div>
              <span class="adm-row__label" :title="t('admin:maintenance.scope_hint')">{{
                t("admin:maintenance.scope")
              }}</span>
              <span class="sr-only">{{ t("admin:maintenance.scope_hint") }}</span>
            </div>
            <div class="flex flex-wrap gap-2">
              <button class="adm-btn adm-tool" @click="adm.downloadBackup('full')">
                <i class="ph ph-archive" aria-hidden="true"></i> {{ t("admin:maintenance.scope_full") }}
              </button>
              <button class="adm-btn adm-tool" @click="adm.downloadBackup('db')">
                <i class="ph ph-database" aria-hidden="true"></i> {{ t("admin:maintenance.scope_db") }}
              </button>
              <button class="adm-btn adm-tool" @click="adm.downloadBackup('sandboxes')">
                <i class="ph ph-folder" aria-hidden="true"></i> {{ t("admin:maintenance.scope_sandboxes") }}
              </button>
              <button class="adm-btn adm-tool" @click="adm.downloadBackup('mcp')">
                <i class="ph ph-plug" aria-hidden="true"></i> {{ t("admin:maintenance.scope_mcp") }}
              </button>
            </div>
          </div>
        </div>
      </section>

      <section v-if="adm.adminTab === 'data'" id="backup-remote" class="adm-card scroll-mt-32">
        <header class="adm-card__head">
          <i class="ph ph-cloud-arrow-up adm-card__icon" aria-hidden="true"></i>
          <div class="min-w-0">
            <h3 class="adm-card__title">{{ t("admin:data.remote.title") }}</h3>
            <span class="sr-only">{{ t("admin:data.remote.hint") }}</span>
          </div>
          <div class="adm-card__actions">
            <label class="relative inline-flex items-center gap-2 cursor-pointer">
              <input v-model="adm.remoteBackup.enabled" type="checkbox" class="sr-only peer" />
              <span
                class="set-switch-track block peer-checked:bg-blue-600 peer-checked:border-blue-600"
              ></span>
              <span class="text-sm text-slate-700">{{
                adm.remoteBackup.enabled ? t("admin:data.remote.enabled") : t("admin:data.remote.disabled")
              }}</span>
            </label>
          </div>
        </header>
        <div class="adm-rows">
          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:data.remote.destination_hint')"
                for="mnt-remote-conn"
                >{{ t("admin:data.remote.destination") }}</label
              >
              <span class="sr-only">{{ t("admin:data.remote.destination_hint") }}</span>
            </div>
            <div class="flex items-center gap-2 flex-wrap">
              <select
                id="mnt-remote-conn"
                v-model="adm.remoteBackup.connector"
                class="set-select w-auto min-w-[14rem]"
              >
                <option value="sftp">{{ t("admin:data.remote.sftp") }}</option>
                <option :value="RSYNC">{{ RSYNC }}</option>
                <option value="mounted">{{ t("admin:data.remote.mounted") }}</option>
              </select>
              <select
                v-model="adm.remoteBackup.scope"
                :aria-label="t('admin:maintenance.scope')"
                class="set-select w-auto min-w-[10rem]"
              >
                <option value="full">{{ t("admin:maintenance.scope_full") }}</option>
                <option value="db">{{ t("admin:maintenance.scope_db") }}</option>
                <option value="sandboxes">{{ t("admin:maintenance.scope_sandboxes") }}</option>
              </select>
            </div>
          </div>

          <template v-if="adm.remoteBackup.connector === 'sftp' || adm.remoteBackup.connector === RSYNC">
            <div class="adm-row" data-remote-server>
              <div>
                <label
                  class="adm-row__label"
                  :title="t('admin:data.remote.host_hint')"
                  for="mnt-remote-host"
                  >{{ t("admin:maintenance.server") }}</label
                >
                <span class="sr-only">{{ t("admin:data.remote.host_hint") }}</span>
              </div>
              <div class="flex items-center gap-2 flex-wrap">
                <input
                  id="mnt-remote-host"
                  v-model="adm.remoteBackup.host"
                  :placeholder="t('admin:data.remote.host_placeholder')"
                  :aria-label="t('admin:data.remote.ip_address')"
                  class="set-input font-mono text-xs flex-1 min-w-[9rem]"
                />
                <input
                  v-model.number="adm.remoteBackup.port"
                  type="number"
                  :placeholder="t('admin:data.remote.port_placeholder')"
                  :aria-label="t('admin:data.remote.port')"
                  class="set-input adm-num--sm"
                />
                <input
                  v-model="adm.remoteBackup.user"
                  :placeholder="t('admin:data.remote.user_placeholder')"
                  :aria-label="t('admin:data.remote.user')"
                  class="set-input w-32"
                />
              </div>
            </div>
            <div class="adm-row">
              <div>
                <label
                  class="adm-row__label"
                  :title="t('admin:data.remote.path_hint')"
                  for="mnt-remote-path"
                  >{{
                    adm.remoteBackup.connector === RSYNC
                      ? t("admin:data.remote.target_path")
                      : t("admin:data.remote.remote_folder")
                  }}</label
                >
                <span class="sr-only">{{ t("admin:data.remote.path_hint") }}</span>
              </div>
              <input
                id="mnt-remote-path"
                v-model="adm.remoteBackup.remote_path"
                :placeholder="t('admin:data.remote.path_placeholder')"
                class="set-input font-mono text-xs"
              />
            </div>
            <div v-if="adm.remoteBackup.connector === RSYNC" class="adm-row" data-remote-rsync-password>
              <div>
                <label
                  class="adm-row__label"
                  :title="t('admin:data.remote.password_hint')"
                  for="mnt-remote-rsync-pwd"
                  >{{ t("admin:data.remote.password_label") }}</label
                >
                <span class="sr-only">{{ t("admin:data.remote.password_hint") }}</span>
              </div>
              <div class="flex items-center gap-3 flex-wrap">
                <input
                  id="mnt-remote-rsync-pwd"
                  v-model="adm.remoteRsyncPassword"
                  type="password"
                  autocomplete="new-password"
                  :placeholder="
                    adm.remoteBackup.password_present
                      ? t('admin:data.remote.unchanged')
                      : t('admin:data.remote.password')
                  "
                  class="set-input w-48"
                />
                <span
                  class="text-xs"
                  :class="adm.remoteBackup.password_present ? 'text-emerald-700' : 'text-slate-500'"
                >
                  <i
                    class="ph"
                    :class="adm.remoteBackup.password_present ? 'ph-check-circle' : 'ph-warning-circle'"
                    aria-hidden="true"
                  ></i>
                  {{
                    adm.remoteBackup.password_present
                      ? t("admin:data.remote.saved")
                      : t("admin:data.remote.none")
                  }}
                </span>
                <button
                  v-if="adm.remoteBackup.password_present"
                  type="button"
                  :disabled="adm.remoteBackupBusy"
                  class="adm-link"
                  @click="adm.clearRsyncPassword()"
                >
                  {{ t("admin:data.remote.remove") }}
                </button>
              </div>
            </div>
            <div v-if="adm.remoteBackup.connector === 'sftp'" class="adm-row">
              <div>
                <span class="adm-row__label" :title="t('admin:data.remote.key_hint')">{{
                  t("admin:data.remote.private_key")
                }}</span>
                <span class="sr-only">{{ t("admin:data.remote.key_hint") }}</span>
              </div>
              <div class="flex items-center gap-3 flex-wrap">
                <label
                  class="inline-flex items-center gap-2 text-sm text-slate-700 border border-slate-200 rounded-lg px-3 py-1.5 cursor-pointer hover:bg-slate-50 transition-colors"
                >
                  <i class="ph ph-key text-slate-500" aria-hidden="true"></i>
                  {{ t("admin:data.remote.upload_key") }}
                  <input type="file" class="hidden" @change="adm.uploadBackupKey($event)" />
                </label>
                <span
                  class="text-xs"
                  :class="
                    adm.remoteBackup.key_present || adm.remoteKeyFp ? 'text-emerald-700' : 'text-slate-500'
                  "
                >
                  <i
                    class="ph"
                    :class="
                      adm.remoteBackup.key_present || adm.remoteKeyFp
                        ? 'ph-check-circle'
                        : 'ph-warning-circle'
                    "
                    aria-hidden="true"
                  ></i>
                  {{
                    adm.remoteKeyFp ||
                    (adm.remoteBackup.key_present
                      ? t("admin:data.remote.key_installed")
                      : t("admin:data.remote.no_key"))
                  }}
                </span>
              </div>
            </div>
          </template>

          <div v-if="adm.remoteBackup.connector === 'mounted'" class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:data.remote.mounted_hint')"
                for="mnt-remote-dest"
                >{{ t("admin:data.remote.dest_folder") }}</label
              >
              <span class="sr-only">{{ t("admin:data.remote.mounted_hint") }}</span>
            </div>
            <input
              id="mnt-remote-dest"
              v-model="adm.remoteBackup.dest_path"
              :placeholder="t('admin:data.remote.mounted_placeholder')"
              class="set-input font-mono text-xs"
            />
          </div>

          <div class="adm-row" data-remote-schedule>
            <div>
              <label class="adm-row__label" for="mnt-remote-every">{{
                t("admin:data.remote.schedule")
              }}</label>
              <p class="adm-row__hint">{{ adm.remoteNextRunLabel }}</p>
            </div>
            <div class="flex items-center gap-2 flex-wrap">
              <label class="relative inline-flex items-center gap-2 cursor-pointer">
                <input
                  v-model="adm.remoteBackup.schedule_enabled"
                  type="checkbox"
                  class="sr-only peer"
                  data-remote-schedule-toggle
                />
                <span
                  class="set-switch-track block peer-checked:bg-blue-600 peer-checked:border-blue-600"
                ></span>
                <span class="text-sm text-slate-700">{{ t("admin:data.remote.automatic") }}</span>
              </label>
              <span class="text-sm text-slate-500">{{ t("admin:data.remote.every") }}</span>
              <input
                id="mnt-remote-every"
                v-model.number="adm.remoteBackup.schedule_every"
                type="number"
                min="1"
                max="999"
                :disabled="!adm.remoteBackup.schedule_enabled"
                :aria-label="t('admin:data.remote.interval')"
                class="set-input adm-num--sm disabled:opacity-50"
              />
              <select
                v-model="adm.remoteBackup.schedule_unit"
                :disabled="!adm.remoteBackup.schedule_enabled"
                :aria-label="t('admin:data.remote.unit')"
                class="set-select w-auto disabled:opacity-50"
              >
                <option value="hours">{{ t("admin:data.remote.hours") }}</option>
                <option value="days">{{ t("admin:data.remote.days") }}</option>
              </select>
            </div>
          </div>

          <div class="adm-row adm-row--top">
            <div>
              <span class="adm-row__label" :title="t('admin:data.remote.actions_hint')">{{
                t("admin:data.remote.actions")
              }}</span>
              <span class="sr-only">{{ t("admin:data.remote.actions_hint") }}</span>
            </div>
            <div>
              <div class="flex items-center gap-2 flex-wrap">
                <button
                  :disabled="adm.remoteBackupBusy"
                  type="button"
                  class="adm-btn adm-tool"
                  @click="adm.sendRemoteBackup()"
                >
                  <i
                    class="ph"
                    :class="adm.remoteBackupBusy ? 'ph-spinner animate-spin' : 'ph-cloud-arrow-up'"
                    aria-hidden="true"
                  ></i>
                  {{ t("admin:data.remote.send_now") }}
                </button>
                <button
                  :disabled="adm.remoteBackupBusy"
                  class="adm-btn adm-tool"
                  @click="adm.testRemoteBackup()"
                >
                  <i class="ph ph-plugs" aria-hidden="true"></i> {{ t("admin:data.remote.test") }}
                </button>
                <button
                  :disabled="adm.remoteBackupBusy"
                  class="adm-btn adm-tool"
                  @click="adm.saveRemoteBackup()"
                >
                  <i class="ph ph-floppy-disk" aria-hidden="true"></i> {{ t("common:actions.save") }}
                </button>
              </div>
              <p
                v-if="adm.remoteBackup.last_send && adm.remoteBackup.last_send.at"
                class="text-xs mt-2"
                :class="adm.remoteBackup.last_send.ok ? 'text-emerald-700' : 'text-rose-700'"
              >
                {{
                  t(
                    adm.remoteBackup.last_send.trigger === "schedule"
                      ? "admin:data.remote.last_send_auto"
                      : "admin:data.remote.last_send",
                    {
                      result: adm.remoteBackup.last_send.ok
                        ? t("admin:data.remote.send_ok")
                        : t("admin:data.remote.send_failed", {
                            error: adm.remoteBackup.last_send.error || "",
                          }),
                      date: adm.remoteDateLabel(adm.remoteBackup.last_send.at),
                    },
                  )
                }}
              </p>
            </div>
          </div>
        </div>
      </section>

      <section v-if="adm.adminTab === 'vision'" id="ax-memory" class="adm-card scroll-mt-32">
        <header class="adm-card__head">
          <i class="ph ph-tree-structure adm-card__icon" aria-hidden="true"></i>
          <div class="min-w-0">
            <h3 class="adm-card__title">
              {{ t("admin:data.ax.title") }}
              <span v-if="adm.axSites.length" class="font-normal text-slate-500">{{
                t("admin:data.ax.sites", { count: adm.axSites.length, n: formatNumber(adm.axSites.length) })
              }}</span>
            </h3>
            <span class="sr-only">{{ t("admin:data.ax.hint") }}</span>
          </div>
          <div class="adm-card__actions">
            <button
              type="button"
              :disabled="adm.axLoading"
              :title="t('admin:data.ax.reload_title')"
              :aria-label="t('common:actions.reload')"
              class="adm-btn adm-btn--icon"
              @click="adm.loadAxSites()"
            >
              <i
                class="ph ph-arrow-clockwise"
                :class="adm.axLoading ? 'animate-spin' : ''"
                aria-hidden="true"
              ></i>
            </button>
          </div>
        </header>

        <div class="p-5 space-y-3">
          <p v-if="adm.axLoading" class="adm-empty py-2">{{ t("common:states.loading") }}</p>
          <p v-else-if="!adm.axSites.length" class="adm-empty py-2">
            {{ t("admin:data.ax.empty") }}
          </p>

          <template v-else>
            <div
              v-if="adm.user.role === 'admin' || adm.user.role === 'moderator'"
              class="flex items-center gap-2 text-xs border-b border-slate-100 pb-3 flex-wrap"
            >
              <label class="flex items-center gap-1.5 text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  :checked="adm.axSelected.length === adm.axSites.length && adm.axSites.length > 0"
                  class="rounded border-slate-300 text-blue-600"
                  @change="adm.toggleSelectAllAx($event)"
                />
                <span>{{ t("admin:data.ax.select_all") }}</span>
              </label>
              <span class="text-slate-500">{{
                t("admin:data.ax.selected", { selected: adm.axSelected.length, total: adm.axSites.length })
              }}</span>
              <div v-if="adm.axSelected.length > 0" class="ml-auto flex items-center gap-2 flex-wrap">
                <button type="button" class="adm-btn adm-btn--warn adm-btn--sm" @click="adm.bulkMarkStale()">
                  <i class="ph ph-arrows-clockwise" aria-hidden="true"></i>
                  {{ t("admin:data.ax.mark_stale_count", { count: adm.axSelected.length }) }}
                </button>
                <button
                  type="button"
                  class="adm-btn adm-btn--danger adm-btn--sm"
                  @click="adm.bulkDelete(false)"
                >
                  <i class="ph ph-trash" aria-hidden="true"></i>
                  {{ t("admin:data.ax.delete_count", { count: adm.axSelected.length }) }}
                </button>
                <button
                  type="button"
                  class="adm-btn adm-btn--danger adm-btn--sm"
                  :title="t('admin:data.ax.purge_title')"
                  @click="adm.bulkDelete(true)"
                >
                  <i class="ph ph-fire" aria-hidden="true"></i>
                  {{ t("admin:data.ax.purge_count", { count: adm.axSelected.length }) }}
                </button>
              </div>
            </div>

            <div class="space-y-2">
              <div
                v-for="site in adm.axSites"
                :key="site.site"
                class="border border-slate-200 rounded-lg overflow-hidden hover:border-slate-300 transition-colors"
              >
                <div class="flex items-center gap-3 p-2.5 bg-slate-50">
                  <input
                    v-if="adm.user.role === 'admin' || adm.user.role === 'moderator'"
                    v-model="adm.axSelected"
                    type="checkbox"
                    :value="site.site"
                    :aria-label="t('admin:data.ax.select_site', { site: site.site })"
                    class="rounded border-slate-300 text-blue-600 shrink-0"
                  />
                  <button
                    class="flex-1 text-left flex items-center gap-2 min-w-0"
                    :aria-expanded="adm.axExpanded[site.site] ? 'true' : 'false'"
                    @click="adm.toggleAxSite(site.site)"
                  >
                    <i
                      :class="[
                        'ph',
                        adm.axExpanded[site.site] ? 'ph-caret-down' : 'ph-caret-right',
                        'text-slate-400 text-sm shrink-0',
                      ]"
                      aria-hidden="true"
                    ></i>
                    <span class="font-mono text-sm font-medium text-slate-800 truncate">{{ site.site }}</span>
                    <span
                      v-if="site.has_credentials"
                      class="text-[11px] px-1.5 py-0.5 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded font-medium shrink-0"
                      ><i class="ph ph-key text-[10px]" aria-hidden="true"></i> {{ site.cred_username }}</span
                    >
                    <span class="text-xs text-slate-500 ml-1 shrink-0">{{
                      t("admin:data.ax.site_stats", {
                        elements: site.elements,
                        paths: site.paths,
                        transitions: site.transitions,
                      })
                    }}</span>
                  </button>
                  <div
                    v-if="adm.user.role === 'admin' || adm.user.role === 'moderator'"
                    class="flex gap-1 shrink-0"
                  >
                    <button
                      type="button"
                      :title="t('admin:data.ax.relearn_title')"
                      :aria-label="t('admin:data.ax.mark_stale')"
                      class="adm-btn adm-btn--icon"
                      @click="adm.markStale(site.site)"
                    >
                      <i class="ph ph-arrows-clockwise text-sm" aria-hidden="true"></i>
                    </button>
                    <button
                      v-if="site.has_credentials"
                      type="button"
                      :title="t('admin:data.ax.delete_credentials_title')"
                      :aria-label="t('admin:data.ax.delete_credentials')"
                      class="adm-btn adm-btn--icon adm-btn--icon-danger"
                      @click="adm.deleteCreds(site.site)"
                    >
                      <i class="ph ph-key-return text-sm" aria-hidden="true"></i>
                    </button>
                    <button
                      type="button"
                      :title="t('admin:data.ax.delete_site_title')"
                      :aria-label="t('admin:data.ax.delete_site')"
                      class="adm-btn adm-btn--icon adm-btn--icon-danger"
                      @click="adm.deleteSite(site.site, false)"
                    >
                      <i class="ph ph-trash text-sm" aria-hidden="true"></i>
                    </button>
                  </div>
                </div>
                <div v-if="adm.axExpanded[site.site]" class="bg-slate-950 text-slate-200 text-xs font-mono">
                  <div v-if="adm.axTreeLoading[site.site]" class="p-4 text-slate-400">
                    {{ t("common:states.loading") }}
                  </div>
                  <pre
                    v-else-if="adm.axTrees[site.site]"
                    class="p-4 overflow-x-auto whitespace-pre leading-relaxed"
                    >{{ adm.axTrees[site.site] }}</pre>
                  <div v-else class="p-4 text-slate-500">{{ t("admin:data.ax.tree_empty") }}</div>
                </div>
              </div>
            </div>
          </template>

          <div
            v-if="adm.user.role === 'admin'"
            class="pt-3 border-t border-slate-100 flex items-center justify-between gap-3 flex-wrap"
          >
            <span class="adm-row__label" :title="t('admin:data.ax.wipe_hint')">{{
              t("admin:data.ax.wipe_label")
            }}</span>
            <button type="button" class="adm-btn adm-btn--danger" @click="adm.confirmWipeAll()">
              <i class="ph ph-warning-octagon" aria-hidden="true"></i> {{ t("admin:data.ax.wipe") }}
            </button>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>
