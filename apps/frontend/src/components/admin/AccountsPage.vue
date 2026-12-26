<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/AccountsPage.vue — Accounts and Groups pages. -->
<script setup lang="ts">
import type { CompteConsole } from "@elpis/contracts";
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import type { DisplayedGroup } from "../../features/admin/state";
import { formatNumber } from "../../platform/format";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { profileName } from "../../utils/network-profile";
import GroupEditor from "./GroupEditor.vue";

const adm = useAdminDomain();

const SERVER_OPTIONS = [
  ["inherit", "admin:accounts.servers_option.inherit", "admin:accounts.servers_option.inherit_title"],
  ["all", "admin:accounts.servers_option.all", "admin:accounts.servers_option.all_title"],
  ["list", "admin:accounts.servers_option.list", "admin:accounts.servers_option.list_title"],
] as const satisfies readonly (readonly [string, TextKey, TextKey])[];
const MODEL_OPTIONS = [
  ["inherit", "admin:accounts.models_option.inherit", "admin:accounts.models_option.inherit_title"],
  ["allow", "admin:accounts.models_option.allow", "admin:accounts.models_option.allow_title"],
  ["deny", "admin:accounts.models_option.deny", "admin:accounts.models_option.deny_title"],
] as const satisfies readonly (readonly [string, TextKey, TextKey])[];
const TITLE_ORDER: TextKey = "admin:accounts.order_title";

/** Groups of the SSO provider that fill each Elpis group (mappings of active or inactive sources). */
const ssoPerGroup = computed(() => {
  const m = new Map<number, string[]>();
  for (const p of adm.authState?.providers ?? [])
    if (p.group_map.enabled)
      for (const x of p.group_map.map) m.set(x.group_id, [...(m.get(x.group_id) ?? []), x.external]);
  return m;
});
const ssoColumn = computed(() => ssoPerGroup.value.size > 0);

const groupServers = (g: DisplayedGroup): string =>
  g.llm_engine_keys === null
    ? t("admin:accounts.group_rule.none")
    : g.llm_engine_keys.includes("*")
      ? t("admin:accounts.access.all")
      : g.llm_engine_keys
          .map((k) => adm.admLlmAccessOptions.find((o) => o.key === k)?.label ?? k)
          .join(", ") || t("admin:accounts.access.none");
const groupModels = (g: DisplayedGroup): string =>
  g.llm_can_manage_models === null
    ? t("admin:accounts.group_rule.none")
    : g.llm_can_manage_models
      ? t("admin:accounts.access.yes")
      : t("admin:accounts.access.no");

/** "Sign-in" column: only if a provider is configured or an account has an external identity. */
const connectionColumn = computed(
  () => (adm.authState?.providers.length ?? 0) > 0 || adm.usersList.some((u) => u.identity),
);

const COLUMNS = [
  { field: "username", label: "admin:accounts.col.account", title: null },
  { field: "role", label: "admin:accounts.col.role", title: null },
  { field: "group_names", label: "admin:accounts.col.groups", title: null },
  { field: "servers", label: "admin:accounts.col.servers", title: "admin:accounts.col.servers_title" },
  { field: "models", label: "admin:accounts.col.models", title: "admin:accounts.col.models_title" },
  { field: "sandbox", label: "admin:accounts.col.sandbox", title: null },
  { field: "machines", label: "admin:accounts.col.machines", title: "admin:accounts.col.machines_title" },
] as const satisfies readonly { field: string; label: TextKey; title: TextKey | null }[];
const FILTERS = [
  { id: "admin", label: "admin:accounts.filter.admins" },
  { id: "sans-groupe", label: "admin:accounts.filter.no_group" },
] as const satisfies readonly { id: string; label: TextKey }[];

const ariaSort = (fieldName: string): "ascending" | "descending" | "none" =>
  adm.usersSort.field !== fieldName ? "none" : adm.usersSort.dir > 0 ? "ascending" : "descending";

/** Sign-in label: "Local", or the provider (its label, else its id) and the external id. */
function connectionInfo(u: CompteConsole): { provider: string; id: string } {
  const i = u.identity;
  if (!i) return { provider: t("admin:accounts.connection.local"), id: "" };
  const p = adm.authState?.providers.find((x) => x.id === i.provider_id);
  return { provider: p?.label ?? i.provider_id, id: i.ext_username ?? "" };
}

function addToGroup(ev: Event): void {
  const sel = ev.target instanceof HTMLSelectElement ? ev.target : null;
  const id = Number(sel?.value);
  if (sel) sel.value = "";
  if (id) void adm.addSelectionToGroup(id);
}
</script>

