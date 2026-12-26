<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/SecurityPage.vue — Passwords, sessions and default rights pages. -->
<script setup lang="ts">
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { formatDateTime, formatDecimals } from "../../platform/format";
import { t } from "../../platform/i18n";

const adm = useAdminDomain();
const COOKIE_NAME_PLACEHOLDER = "mcpwebui_session";
const CADDY_INSTALL_COMMAND = "sudo deploy/caddy/install_caddy.sh";

/** Units of a previous version, under one account for every service. */
const SINGLE = {
  state: "warn",
  icon: "ph-warning",
  label: "admin:security.accounts.single",
  detail: "admin:security.accounts.single_detail",
} as const;
/** System accounts of the services (`ELPIS_COMPTES` of the units): state, icon, label and detail. */
const ACCOUNTS = {
  separes: { state: "ok", icon: "ph-check-circle", label: "admin:security.accounts.separate", detail: "" },
  unique: SINGLE,
  repli: SINGLE,
} as const;
const NO_UNITS = {
  state: "unknown",
  icon: "ph-minus-circle",
  label: "admin:security.accounts.no_units",
  detail: "",
} as const;
const accounts = computed(() => {
  const mode = adm.httpsStatus?.service_accounts;
  return mode === undefined ? NO_UNITS : ACCOUNTS[mode];
});
</script>

