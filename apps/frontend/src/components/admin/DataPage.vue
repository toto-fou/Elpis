<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/DataPage.vue — Data page (database, backups). -->
<script setup lang="ts">
import { databaseStepText } from "../../features/admin/data";
import { useAdminDomain } from "../../features/admin/domain";
import { formatNumber } from "../../platform/format";
import { t } from "../../platform/i18n";

const adm = useAdminDomain();
const rowsOf = (tables: Record<string, { source?: number }>): number =>
  Object.values(tables).reduce((a, table) => a + (table.source || 0), 0);
</script>

<template>
  <div v-if="adm.adminTab === 'data'" class="animate-[fadeIn_0.2s]">
    <div class="space-y-6 min-w-0">
      <section v-if="adm.adminTab === 'data'" id="db-state" class="adm-card scroll-mt-32">
        <header class="adm-card__head">
          <i class="ph ph-database adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 class="adm-card__title">{{ t("admin:data.state.title") }}</h3>
          </div>
          <span
            v-if="adm.dbState && adm.dbState.env && adm.dbState.env.length"
            class="ml-auto text-[11px] font-semibold px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200"
            :title="t('admin:data.env_title', { names: adm.dbState.env.join(', ') })"
            >{{ t("admin:data.state.environment") }}</span
          >
        </header>
        <div v-if="adm.dbState && adm.dbState.active" class="adm-rows">
          <div v-if="adm.dbState.active.error" class="px-5 py-3 text-sm text-red-700">
            ✗ {{ adm.dbState.active.error }}
          </div>
          <template v-else>
            <div class="adm-row">
              <span class="adm-row__label">{{ t("admin:data.state.engine") }}</span><span
                class="font-mono text-xs"
                >{{ adm.dbState.active.backend }}</span
              >
            </div>
            <div class="adm-row">
              <span class="adm-row__label">{{ t("admin:data.state.version") }}</span><span
                class="font-mono text-xs"
                >{{ adm.dbState.active.version || "—" }}</span
              >
            </div>
            <div class="adm-row">
              <span class="adm-row__label">{{ t("admin:data.state.location") }}</span><span
                class="font-mono text-xs break-all"
                >{{ adm.dbState.active.location || "—" }}</span
              >
            </div>
            <div class="adm-row">
              <span class="adm-row__label">{{ t("admin:data.state.size") }}</span><span
                class="font-mono text-xs"
                >{{ adm.fmtBytes(adm.dbState.active.size_bytes) }}</span
              >
            </div>
            <div class="adm-row">
              <span class="adm-row__label">{{ t("admin:data.state.schema") }}</span>
              <span class="font-mono text-xs" :title="adm.dbState.active.last_migration || ''">{{
                t("admin:data.migrations", {
                  count: adm.dbState.active.migrations ?? 0,
                  n: formatNumber(adm.dbState.active.migrations ?? 0),
                })
              }}</span>
            </div>
            <div v-if="adm.dbState.active.pool" class="adm-row">
              <span class="adm-row__label">{{ t("admin:data.state.pool") }}</span>
              <span class="font-mono text-xs"
                >{{ adm.dbState.active.pool.in_use }} / {{ adm.dbState.active.pool.max }}</span
              >
            </div>
          </template>
        </div>
        <div v-else class="px-5 py-6"><div class="adm-skeleton w-48"></div></div>
      </section>

      <section v-if="adm.adminTab === 'data'" id="db-connection" class="adm-card scroll-mt-32">
        <header class="adm-card__head">
          <i class="ph ph-plugs-connected adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 class="adm-card__title">{{ t("admin:data.connection.title") }}</h3>
          </div>
        </header>
        <div class="adm-rows">
          <div class="adm-row">
            <span class="adm-row__label">{{ t("admin:data.state.engine") }}</span><span class="text-sm">{{
              t("admin:data.connection.postgresql")
            }}</span>
          </div>
          <div class="adm-row">
            <label class="adm-row__label" for="db-host">{{ t("admin:data.connection.host") }}</label>
            <div class="flex items-center gap-2">
              <input
                id="db-host"
                v-model="adm.dbForm.host"
                :placeholder="t('admin:data.connection.host_placeholder')"
                class="set-input font-mono text-xs"
              />
              <input
                v-model.number="adm.dbForm.port"
                type="number"
                min="1"
                max="65535"
                :aria-label="t('admin:data.connection.port')"
                :title="t('admin:data.connection.port')"
                class="set-input adm-num"
              />
            </div>
          </div>
          <div class="adm-row">
            <label class="adm-row__label" for="db-name">{{ t("admin:data.connection.database") }}</label>
            <input
              id="db-name"
              v-model="adm.dbForm.name"
              :placeholder="t('admin:data.connection.database_placeholder')"
              class="set-input font-mono text-xs"
            />
          </div>
          <div class="adm-row">
            <label class="adm-row__label" for="db-user">{{ t("admin:data.connection.user") }}</label>
            <input
              id="db-user"
              v-model="adm.dbForm.user"
              :placeholder="t('admin:data.connection.database_placeholder')"
              autocomplete="off"
              class="set-input font-mono text-xs"
            />
          </div>
          <div class="adm-row">
            <label class="adm-row__label" for="db-password">{{ t("admin:data.connection.password") }}</label>
            <input
              id="db-password"
              v-model="adm.dbForm.password"
              type="password"
              autocomplete="new-password"
              :placeholder="
                adm.dbState && adm.dbState.saved && adm.dbState.saved.password_present
                  ? t('admin:data.unchanged')
                  : ''
              "
              class="set-input font-mono text-xs"
            />
          </div>
          <div class="adm-row">
            <label class="adm-row__label" for="db-tls">{{ t("admin:data.connection.tls") }}</label>
            <select id="db-tls" v-model="adm.dbForm.tls" class="set-select w-auto min-w-[10rem]">
              <option value="off">{{ t("admin:data.connection.tls_off") }}</option>
              <option value="require">{{ t("admin:data.connection.tls_require") }}</option>
              <option value="verify">{{ t("admin:data.connection.tls_verify") }}</option>
            </select>
          </div>
          <div class="adm-row adm-row--top">
            <span class="adm-row__label">{{ t("admin:data.connection.actions") }}</span>
            <div>
              <div class="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  :disabled="adm.dbTest.state === 'busy'"
                  class="adm-btn adm-btn--quiet"
                  :title="t('admin:data.connection.test_title')"
                  @click="adm.testDatabase"
                >
                  <i
                    class="ph"
                    :class="adm.dbTest.state === 'busy' ? 'ph-circle-notch animate-spin' : 'ph-pulse'"
                    aria-hidden="true"
                  ></i>
                  {{ t("admin:data.connection.test") }}
                </button>
                <button
                  type="button"
                  :disabled="adm.dbBusy"
                  class="adm-btn adm-btn--quiet"
                  :title="t('admin:data.connection.save_title')"
                  @click="adm.saveDatabase"
                >
                  <i class="ph ph-floppy-disk" aria-hidden="true"></i>
                  {{ t("common:actions.save") }}
                </button>
              </div>
              <div
                v-if="adm.dbTest.state === 'ok'"
                class="mt-3 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900"
              >
                <div class="font-medium">✓ {{ adm.dbTest.detail.version }}</div>
                <dl class="mt-1.5 grid grid-cols-[max-content_1fr] gap-x-3 gap-y-0.5">
                  <dt class="font-medium">{{ t("admin:data.test.tables") }}</dt>
                  <dd class="font-mono">
                    {{
                      adm.dbTest.detail.partial
                        ? t("admin:data.test.partial")
                        : adm.dbTest.detail.empty
                          ? t("admin:data.test.empty")
                          : adm.dbTest.detail.tables
                    }}
                  </dd>
                  <dt class="font-medium">{{ t("admin:data.test.latency") }}</dt>
                  <dd class="font-mono">
                    {{ formatNumber(adm.dbTest.detail.query_ms ?? 0) }}
                    {{ t("admin:common.units.millisecond") }}
                  </dd>
                  <template v-if="adm.dbTest.detail.unaccent === false">
                    <dt class="font-medium">{{ t("admin:data.test.unaccent") }}</dt>
                    <dd>⚠ {{ t("admin:data.test.missing") }}</dd>
                  </template>
                </dl>
              </div>
              <div
                v-else-if="adm.dbTest.state === 'err'"
                class="mt-3 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 break-words"
              >
                ✗ {{ adm.dbTest.detail }}
              </div>
            </div>
          </div>
        </div>
      </section>

      <section v-if="adm.adminTab === 'data'" id="db-transfer" class="adm-card scroll-mt-32">
        <header class="adm-card__head">
          <i class="ph ph-arrows-left-right adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 class="adm-card__title">{{ t("admin:data.migrate.title") }}</h3>
          </div>
        </header>
        <div class="adm-rows">
          <div class="adm-row adm-row--top">
            <span class="adm-row__label">{{ t("admin:data.migrate.to_server") }}</span>
            <div>
              <div class="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  :disabled="adm.dbSim.state === 'busy' || adm.dbJob.state === 'running'"
                  class="adm-btn adm-btn--quiet"
                  :title="t('admin:data.migrate.simulate_title')"
                  @click="adm.simulateDatabase"
                >
                  <i
                    class="ph"
                    :class="adm.dbSim.state === 'busy' ? 'ph-circle-notch animate-spin' : 'ph-flask'"
                    aria-hidden="true"
                  ></i>
                  {{ t("admin:data.migrate.simulate") }}
                </button>
                <button
                  type="button"
                  :disabled="
                    adm.dbJob.state === 'running' ||
                    !!(adm.dbState && adm.dbState.env && adm.dbState.env.includes('APP_DB_BACKEND'))
                  "
                  class="adm-btn adm-btn--primary"
                  :title="t('admin:data.migrate.run_title')"
                  @click="adm.migrateDatabase"
                >
                  <i class="ph ph-arrow-right" aria-hidden="true"></i>
                  {{ t("admin:data.migrate.run") }}
                </button>
              </div>
              <div
                v-if="adm.dbSim.state === 'ok'"
                class="mt-3 p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700"
              >
                <div class="font-medium">
                  ✓
                  {{
                    t("admin:data.migrate.tables", {
                      count: Object.keys(adm.dbSim.detail.tables).length,
                      n: formatNumber(Object.keys(adm.dbSim.detail.tables).length),
                    })
                  }},
                  {{
                    t("admin:data.migrate.rows", {
                      count: rowsOf(adm.dbSim.detail.tables),
                      n: formatNumber(rowsOf(adm.dbSim.detail.tables)),
                    })
                  }}
                </div>
                <div
                  v-if="Object.keys(adm.dbSim.detail.ignored || {}).length"
                  class="mt-1"
                  :title="Object.keys(adm.dbSim.detail.ignored || {}).join(', ')"
                >
                  {{
                    t("admin:data.migrate.ignored", {
                      count: Object.keys(adm.dbSim.detail.ignored || {}).length,
                    })
                  }}
                </div>
              </div>
              <div
                v-else-if="adm.dbSim.state === 'err'"
                class="mt-3 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 break-words"
              >
                ✗ {{ adm.dbSim.detail }}
              </div>
            </div>
          </div>
          <div
            v-if="
              adm.dbState &&
              adm.dbState.active &&
              adm.dbState.active.backend &&
              adm.dbState.active.backend !== 'sqlite'
            "
            class="adm-row"
          >
            <span class="adm-row__label">{{ t("admin:data.migrate.back") }}</span>
            <button
              type="button"
              :disabled="adm.dbJob.state === 'running'"
              class="adm-btn adm-btn--quiet"
              :title="t('admin:data.migrate.back_title')"
              @click="adm.revertDatabaseToSqlite"
            >
              <i class="ph ph-arrow-u-up-left" aria-hidden="true"></i>
              {{ t("admin:data.migrate.back_action") }}
            </button>
          </div>
          <div v-if="adm.dbJob.state && adm.dbJob.state !== 'idle'" class="adm-row" aria-live="polite">
            <span class="adm-row__label">{{ t("admin:data.migrate.task") }}</span>
            <span class="text-xs" :class="adm.dbJob.state === 'error' ? 'text-red-700' : 'text-slate-700'">
              <template v-if="adm.dbJob.state === 'running'"
                ><i class="ph ph-circle-notch animate-spin" aria-hidden="true"></i>
                {{ databaseStepText(adm.dbJob)
                }}<template v-if="adm.dbJob.progress">
                  — {{ adm.dbJob.progress[0] }}/{{ adm.dbJob.progress[1] }}</template
                ></template
              >
              <template v-else-if="adm.dbJob.state === 'done'">✓ {{ t("admin:data.migrate.done") }}</template>
              <template v-else-if="adm.dbJob.state === 'error'">✗ {{ adm.dbJob.error }}</template>
            </span>
          </div>
        </div>
      </section>

      <section
        v-if="adm.adminTab === 'data'"
        id="restore"
        class="adm-card adm-zone"
        aria-labelledby="restore-zone-h"
      >
        <header class="adm-card__head">
          <i class="ph ph-warning adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 id="restore-zone-h" class="adm-card__title">{{ t("admin:data.restore.title") }}</h3>
          </div>
        </header>
        <div class="adm-rows">
          <div class="adm-row">
            <div>
              <label class="adm-row__label" for="restore-scope" :title="t('admin:data.restore.hint')">{{
                t("admin:data.restore.label")
              }}</label>
              <span class="sr-only">{{ t("admin:data.restore.hint") }}</span>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <select id="restore-scope" v-model="adm.restoreScope" class="set-select w-48">
                <option value="full">{{ t("admin:data.restore.scope_full") }}</option>
                <option value="db">{{ t("admin:data.restore.scope_db") }}</option>
                <option value="sandboxes">{{ t("admin:data.restore.scope_sandboxes") }}</option>
              </select>
              <button
                type="button"
                class="adm-btn adm-btn--danger"
                @click="adm.triggerRestore(adm.restoreScope)"
              >
                <i class="ph ph-upload-simple" aria-hidden="true"></i> {{ t("admin:data.restore.action") }}
              </button>
            </div>
          </div>
        </div>

        <input
          id="restore-file-input"
          type="file"
          class="hidden"
          accept=".zip,.gz,.tar,.tar.gz,.db,.sqlite"
        />
      </section>
    </div>
  </div>
</template>