<template>
  <div v-if="['accounts', 'groups'].includes(adm.adminTab)" class="animate-[fadeIn_0.2s]">
    <div class="space-y-6 min-w-0">
      <section v-if="adm.adminTab === 'accounts'" id="accounts" class="adm-card scroll-mt-32">
        <header class="adm-card__head">
          <i class="ph ph-user-circle adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 class="adm-card__title">
              {{ t("admin:accounts.title") }}
              <span class="font-normal text-slate-500">· {{ adm.filteredSortedUsers.length }}</span>
            </h3>
          </div>
        </header>

        <div class="adm-users__outils">
          <div class="adm-users__puces" role="group" :aria-label="t('admin:accounts.filter_label')">
            <button
              v-for="f in FILTERS"
              :key="f.id"
              type="button"
              class="adm-chip"
              :data-filtre="f.id"
              :aria-pressed="adm.usersFilters.includes(f.id) ? 'true' : 'false'"
              @click="adm.toggleUsersFilter(f.id)"
            >
              {{ t(f.label) }}
            </button>
          </div>
          <div
            v-if="adm.chosenAccounts.length"
            class="adm-users__masse"
            role="toolbar"
            :aria-label="t('admin:accounts.bulk_actions')"
            data-actions-groupees
          >
            <span class="text-sm" role="status">{{
              t("admin:accounts.selected", { count: adm.chosenAccounts.length })
            }}</span>
            <select
              class="set-select"
              :aria-label="t('admin:accounts.add_to_group_label')"
              data-masse-groupe
              @change="addToGroup($event)"
            >
              <option value="">{{ t("admin:accounts.add_to_group") }}</option>
              <option v-for="g in adm.groupsList" :key="g.id" :value="g.id">{{ g.name }}</option>
            </select>
            <button
              type="button"
              class="adm-btn adm-tool"
              data-masse-reset
              :disabled="
                adm.chosenAccounts.length !== 1 || adm.chosenAccounts[0]?.has_local_password === false
              "
              :title="
                adm.chosenAccounts.length !== 1
                  ? t('admin:accounts.one_at_a_time')
                  : adm.chosenAccounts[0]?.has_local_password === false
                    ? t('admin:accounts.no_local_password')
                    : undefined
              "
              @click="adm.resetSelection"
            >
              <i class="ph ph-key" aria-hidden="true"></i> {{ t("admin:accounts.reset") }}
            </button>
            <button type="button" class="adm-btn adm-tool" data-masse-supprimer @click="adm.deleteSelection">
              <i class="ph ph-trash" aria-hidden="true"></i> {{ t("common:actions.delete") }}
            </button>
            <button type="button" class="adm-btn adm-btn--quiet" @click="adm.clearAccountSelection">
              {{ t("admin:accounts.deselect") }}
            </button>
          </div>
        </div>

        <div v-if="!adm.filteredSortedUsers.length && !adm.pageLoading.failures.length" class="px-5">
          <p class="adm-empty">
            {{ adm.usersSearch ? t("admin:accounts.empty_filtered") : t("admin:accounts.empty") }}
          </p>
        </div>

        <div v-else-if="adm.filteredSortedUsers.length" class="overflow-x-auto">
          <table class="adm-users w-full text-sm text-left">
            <thead class="text-slate-500 text-xs">
              <tr>
                <th scope="col" class="adm-users__sel">
                  <input
                    type="checkbox"
                    data-comptes-tout
                    :aria-label="t('admin:accounts.select_page')"
                    :checked="adm.wholePageChosen"
                    @change="adm.toggleAllChosen"
                  />
                </th>
                <th
                  v-for="c in COLUMNS"
                  :key="c.field"
                  scope="col"
                  class="px-3 py-2.5"
                  :title="c.title ? t(c.title) : undefined"
                  :aria-sort="ariaSort(c.field)"
                >
                  <button
                    type="button"
                    class="flex items-center gap-1 hover:text-slate-800 transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500/40 rounded"
                    :data-tri="c.field"
                    @click="adm.toggleUsersSort(c.field)"
                  >
                    {{ t(c.label) }}
                    <i
                      class="ph text-[10px]"
                      :class="
                        adm.usersSort.field === c.field
                          ? adm.usersSort.dir > 0
                            ? 'ph-caret-up'
                            : 'ph-caret-down'
                          : 'ph-caret-up-down text-slate-300'
                      "
                      aria-hidden="true"
                    ></i>
                  </button>
                </th>
                <th
                  v-if="connectionColumn"
                  scope="col"
                  class="px-3 py-2.5"
                  :title="t('admin:accounts.col.connection_title')"
                >
                  {{ t("admin:accounts.col.connection") }}
                </th>
                <th scope="col" class="px-5 py-2.5">
                  <span class="sr-only">{{ t("admin:accounts.col.actions") }}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              <template v-for="u in adm.pagedUsers" :key="u.id">
                <tr
                  :class="adm.userEditOpen(u) ? 'adm-users__open' : 'hover:bg-slate-50'"
                  class="transition-colors"
                >
                  <td class="adm-users__sel">
                    <input
                      type="checkbox"
                      data-compte-choisi
                      :aria-label="t('admin:accounts.select_of', { name: u.username })"
                      :checked="adm.selectedAccounts.includes(u.id)"
                      @change="adm.toggleChosenAccount(u.id)"
                    />
                  </td>
                  <td class="px-3 py-2.5">
                    <div class="flex items-center gap-3">
                      <img
                        v-if="u.avatar"
                        :src="'/avatars/' + u.avatar"
                        alt=""
                        class="w-7 h-7 rounded-full object-cover"
                      />
                      <div
                        v-else
                        class="w-7 h-7 rounded-full bg-blue-100 flex items-center justify-center text-[11px] font-bold text-blue-700"
                        aria-hidden="true"
                      >
                        {{ u.username.substring(0, 2).toUpperCase() }}
                      </div>
                      <div class="min-w-0">
                        <div class="font-medium text-slate-800 truncate">
                          {{ u.username
                          }}<span v-if="u.id === adm.user.id" class="adm-users__muted font-normal">
                            · {{ t("admin:accounts.you") }}</span
                          >
                        </div>
                        <div class="adm-users__muted font-mono">#{{ u.id }}</div>
                        <span
                          v-if="u.suspended_at"
                          class="adm-pill adm-pill--warn"
                          data-compte-desactive
                          :title="adm.deactivationTitle(u)"
                          >{{ t("admin:accounts.disabled_pill") }}</span
                        >
                      </div>
                    </div>
                  </td>
                  <td class="px-3 py-2.5">
                    <span v-if="u.is_admin === 1" class="adm-pill elpis-role-admin-badge">{{
                      adm.admRoleLabel(u)
                    }}</span>
                    <span v-else-if="u.is_admin === 2" class="adm-pill adm-pill--mod">{{
                      adm.admRoleLabel(u)
                    }}</span>
                    <span v-else class="text-xs text-slate-600">{{ adm.admRoleLabel(u) }}</span>
                  </td>
                  <td class="px-3 py-2.5">
                    <div v-if="u.group_names" class="flex flex-wrap gap-1">
                      <span v-for="g in u.group_names.split(', ')" :key="g" class="adm-pill">{{ g }}</span>
                    </div>
                    <span v-else class="adm-users__muted">—</span>
                  </td>
                  <td class="px-3 py-2.5" data-llm-servers :title="adm.admLlmAccessServersTitle(u)">
                    <div class="adm-acces">
                      <span class="adm-acces__val">{{ adm.admLlmAccessServersLabel(u) }}</span>
                      <span
                        class="adm-acces__via"
                        :class="{ 'is-propre': u.llm_engine_source === 'user' }"
                        data-origine
                        >{{ adm.admLlmAccessServersVia(u) }}</span
                      >
                    </div>
                  </td>
                  <td class="px-3 py-2.5" data-llm-manage :title="adm.admLlmAccessManageTitle(u)">
                    <div class="adm-acces">
                      <span class="adm-acces__val">{{ adm.admLlmAccessManageLabel(u) }}</span>
                      <span
                        class="adm-acces__via"
                        :class="{ 'is-propre': u.llm_manage_source === 'user' }"
                        data-origine
                        >{{ adm.admLlmAccessManageVia(u) }}</span
                      >
                    </div>
                  </td>
                  <td class="px-3 py-2.5 whitespace-nowrap">
                    <div
                      class="text-xs tabular-nums"
                      :class="
                        u.sandbox_quota_mb > 0 && u.sandbox_used_mb / u.sandbox_quota_mb >= 0.9
                          ? 'text-red-600 font-semibold'
                          : 'text-slate-700'
                      "
                    >
                      {{ formatNumber(u.sandbox_used_mb || 0) }} /
                      {{
                        u.sandbox_quota_mb > 0
                          ? t("admin:accounts.quota_mb", { mb: u.sandbox_quota_mb })
                          : t("admin:accounts.unlimited")
                      }}
                    </div>
                    <div
                      class="adm-users__muted flex items-center gap-1"
                      :title="
                        u.forced_network_profile_id
                          ? t('admin:accounts.network.forced')
                          : t('admin:accounts.network.chosen')
                      "
                    >
                      <i
                        v-if="u.forced_network_profile_id"
                        class="ph ph-lock-simple"
                        :aria-label="t('admin:accounts.network.forced_short')"
                      ></i
                      >{{ adm.admNetProfileName(u.network_profile_id) }}
                    </div>
                  </td>
                  <td class="px-3 py-2.5" data-desktop :title="adm.admDesktopTitle(u)">
                    <span class="adm-pill">{{ adm.admDesktopLabel(u) }}</span>
                  </td>
                  <td v-if="connectionColumn" class="px-3 py-2.5" data-connexion>
                    <span v-if="!u.identity" class="text-xs text-slate-600">{{
                      connectionInfo(u).provider
                    }}</span>
                    <template v-else>
                      <span class="adm-pill">{{ connectionInfo(u).provider }}</span>
                      <div v-if="connectionInfo(u).id" class="adm-users__muted font-mono truncate">
                        {{ connectionInfo(u).id }}
                      </div>
                    </template>
                  </td>
                  <td class="px-5 py-2.5">
                    <div class="flex items-center justify-end gap-1">
                      <button
                        type="button"
                        class="adm-btn adm-btn--quiet"
                        :aria-expanded="adm.userEditOpen(u) ? 'true' : 'false'"
                        :aria-controls="'user-edit-' + u.id"
                        @click="adm.toggleUserEdit(u)"
                      >
                        {{ adm.userEditOpen(u) ? t("common:actions.close") : t("common:actions.edit") }}
                        <i
                          class="ph text-xs"
                          :class="adm.userEditOpen(u) ? 'ph-caret-up' : 'ph-caret-down'"
                          aria-hidden="true"
                        ></i>
                      </button>
                      <button
                        v-if="u.has_local_password !== false"
                        type="button"
                        class="adm-btn adm-btn--icon"
                        :title="t('admin:accounts.password_of', { name: u.username })"
                        :aria-label="t('admin:accounts.reset_password_of', { name: u.username })"
                        @click="adm.openResetModal(u)"
                      >
                        <i class="ph ph-key" aria-hidden="true"></i>
                      </button>
                      <button
                        v-if="u.identity && u.id !== adm.user.id"
                        type="button"
                        class="adm-btn adm-btn--icon"
                        data-detacher
                        :title="t('admin:accounts.detach_title', { name: u.username })"
                        :aria-label="t('admin:accounts.detach_of', { name: u.username })"
                        @click="adm.detachOpen(u)"
                      >
                        <i class="ph ph-link-break" aria-hidden="true"></i>
                      </button>
                      <button
                        v-if="u.id !== adm.user.id"
                        type="button"
                        class="adm-btn adm-btn--icon adm-btn--danger-hover"
                        :title="
                          t('admin:accounts.delete_of', { name: u.username }) +
                          (u.identity ? '. ' + adm.deletionNote() : '')
                        "
                        :aria-label="t('admin:accounts.delete_of', { name: u.username })"
                        @click="adm.deleteUser(u)"
                      >
                        <i class="ph ph-trash" aria-hidden="true"></i>
                      </button>
                    </div>
                  </td>
                </tr>
                <tr v-if="adm.userEdit && adm.userEditOpen(u)" :id="'user-edit-' + u.id">
                  <td :colspan="connectionColumn ? 10 : 9" class="p-0">
                    <form
                      class="adm-user-edit"
                      role="group"
                      :aria-label="t('admin:accounts.settings_of', { name: u.username })"
                      data-user-edit
                      @submit.prevent="adm.saveUserEdit"
                      @keydown.esc.stop="adm.closeUserEdit"
                    >
                      <div class="adm-user-edit__grid">
                        <section class="adm-form" :aria-label="t('admin:accounts.col.account')">
                          <h4 class="adm-form__tete">{{ t("admin:accounts.col.account") }}</h4>
                          <label class="adm-form__label" :for="'ue-role-' + u.id">{{
                            t("admin:accounts.edit.role")
                          }}</label>
                          <div v-if="u.role_managed" class="adm-form__ctrl" data-role-gere>
                            <div class="adm-form__ligne">
                              <select
                                v-if="adm.demotableRoles(u).length > 1"
                                :id="'ue-role-' + u.id"
                                v-model="adm.userEdit.role"
                                :disabled="u.id === adm.user.id"
                                class="set-select"
                                data-user-edit-first
                              >
                                <option v-for="r in adm.demotableRoles(u)" :key="r.value" :value="r.value">
                                  {{ r.label }}
                                </option>
                              </select>
                              <span v-else>{{ adm.admRoleLabel(u) }}</span>
                              <span class="adm-pill" :title="t('admin:accounts.role_managed_title')">{{
                                t("admin:accounts.role_managed")
                              }}</span>
                            </div>
                          </div>
                          <div v-else class="adm-form__ctrl">
                            <select
                              :id="'ue-role-' + u.id"
                              v-model="adm.userEdit.role"
                              :disabled="u.id === adm.user.id"
                              class="set-select"
                              data-user-edit-first
                            >
                              <option value="user">{{ t("admin:common.role.user") }}</option>
                              <option value="moderator">{{ t("admin:common.role.moderator") }}</option>
                              <option value="admin">{{ t("admin:common.role.admin") }}</option>
                            </select>
                          </div>
                          <span class="adm-form__label">{{ t("admin:accounts.groups_title") }}</span>
                          <div class="adm-form__ctrl">
                            <input
                              v-model="adm.userEditGroupFilter"
                              type="search"
                              class="set-input"
                              :placeholder="t('admin:accounts.filter_groups_placeholder')"
                              :aria-label="t('admin:accounts.filter_groups')"
                            />
                            <div
                              class="adm-checks adm-checks--defile"
                              role="group"
                              :aria-label="t('admin:accounts.groups_title')"
                              data-user-groupes
                            >
                              <div v-if="!adm.groupsList.length" class="adm-checks__empty">
                                {{ t("admin:accounts.no_group") }}
                              </div>
                              <div v-else-if="!adm.userEditGroups.length" class="adm-checks__empty">
                                {{ t("admin:accounts.no_group") }}
                              </div>
                              <label v-for="g in adm.userEditGroups" :key="g.id" class="adm-checks__item">
                                <input
                                  v-model="adm.userEdit.groups"
                                  type="checkbox"
                                  :value="g.id"
                                  class="w-4 h-4 rounded border-slate-300 text-blue-600"
                                />
                                <span class="truncate">{{ g.name }}</span>
                                <span class="adm-checks__meta" :title="adm.groupRule(g)">{{
                                  adm.groupRule(g)
                                }}</span>
                              </label>
                            </div>
                          </div>
                          <template v-if="u.id !== adm.user.id">
                            <span class="adm-form__label">{{ t("admin:accounts.state") }}</span>
                            <div class="adm-form__ctrl" data-desactivation>
                              <div class="adm-form__ligne">
                                <span>{{
                                  u.suspended_at ? t("admin:accounts.disabled") : t("admin:accounts.active")
                                }}</span>
                                <button
                                  v-if="!u.suspended_at"
                                  type="button"
                                  class="adm-btn adm-btn--danger"
                                  data-desactiver
                                  @click="adm.changeDeactivation(u, true)"
                                >
                                  <i class="ph ph-prohibit" aria-hidden="true"></i>
                                  {{ t("admin:accounts.suspend_action") }}
                                </button>
                                <button
                                  v-else
                                  type="button"
                                  class="adm-btn adm-tool"
                                  data-reactiver
                                  @click="adm.changeDeactivation(u, false)"
                                >
                                  <i class="ph ph-power" aria-hidden="true"></i>
                                  {{ t("admin:accounts.unsuspend_action") }}
                                </button>
                              </div>
                            </div>
                          </template>
                        </section>

                        <section class="adm-form" :aria-label="t('admin:accounts.inference')" data-llm-access>
                          <h4 class="adm-form__tete">{{ t("admin:accounts.inference") }}</h4>
                          <span class="adm-form__label">{{ t("admin:accounts.servers_label") }}</span>
                          <div class="adm-form__ctrl" data-llm-access-servers>
                            <div
                              class="adm-seg adm-seg--sm adm-seg--plein"
                              role="group"
                              :aria-label="t('admin:accounts.servers_label')"
                            >
                              <button
                                v-for="o in SERVER_OPTIONS"
                                :key="o[0]"
                                type="button"
                                :title="t(o[2])"
                                :class="['adm-seg__btn', adm.userEdit.engineMode === o[0] ? 'is-active' : '']"
                                :aria-pressed="adm.userEdit.engineMode === o[0] ? 'true' : 'false'"
                                @click="adm.userEdit.engineMode = o[0]"
                              >
                                {{ t(o[1]) }}
                              </button>
                            </div>
                            <div
                              v-if="adm.userEdit.engineMode === 'list'"
                              class="adm-checks"
                              data-llm-access-list
                            >
                              <div v-if="!adm.admLlmAccessOptions.length" class="adm-checks__empty">
                                {{ t("admin:accounts.group_rule.no_server") }}
                              </div>
                              <label
                                v-for="e in adm.admLlmAccessOptions"
                                :key="e.key"
                                class="adm-checks__item"
                                :title="e.base_url || e.provider_type"
                              >
                                <input
                                  v-model="adm.userEdit.engineKeys"
                                  type="checkbox"
                                  :value="e.key"
                                  class="w-4 h-4 rounded border-slate-300 text-blue-600"
                                />
                                <span class="truncate">{{ e.label }}</span>
                                <span class="adm-checks__meta">{{
                                  e.enabled ? e.provider_type : t("admin:accounts.engine_disabled")
                                }}</span>
                              </label>
                            </div>
                            <span
                              v-if="
                                adm.userEdit.engineMode === 'list' &&
                                adm.admLlmAccessOptions.length &&
                                !adm.userEdit.engineKeys.length
                              "
                              class="adm-field__warn"
                              >{{ t("admin:accounts.no_server_checked") }}</span
                            >
                          </div>
                          <span class="adm-form__label" :title="t('admin:accounts.models_title')">{{
                            t("admin:accounts.col.models")
                          }}</span>
                          <div class="adm-form__ctrl" data-llm-access-manage>
                            <div
                              class="adm-seg adm-seg--sm adm-seg--plein"
                              role="group"
                              :aria-label="t('admin:accounts.manage_models')"
                            >
                              <button
                                v-for="o in MODEL_OPTIONS"
                                :key="o[0]"
                                type="button"
                                :title="t(o[2])"
                                :class="['adm-seg__btn', adm.userEdit.manage === o[0] ? 'is-active' : '']"
                                :aria-pressed="adm.userEdit.manage === o[0] ? 'true' : 'false'"
                                @click="adm.userEdit.manage = o[0]"
                              >
                                {{ t(o[1]) }}
                              </button>
                            </div>
                          </div>
                          <template v-if="adm.userEditResult">
                            <span class="adm-form__label">{{ t("admin:accounts.result_label") }}</span>
                            <div class="adm-form__ctrl">
                              <ul class="adm-resultat" data-resultat-acces>
                                <li
                                  v-for="r in adm.userEditResult.servers"
                                  :key="r.key"
                                  :class="{ 'is-non': !r.ok }"
                                >
                                  <i class="ph" :class="r.ok ? 'ph-check' : 'ph-x'" aria-hidden="true"></i>
                                  <span class="truncate"
                                    >{{ r.label
                                    }}<span class="sr-only">{{
                                      r.ok
                                        ? t("admin:accounts.result.open")
                                        : t("admin:accounts.result.closed")
                                    }}</span></span
                                  >
                                  <span class="adm-resultat__via" :class="{ 'is-propre': r.own }">{{
                                    r.ok ? r.via : "—"
                                  }}</span>
                                </li>
                                <li :class="{ 'is-non': !adm.userEditResult.models.ok }">
                                  <i
                                    class="ph"
                                    :class="adm.userEditResult.models.ok ? 'ph-check' : 'ph-x'"
                                    aria-hidden="true"
                                  ></i>
                                  <span :title="t('admin:accounts.models_title')"
                                    >{{ t("admin:accounts.col.models")
                                    }}<span class="sr-only">{{
                                      adm.userEditResult.models.ok
                                        ? t("admin:accounts.result.allowed")
                                        : t("admin:accounts.result.forbidden")
                                    }}</span></span
                                  >
                                  <span
                                    class="adm-resultat__via"
                                    :class="{ 'is-propre': adm.userEditResult.models.own }"
                                    >{{ adm.userEditResult.models.via }}</span
                                  >
                                </li>
                              </ul>
                              <span class="adm-ordre" :title="t(TITLE_ORDER)"
                                ><i18next :translation="t('admin:accounts.order')">
                                  <template #account
                                    ><b>{{ t("admin:accounts.edit.account") }}</b></template
                                  >
                                  <template #groups
                                    ><b>{{ t("admin:accounts.edit.groups") }}</b></template
                                  >
                                  <template #all
                                    ><b>{{ t("admin:accounts.order_all") }}</b></template
                                  >
                                </i18next></span
                              >
                            </div>
                          </template>
                        </section>

                        <section class="adm-form" :aria-label="t('admin:accounts.sandbox_machines')">
                          <h4 class="adm-form__tete">{{ t("admin:accounts.sandbox_machines") }}</h4>
                          <label class="adm-form__label" :for="'ue-quota-' + u.id">{{
                            t("admin:accounts.quota")
                          }}</label>
                          <div class="adm-form__ctrl">
                            <div class="adm-form__ligne">
                              <input
                                :id="'ue-quota-' + u.id"
                                v-model.number="adm.userEdit.quota"
                                type="number"
                                min="0"
                                step="512"
                                class="set-input adm-num--sm"
                                :title="t('admin:accounts.quota_hint')"
                              />
                              <span class="adm-unit">{{
                                t("admin:accounts.quota_used", { used: u.sandbox_used_mb || 0 })
                              }}</span>
                            </div>
                          </div>
                          <label class="adm-form__label" :for="'ue-reseau-' + u.id">{{
                            t("admin:accounts.network_label")
                          }}</label>
                          <div class="adm-form__ctrl">
                            <select
                              :id="'ue-reseau-' + u.id"
                              v-model="adm.userEdit.network"
                              class="set-select"
                              :aria-label="t('admin:accounts.forced_network_profile')"
                            >
                              <option value="">{{ t("admin:accounts.user_choice") }}</option>
                              <option v-for="p in adm.usersNetProfiles" :key="p.id" :value="p.id">
                                {{ t("admin:accounts.network.profile_forced", { name: profileName(p) }) }}
                              </option>
                            </select>
                          </div>
                          <span class="adm-form__label">{{ t("admin:accounts.machines_label") }}</span>
                          <div class="adm-form__ctrl" data-desktop-access>
                            <div
                              class="adm-checks"
                              role="group"
                              :aria-label="t('admin:accounts.machines_label')"
                            >
                              <div v-if="!adm.usersDesktopTargets.length" class="adm-checks__empty">
                                {{ t("admin:accounts.no_machine_declared") }}
                              </div>
                              <label
                                v-for="target in adm.usersDesktopTargets"
                                :key="target.name"
                                class="adm-checks__item"
                                :class="{ 'is-locked': target.access !== 'list' }"
                                :title="
                                  target.access !== 'list' ? t('admin:accounts.machines.open_to_all') : ''
                                "
                              >
                                <input
                                  v-if="target.access === 'list'"
                                  v-model="adm.userEdit.desktop"
                                  type="checkbox"
                                  :value="target.name"
                                  class="w-4 h-4 rounded border-slate-300 text-blue-600"
                                />
                                <input
                                  v-else
                                  type="checkbox"
                                  checked
                                  disabled
                                  class="w-4 h-4 rounded border-slate-300"
                                />
                                <span class="truncate">{{ target.name }}</span>
                                <span class="adm-checks__meta">{{
                                  target.access === "list"
                                    ? target.os === "win"
                                      ? t("admin:accounts.machines.windows")
                                      : t("admin:accounts.machines.linux")
                                    : t("admin:accounts.machines.open")
                                }}</span>
                              </label>
                            </div>
                          </div>
                          <span class="adm-form__label" :title="t('admin:accounts.tokens_title')">{{
                            t("admin:accounts.tokens")
                          }}</span>
                          <div class="adm-form__ctrl" data-user-access>
                            <div class="adm-form__ligne">
                              <span v-if="!adm.userEdit.access" class="adm-users__muted">{{
                                t("common:states.loading")
                              }}</span>
                              <template v-else>
                                <span
                                  >{{
                                    t("admin:accounts.tokens_count", {
                                      count: adm.userEdit.access.tokens.length,
                                      n: formatNumber(adm.userEdit.access.tokens.length),
                                    })
                                  }}
                                  ·
                                  {{
                                    t("admin:accounts.grants_count", {
                                      count: adm.userEdit.access.grants.length,
                                      n: formatNumber(adm.userEdit.access.grants.length),
                                    })
                                  }}</span
                                >
                                <button
                                  v-if="
                                    adm.userEdit.access.tokens.length || adm.userEdit.access.grants.length
                                  "
                                  type="button"
                                  class="adm-btn adm-btn--quiet"
                                  :title="t('admin:accounts.revoke_all_title')"
                                  @click="adm.revokeUserAccess(u)"
                                >
                                  {{ t("admin:accounts.revoke_all") }}
                                </button>
                              </template>
                            </div>
                          </div>
                        </section>
                      </div>
                      <div class="adm-user-edit__foot">
                        <span class="adm-users__muted">{{
                          adm.userEdit.role === "admin"
                            ? t("admin:accounts.access.source.admin")
                            : adm.userEditDirty
                              ? t("admin:shell.savebar.label")
                              : ""
                        }}</span>
                        <button type="button" class="adm-btn adm-btn--quiet" @click="adm.closeUserEdit">
                          {{ t("common:actions.cancel") }}
                        </button>
                        <button
                          type="submit"
                          class="adm-btn adm-btn--primary"
                          :disabled="!adm.userEditDirty || adm.userEdit.saving"
                        >
                          {{
                            adm.userEdit.saving ? t("admin:shell.savebar.saving") : t("common:actions.save")
                          }}
                        </button>
                      </div>
                    </form>
                  </td>
                </tr>
              </template>
            </tbody>
          </table>
        </div>

        <div
          v-if="adm.usersPageCount > 1"
          class="px-5 py-2.5 border-t border-slate-100 flex items-center justify-between"
        >
          <span class="text-xs text-slate-500">{{
            t("admin:common.pager.page", {
              page: Math.min(adm.usersPage, adm.usersPageCount),
              pages: adm.usersPageCount,
            })
          }}</span>
          <div class="flex gap-1.5">
            <button
              :disabled="Math.min(adm.usersPage, adm.usersPageCount) <= 1"
              :aria-label="t('admin:accounts.previous_page')"
              type="button"
              class="adm-btn adm-btn--icon adm-tool"
              @click="adm.usersPage = Math.max(1, Math.min(adm.usersPage, adm.usersPageCount) - 1)"
            >
              <i class="ph ph-caret-left text-xs" aria-hidden="true"></i>
            </button>
            <button
              :disabled="Math.min(adm.usersPage, adm.usersPageCount) >= adm.usersPageCount"
              :aria-label="t('admin:accounts.next_page')"
              type="button"
              class="adm-btn adm-btn--icon adm-tool"
              @click="
                adm.usersPage = Math.min(adm.usersPageCount, Math.min(adm.usersPage, adm.usersPageCount) + 1)
              "
            >
              <i class="ph ph-caret-right text-xs" aria-hidden="true"></i>
            </button>
          </div>
        </div>
      </section>

      <section v-if="adm.adminTab === 'groups'" id="groups" class="adm-card scroll-mt-32">
        <header class="adm-card__head">
          <i class="ph ph-users-three adm-card__icon" aria-hidden="true"></i>
          <div class="min-w-0">
            <h3 class="adm-card__title">
              {{ t("admin:accounts.groups_title") }}
              <span v-if="adm.groupsList.length" class="font-normal text-slate-500"
                >· {{ adm.groupsList.length }}</span
              >
            </h3>
          </div>
          <div class="adm-card__actions">
            <button
              type="button"
              class="adm-btn adm-tool"
              :aria-expanded="adm.groupEditOpen(null) ? 'true' : 'false'"
              aria-controls="group-edit-nouveau"
              data-nouveau-groupe
              @click="adm.toggleGroupEdit(null)"
            >
              <i class="ph ph-plus" aria-hidden="true"></i> {{ t("admin:accounts.new_group") }}
            </button>
          </div>
        </header>

        <div v-if="adm.groupEditOpen(null)" id="group-edit-nouveau">
          <GroupEditor :group="null" :sso="[]" />
        </div>

        <p v-if="!adm.groupsList.length && !adm.groupEditOpen(null)" class="adm-empty px-5 py-4">
          {{ t("admin:accounts.no_groups_yet") }}
        </p>
        <div v-else-if="adm.groupsList.length" class="overflow-x-auto">
          <table class="adm-users w-full text-sm text-left">
            <thead class="text-slate-500 text-xs">
              <tr>
                <th scope="col" class="px-5 py-2.5">{{ t("admin:accounts.col.group") }}</th>
                <th scope="col" class="px-3 py-2.5">{{ t("admin:accounts.col.members") }}</th>
                <th scope="col" class="px-3 py-2.5" :title="t('admin:accounts.col.group_servers_title')">
                  {{ t("admin:accounts.servers_label") }}
                </th>
                <th scope="col" class="px-3 py-2.5" :title="t('admin:accounts.models_title')">
                  {{ t("admin:accounts.col.models") }}
                </th>
                <th
                  v-if="ssoColumn"
                  scope="col"
                  class="px-3 py-2.5"
                  :title="t('admin:accounts.col.sso_title')"
                >
                  {{ t("admin:accounts.col.sso") }}
                </th>
                <th scope="col" class="px-5 py-2.5">
                  <span class="sr-only">{{ t("admin:accounts.col.actions") }}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              <template v-for="g in adm.groupsList" :key="g.id">
                <tr
                  :class="adm.groupEditOpen(g) ? 'adm-users__open' : 'hover:bg-slate-50'"
                  class="transition-colors"
                  data-groupe
                >
                  <td class="px-5 py-2.5">
                    <div class="font-medium text-slate-800">{{ g.name }}</div>
                    <div v-if="g.description" class="adm-users__muted">{{ g.description }}</div>
                  </td>
                  <td class="px-3 py-2.5 tabular-nums">{{ g.member_count }}</td>
                  <td
                    class="px-3 py-2.5"
                    :class="{ 'adm-users__muted': g.llm_engine_keys === null }"
                    data-groupe-serveurs
                  >
                    {{ groupServers(g) }}
                  </td>
                  <td
                    class="px-3 py-2.5"
                    :class="{ 'adm-users__muted': g.llm_can_manage_models === null }"
                    data-groupe-modeles
                  >
                    {{ groupModels(g) }}
                  </td>
                  <td v-if="ssoColumn" class="px-3 py-2.5">
                    <div v-if="ssoPerGroup.get(g.id)" class="flex flex-wrap gap-1">
                      <span v-for="x in ssoPerGroup.get(g.id)" :key="x" class="adm-pill font-mono">{{
                        x
                      }}</span>
                    </div>
                    <span v-else class="adm-users__muted">—</span>
                  </td>
                  <td class="px-5 py-2.5">
                    <div class="flex items-center justify-end">
                      <button
                        type="button"
                        class="adm-btn adm-btn--quiet"
                        :aria-expanded="adm.groupEditOpen(g) ? 'true' : 'false'"
                        :aria-controls="'group-edit-' + g.id"
                        @click="adm.toggleGroupEdit(g)"
                      >
                        {{ adm.groupEditOpen(g) ? t("common:actions.close") : t("common:actions.edit") }}
                        <i
                          class="ph text-xs"
                          :class="adm.groupEditOpen(g) ? 'ph-caret-up' : 'ph-caret-down'"
                          aria-hidden="true"
                        ></i>
                      </button>
                    </div>
                  </td>
                </tr>
                <tr v-if="adm.groupEditOpen(g)" :id="'group-edit-' + g.id">
                  <td :colspan="ssoColumn ? 6 : 5" class="p-0">
                    <GroupEditor :group="g" :sso="ssoPerGroup.get(g.id) ?? []" />
                  </td>
                </tr>
              </template>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  </div>
</template>