<template>
  <!-- eslint-disable vue/multiline-html-element-content-newline -->
  <div v-if="['sessions', 'https'].includes(adm.adminTab)" class="animate-[fadeIn_0.2s]">
    <div class="space-y-6 min-w-0">
      <section v-if="adm.adminTab === 'sessions'" id="password-policy" class="adm-card scroll-mt-32">
        <header class="adm-card__head">
          <i class="ph ph-password adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 class="adm-card__title">{{ t("admin:security.passwords.title") }}</h3>
            <span class="sr-only">{{ t("admin:security.passwords.help") }}</span>
          </div>
        </header>
        <div
          v-if="adm.configForm && adm.configForm.security && adm.configForm.security.password_policy"
          class="adm-rows"
        >
          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:security.passwords.min_help')"
                for="sec-pwd-len"
                >{{ t("admin:security.passwords.min") }}</label
              >
              <span class="sr-only">{{ t("admin:security.passwords.min_help") }}</span>
            </div>
            <input
              id="sec-pwd-len"
              v-model.number="adm.configForm.security.password_policy.min_length"
              data-field="config:security.password_policy.min_length"
              type="number"
              min="0"
              max="128"
              class="set-input adm-num"
            />
          </div>

          <div class="adm-row adm-row--top">
            <div>
              <span class="adm-row__label" :title="t('admin:security.passwords.required_help')">{{
                t("admin:security.passwords.required")
              }}</span>
              <span class="sr-only">{{ t("admin:security.passwords.required_help") }}</span>
            </div>
            <div class="space-y-2">
              <label class="flex items-center gap-2 cursor-pointer">
                <input
                  v-model="adm.configForm.security.password_policy.require_uppercase"
                  type="checkbox"
                  data-field="config:security.password_policy.require_uppercase"
                  class="w-4 h-4 text-blue-600 border-slate-300 rounded focus:ring-blue-500"
                />
                <span class="text-sm text-slate-700">{{ t("admin:security.passwords.uppercase") }}</span>
              </label>
              <label class="flex items-center gap-2 cursor-pointer">
                <input
                  v-model="adm.configForm.security.password_policy.require_lowercase"
                  type="checkbox"
                  data-field="config:security.password_policy.require_lowercase"
                  class="w-4 h-4 text-blue-600 border-slate-300 rounded focus:ring-blue-500"
                />
                <span class="text-sm text-slate-700">{{ t("admin:security.passwords.lowercase") }}</span>
              </label>
              <label class="flex items-center gap-2 cursor-pointer">
                <input
                  v-model="adm.configForm.security.password_policy.require_numbers"
                  type="checkbox"
                  data-field="config:security.password_policy.require_numbers"
                  class="w-4 h-4 text-blue-600 border-slate-300 rounded focus:ring-blue-500"
                />
                <span class="text-sm text-slate-700">{{ t("admin:security.passwords.digit") }}</span>
              </label>
              <label class="flex items-center gap-2 cursor-pointer">
                <input
                  v-model="adm.configForm.security.password_policy.require_special"
                  type="checkbox"
                  data-field="config:security.password_policy.require_special"
                  class="w-4 h-4 text-blue-600 border-slate-300 rounded focus:ring-blue-500"
                />
                <span class="text-sm text-slate-700">{{ t("admin:security.passwords.special") }}</span>
              </label>
            </div>
          </div>
        </div>
      </section>

      <section v-if="adm.adminTab === 'sessions'" id="sessions" class="adm-card scroll-mt-32">
        <header class="adm-card__head">
          <i class="ph ph-cookie adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 class="adm-card__title">{{ t("admin:security.sessions.title") }}</h3>
            <span class="sr-only">{{ t("admin:security.sessions.help") }}</span>
          </div>
        </header>
        <div
          v-if="adm.configForm && adm.configForm.security && adm.configForm.security.session"
          class="adm-rows"
        >
          <div class="adm-row">
            <div>
              <label
                class="adm-row__label"
                :title="t('admin:security.sessions.duration_help')"
                for="sec-max-age"
                >{{ t("admin:security.sessions.duration") }}</label
              >
              <span class="sr-only">{{ t("admin:security.sessions.duration_help") }}</span>
            </div>
            <div class="flex items-center gap-2">
              <input
                id="sec-max-age"
                v-model.number="adm.configForm.security.session.max_age_sec"
                data-field="config:security.session.max_age_sec"
                type="number"
                min="60"
                max="2592000"
                class="set-input adm-num"
              />
              <span class="adm-unit"
                >{{ t("admin:fields.unit_s") }}
                <template v-if="adm.configForm.security.session.max_age_sec >= 60">{{
                  t("admin:security.sessions.approx_hours", {
                    value: formatDecimals(adm.configForm.security.session.max_age_sec / 3600, 1),
                  })
                }}</template>
              </span>
            </div>
          </div>

          <div class="adm-row">
            <div>
              <label class="adm-row__label" :title="t('admin:security.sessions.idle_help')" for="sec-idle">{{
                t("admin:security.sessions.idle")
              }}</label>
              <span class="sr-only">{{ t("admin:security.sessions.idle_help") }}</span>
            </div>
            <div class="flex items-center gap-2">
              <input
                id="sec-idle"
                v-model.number="adm.configForm.security.session.idle_timeout_sec"
                data-field="config:security.session.idle_timeout_sec"
                type="number"
                min="0"
                max="86400"
                class="set-input adm-num"
              />
              <span class="adm-unit"
                >{{ t("admin:fields.unit_s") }}
                <template v-if="adm.configForm.security.session.idle_timeout_sec >= 60">{{
                  t("admin:security.sessions.approx_minutes", {
                    value: formatDecimals(adm.configForm.security.session.idle_timeout_sec / 60, 0),
                  })
                }}</template>
              </span>
            </div>
          </div>

          <div class="adm-row">
            <div>
              <span class="adm-row__label" :title="t('admin:security.sessions.encrypted_title')">{{
                t("admin:security.sessions.encrypted")
              }}</span>
            </div>
            <div class="flex items-center gap-3 flex-wrap">
              <span
                id="sec-https-only"
                class="adm-pill"
                :data-state="adm.configForm.security.session.https_only ? 'on' : 'off'"
              >
                <i
                  class="ph"
                  :class="
                    adm.configForm.security.session.https_only ? 'ph-lock-simple' : 'ph-lock-simple-open'
                  "
                  aria-hidden="true"
                ></i>
                {{
                  adm.configForm.security.session.https_only
                    ? t("admin:fields.active")
                    : t("admin:fields.inactive")
                }}
              </span>
              <button type="button" class="adm-link" @click="adm.goAdminPage('https')">
                {{ t("admin:security.sessions.follows_https") }}
              </button>
            </div>
          </div>

          <details class="adm-details adm-details--rows">
            <summary :title="t('admin:security.sessions.advanced_title')">
              {{ t("admin:security.sessions.advanced") }}
            </summary>
            <div class="adm-row">
              <div>
                <label
                  class="adm-row__label"
                  :title="t('admin:security.sessions.scope_title')"
                  for="sec-samesite"
                  >{{ t("admin:security.sessions.scope") }}</label
                >
                <span class="sr-only">{{ t("admin:security.sessions.scope_help") }}</span>
              </div>
              <select
                id="sec-samesite"
                v-model="adm.configForm.security.session.same_site"
                data-field="config:security.session.same_site"
                class="set-select w-full max-w-[16rem]"
              >
                <option value="lax">{{ t("admin:security.sessions.scope_lax") }}</option>
                <option value="strict">{{ t("admin:security.sessions.scope_strict") }}</option>
                <option value="none">{{ t("admin:security.sessions.scope_none") }}</option>
              </select>
            </div>

            <div class="adm-row">
              <div>
                <label
                  class="adm-row__label"
                  :title="t('admin:security.sessions.restart_help')"
                  for="sec-cookie-name"
                  >{{ t("admin:security.sessions.cookie_name") }}</label
                >
                <span class="sr-only">{{ t("admin:security.sessions.restart_help") }}</span>
              </div>
              <input
                id="sec-cookie-name"
                v-model="adm.configForm.security.session.cookie_name"
                data-field="config:security.session.cookie_name"
                :placeholder="COOKIE_NAME_PLACEHOLDER"
                class="set-input font-mono text-xs max-w-sm"
              />
            </div>
          </details>

          <div class="adm-row adm-row--top">
            <div>
              <span class="adm-row__label" :title="t('admin:security.sessions.revoke_help')">{{
                t("admin:security.sessions.revoke")
              }}</span>
              <span class="sr-only">{{ t("admin:security.sessions.revoke_help") }}</span>
              <p
                v-if="adm.securityOverview && adm.securityOverview.session_cfg.global_min_ts > 0"
                class="text-xs text-slate-500 mt-1.5"
              >
                {{
                  t("admin:security.sessions.last_revocation", {
                    date: formatDateTime(adm.securityOverview.session_cfg.global_min_ts * 1000),
                  })
                }}
              </p>
            </div>
            <div>
              <button
                type="button"
                :disabled="adm.securityBusy"
                class="adm-btn adm-btn--danger"
                @click="adm.revokeAllSessions()"
              >
                <i class="ph ph-sign-out" aria-hidden="true"></i>
                {{ t("admin:security.sessions.revoke_all") }}
              </button>
            </div>
          </div>

          <div
            v-if="
              adm.securityOverview &&
              adm.securityOverview.revoked_users &&
              adm.securityOverview.revoked_users.length
            "
            class="adm-row adm-row--top"
          >
            <div>
              <span class="adm-row__label">{{ t("admin:security.sessions.individual") }}</span>
              <p class="adm-row__hint">
                {{
                  t("admin:security.sessions.individual_help", {
                    value: adm.securityOverview.revoked_users.length,
                  })
                }}
              </p>
            </div>
            <div class="space-y-2">
              <div
                v-for="ru in adm.securityOverview.revoked_users"
                :key="'ru_' + ru.user_id"
                class="flex items-center justify-between gap-3 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2"
              >
                <div class="min-w-0 text-sm">
                  <span class="font-mono text-amber-900">{{ ru.username }}</span>
                  <span class="text-xs text-amber-800 ml-2">{{
                    t("admin:security.sessions.since", { date: formatDateTime(ru.session_min_ts * 1000) })
                  }}</span>
                </div>
                <span class="text-xs text-amber-800 shrink-0">{{
                  t("admin:security.sessions.in_effect_until", {
                    date: formatDateTime(
                      (ru.session_min_ts + adm.securityOverview.session_cfg.max_age_sec) * 1000,
                    ),
                  })
                }}</span>
              </div>
            </div>
          </div>
        </div>
        <div v-else class="px-5 py-6"><div class="adm-skeleton w-48"></div></div>
      </section>

      <section v-if="adm.adminTab === 'https'" id="https" class="adm-card scroll-mt-32">
        <header class="adm-card__head">
          <i class="ph ph-lock-key adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 class="adm-card__title">{{ t("admin:security.https.title") }}</h3>
            <span class="sr-only">{{ t("admin:security.https.help") }}</span>
          </div>
        </header>
        <div v-if="adm.httpsStatus" class="adm-rows">
          <div class="adm-row">
            <div>
              <span class="adm-row__label" :title="t('admin:security.https.state_help')">{{
                t("admin:security.https.state")
              }}</span>
              <span class="sr-only">{{ t("admin:security.https.state_help") }}</span>
            </div>
            <div>
              <span
                v-if="adm.httpsStatus.enabled"
                class="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-full px-2.5 py-1"
              >
                <i class="ph ph-lock-simple" aria-hidden="true"></i> {{ t("admin:security.https.on_state") }}
              </span>
              <span
                v-else
                class="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 bg-slate-100 border border-slate-200 rounded-full px-2.5 py-1"
              >
                <i class="ph ph-lock-simple-open" aria-hidden="true"></i>
                {{
                  t("admin:security.https.http_direct", {
                    mode:
                      adm.httpsStatus.listen === "local"
                        ? t("admin:security.https.listen_local")
                        : t("admin:security.https.listen_lan"),
                  })
                }}
              </span>
            </div>
          </div>

          <div v-if="!adm.httpsStatus.enabled && adm.httpsStatus.listen" class="adm-row">
            <div>
              <label class="adm-row__label" for="sec-listen" :title="t('admin:security.https.listen_help')">{{
                t("admin:security.https.listen")
              }}</label>
              <span class="sr-only">{{ t("admin:security.https.listen_help") }}</span>
            </div>
            <div>
              <select
                id="sec-listen"
                class="set-select w-full max-w-[16rem]"
                :value="adm.httpsStatus.listen"
                :disabled="adm.httpsBusy"
                @change="adm.setListen(($event.target as HTMLInputElement).value, $event)"
              >
                <option
                  value="local"
                  :disabled="!adm.httpsStatus.client_local && adm.httpsStatus.listen !== 'local'"
                >
                  {{ t("admin:security.https.listen_here") }}
                </option>
                <option value="lan">{{ t("admin:security.https.listen_lan_option") }}</option>
              </select>
              <p
                v-if="!adm.httpsStatus.client_local && adm.httpsStatus.listen === 'lan'"
                class="text-xs text-slate-500 mt-1"
              >
                {{ t("admin:security.https.listen_here_help") }}
              </p>
            </div>
          </div>

          <div class="adm-row">
            <div>
              <span class="adm-row__label" :title="t('admin:security.https.probes_help')">{{
                t("admin:security.https.caddy")
              }}</span>
              <span class="sr-only">{{ t("admin:security.https.probes_help") }}</span>
            </div>
            <div class="flex flex-wrap items-center gap-1.5">
              <span
                v-for="(up, svc) in adm.httpsStatus.caddy"
                :key="'caddy_' + svc"
                :class="
                  up
                    ? 'text-emerald-800 bg-emerald-50 border-emerald-200'
                    : 'text-rose-800 bg-rose-50 border-rose-200'
                "
                class="inline-flex items-center gap-1.5 text-xs font-medium border rounded-full px-2.5 py-1"
              >
                <i class="ph" :class="up ? 'ph-check-circle' : 'ph-x-circle'" aria-hidden="true"></i>
                {{
                  t("admin:security.https.service_state", {
                    service: svc,
                    port: adm.httpsStatus.ports[svc],
                    state: up ? t("admin:security.https.detected") : t("admin:security.https.absent"),
                  })
                }}
              </span>
            </div>
          </div>

          <div class="adm-row">
            <div>
              <span class="adm-row__label" :title="t('admin:security.https.services_help')">{{
                t("admin:security.https.services")
              }}</span>
              <span class="sr-only">{{ t("admin:security.https.services_help") }}</span>
            </div>
            <div>
              <span class="adm-status" :data-state="accounts.state"
                ><i class="ph" :class="accounts.icon" aria-hidden="true"></i> {{ t(accounts.label) }}</span
              >
              <p v-if="accounts.detail" class="text-xs text-slate-500 mt-1">{{ t(accounts.detail) }}</p>
            </div>
          </div>

          <div class="adm-row adm-row--top">
            <div>
              <span
                class="adm-row__label"
                :title="
                  t('admin:security.https.toggle_help') +
                  (adm.httpsStatus.enabled ? ' ' + t('admin:security.https.toggle_help_cookie') : '')
                "
                >{{
                  adm.httpsStatus.enabled
                    ? t("admin:security.https.back_to_http")
                    : t("admin:security.https.enable")
                }}</span
              >
            </div>
            <div>
              <button
                :disabled="
                  adm.httpsBusy ||
                  (!adm.httpsStatus.enabled && !(adm.httpsStatus.caddy.main && adm.httpsStatus.caddy.admin))
                "
                type="button"
                :class="adm.httpsStatus.enabled ? 'adm-tool' : 'adm-btn--primary'"
                class="adm-btn"
                @click="adm.toggleHttps()"
              >
                <i
                  class="ph"
                  :class="adm.httpsStatus.enabled ? 'ph-lock-simple-open' : 'ph-lock-simple'"
                  aria-hidden="true"
                ></i>
                {{
                  adm.httpsStatus.enabled
                    ? t("admin:security.https.back_to_direct")
                    : t("admin:security.https.enable")
                }}
              </button>
              <p
                v-if="
                  !adm.httpsStatus.enabled && !(adm.httpsStatus.caddy.main && adm.httpsStatus.caddy.admin)
                "
                class="text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-md px-2.5 py-1.5 mt-2 max-w-[46ch]"
              >
                <i18next :translation="t('admin:security.https.caddy_missing')">
                  <template #command
                    ><code class="font-mono bg-rose-100 px-1 rounded">{{
                      CADDY_INSTALL_COMMAND
                    }}</code></template
                  >
                </i18next>
              </p>
              <p
                v-if="adm.httpsRedirectUrl"
                class="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md px-2.5 py-1.5 mt-2"
              >
                <i18next :translation="t('admin:security.https.redirecting')">
                  <template #url
                    ><span class="font-mono">{{ adm.httpsRedirectUrl }}</span></template
                  >
                </i18next>
              </p>
            </div>
          </div>
        </div>
        <div v-else class="px-5 py-6"><div class="adm-skeleton w-48"></div></div>
      </section>
    </div>
  </div>
</template>
