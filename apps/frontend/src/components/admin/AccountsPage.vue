<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/AccountsPage.vue — Users › Accounts: one row per account, listed by group, unfolded in place; once some are ticked, the line above says what can be done to all of them. -->
<script setup lang="ts">
import { computed } from "vue";

import { ROLE_NAMES } from "../../features/admin/accounts";
import type { AccountFilter, AccountOrder } from "../../features/admin/accounts";
import { useAdminDomain } from "../../features/admin/domain";
import { holderOfAccount } from "../../features/admin/rights";
import { isoUtc } from "../../features/admin/timestamps";
import { formatRelativeTime } from "../../features/routines/run-log";
import { formatNumber } from "../../platform/format";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import AccountDetail from "./AccountDetail.vue";
import ChoiceList from "./ChoiceList.vue";
import SideMenu from "./SideMenu.vue";

/** `only`: the screens a column is left out of are too narrow for it; the unfolded account says the same. */
const COLUMNS: readonly {
  label: TextKey;
  by?: AccountOrder;
  title?: TextKey;
  only?: "ac-mid" | "ac-wide";
}[] = [
  { label: "admin:accounts.col.account", by: "username" },
  { label: "admin:accounts.col.role", by: "role" },
  { label: "admin:accounts.col.groups", by: "groups", only: "ac-mid" },
  { label: "admin:rights.own", title: "admin:rights.own_help", only: "ac-mid" },
  { label: "admin:accounts.col.disk", by: "disk", title: "admin:rights.disk.name", only: "ac-wide" },
  { label: "admin:accounts.col.last", by: "last", title: "admin:accounts.col.last_title", only: "ac-wide" },
];
/** Share of its room from which a sandbox is nearly full. */
const NEARLY_FULL = 0.9;

const adm = useAdminDomain();
const filters = computed(() => {
  const list: { value: AccountFilter; text: string }[] = [
    { value: "all", text: t("admin:accounts.all") },
    { value: "admin", text: t("admin:settings.admins") },
    ...adm.groupsList.map(({ id, name }) => ({ value: id, text: name })),
    { value: "none", text: t("admin:accounts.no_group") },
  ];
  return list
    .map((f) => ({ ...f, count: adm.countOf(f.value) }))
    .filter((f) => f.count || typeof f.value === "number" || f.value === adm.usersFilter)
    .map(({ value, text, count }) => ({ value, text: `${text} (${formatNumber(count)})` }));
});
const group = computed(() => adm.groupsList.find(({ id }) => id === adm.usersFilter));

const gigabytes = (megabytes: number): string => formatNumber(megabytes / 1024, { maximumFractionDigits: 1 });
const rows = computed(() =>
  adm.pagedUsers.map((account) => {
    const holder = holderOfAccount(account.id);
    const { role = "user", groups = [] } = adm.accountForms[account.id] ?? {};
    const room = Number(adm.rightOf(holder, "disk"));
    const used = gigabytes(account.sandbox_used_mb);
    const share = room ? Math.min(1, account.sandbox_used_mb / room) : 0;
    return {
      account,
      name: account.username,
      initials: account.username.slice(0, 2).toUpperCase(),
      open: adm.openedAccount === account.id,
      role,
      roleText: t(ROLE_NAMES[role]),
      groups: adm.groupsList
        .filter(({ id }) => groups.includes(id))
        .map((g) => g.name)
        .join(", "),
      exceptions: adm.exceptionsOf(holder),
      share,
      disk: room
        ? t("admin:accounts.used", { used, room: gigabytes(room) })
        : `${used} ${t("admin:units.gigabyte")}`,
      last: formatRelativeTime(account.last_login_at) || t("admin:accounts.never"),
    };
  }),
);
const ariaSort = (by?: AccountOrder): "ascending" | "descending" | undefined => {
  const sort = adm.usersSort;
  if (!by || by !== sort.by) return undefined;
  return sort.dir > 0 ? "ascending" : "descending";
};
const chosen = computed(() => adm.chosenAccounts.length);

function fold(id: number): void {
  adm.openedAccount = adm.openedAccount === id ? null : id;
}
function join(id: number, member = true): void {
  adm.setMembership(adm.selectedAccounts, id, member);
}
</script>

<template>
  <div class="sv-page">
    <section class="adm-card sv-card">
      <div class="adm-rows">
        <div v-if="chosen" class="ac-tools" role="group" :aria-label="t('admin:accounts.bulk_actions')">
          <b>{{ t("admin:accounts.count", { count: chosen, n: formatNumber(chosen) }) }}</b>
          <SideMenu class="adm-btn adm-tool" :label="t('admin:accounts.add_to_group')">
            <template #button>
              <i class="ph ph-users-three" aria-hidden="true"></i>{{ t("admin:accounts.add_to_group") }}
            </template>
            <button
              v-for="g in adm.groupsList"
              :key="g.id"
              type="button"
              role="menuitem"
              class="adm-menu__item"
              @click="join(g.id)"
            >
              <span>{{ g.name }}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              class="adm-menu__item"
              @click="adm.startGroup(undefined, adm.selectedAccounts)"
            >
              <i class="ph ph-plus" aria-hidden="true"></i><span>{{ t("admin:accounts.new_group") }}</span>
            </button>
          </SideMenu>
          <button v-if="group" type="button" class="adm-btn adm-tool" @click="join(group.id, false)">
            {{ t("admin:accounts.leave_group", { name: group.name }) }}
          </button>
          <button type="button" class="adm-btn adm-tool" @click="adm.revokeAccess(adm.chosenAccounts)">
            <i class="ph ph-key" aria-hidden="true"></i>{{ t("admin:accounts.revoke_access.many") }}
          </button>
          <button
            type="button"
            class="adm-btn adm-btn--quiet adm-btn--danger-quiet"
            @click="adm.deleteAccounts(adm.chosenAccounts)"
          >
            <i class="ph ph-trash" aria-hidden="true"></i>{{ t("common:actions.delete") }}
          </button>
          <span class="ac-tools__end">
            <button type="button" class="adm-btn adm-btn--quiet" @click="adm.selectAllAccounts()">
              {{ t("admin:accounts.select_all") }}
            </button>
            <button type="button" class="adm-btn adm-btn--quiet" @click="adm.clearAccountSelection()">
              {{ t("admin:accounts.deselect") }}
            </button>
          </span>
        </div>
        <div v-else class="ac-tools">
          <ChoiceList
            v-model="adm.usersFilter"
            :options="filters"
            :aria-label="t('admin:accounts.filter_label')"
          />
          <template v-if="group">
            <button
              type="button"
              class="adm-btn adm-btn--icon"
              :title="t('admin:groups.edit')"
              :aria-label="t('admin:groups.edit')"
              @click="adm.startGroup(group)"
            >
              <i class="ph ph-pencil-simple" aria-hidden="true"></i>
            </button>
            <button
              type="button"
              class="adm-btn adm-btn--icon"
              :title="t('admin:groups.delete')"
              :aria-label="t('admin:groups.delete')"
              @click="adm.deleteGroup(group)"
            >
              <i class="ph ph-trash" aria-hidden="true"></i>
            </button>
          </template>
          <button type="button" class="adm-btn adm-btn--quiet" @click="adm.startGroup()">
            <i class="ph ph-plus" aria-hidden="true"></i>{{ t("admin:accounts.new_group") }}
          </button>
          <span class="ac-tools__end">
            <input
              v-model="adm.usersSearch"
              type="search"
              class="set-input"
              :placeholder="t('admin:accounts.search')"
              :aria-label="t('admin:accounts.search_label')"
            />
            <button type="button" class="adm-btn adm-btn--primary" @click="adm.startAccount()">
              <i class="ph ph-user-plus" aria-hidden="true"></i>{{ t("admin:setup.accounts.create") }}
            </button>
          </span>
        </div>

        <p v-if="!rows.length" class="adm-empty">{{ t("admin:accounts.empty_filtered") }}</p>
        <div v-else class="sv-scroll">
          <table class="sv-table ac-table">
            <thead>
              <tr>
                <th
                  v-for="c in COLUMNS"
                  :key="c.label"
                  scope="col"
                  :class="c.only"
                  :aria-sort="ariaSort(c.by)"
                >
                  <button
                    v-if="c.by"
                    type="button"
                    :title="c.title && t(c.title)"
                    @click="adm.sortUsers(c.by)"
                  >
                    {{ t(c.label) }}<i class="ph ph-caret-down" aria-hidden="true"></i>
                  </button>
                  <span v-else :title="c.title && t(c.title)">{{ t(c.label) }}</span>
                </th>
                <td></td>
              </tr>
            </thead>
            <tbody v-for="row in rows" :key="row.account.id" :data-open="row.open || undefined">
              <tr @click="fold(row.account.id)">
                <th scope="row">
                  <span class="ac-who">
                    <label class="ac-face" @click.stop>
                      <input
                        v-model="adm.selectedAccounts"
                        type="checkbox"
                        class="sr-only"
                        :value="row.account.id"
                        :aria-label="t('admin:accounts.select_of', { name: row.name })"
                      />
                      <img v-if="row.account.avatar" :src="`/avatars/${row.account.avatar}`" alt="" />
                      <span v-else aria-hidden="true">{{ row.initials }}</span>
                      <i class="ac-tick ph ph-check" aria-hidden="true"></i>
                    </label>
                    <button type="button" class="sv-name" :aria-expanded="row.open">{{ row.name }}</button>
                    <span v-if="adm.isMe(row.account)" class="adm-unit">{{ t("admin:accounts.you") }}</span>
                    <span
                      v-if="row.account.suspended_at"
                      class="adm-pill adm-pill--warn"
                      :title="adm.deactivationTitle(row.account)"
                      >{{ t("admin:accounts.disabled_pill") }}</span
                    >
                  </span>
                </th>
                <td :data-role="row.role">{{ row.roleText }}</td>
                <td class="ac-mid">
                  <span class="sv-value" :title="row.groups || undefined">{{ row.groups || "–" }}</span>
                </td>
                <td class="ac-mid">
                  <span v-for="x in row.exceptions" :key="x.right" class="adm-pill" :title="x.text">{{
                    x.text
                  }}</span>
                </td>
                <td class="ac-wide">
                  <span class="ac-disk" :data-full="row.share > NEARLY_FULL || undefined"
                    ><i :style="{ scale: `${row.share} 1` }"></i></span
                  >{{ row.disk }}
                </td>
                <td
                  class="ac-wide"
                  :title="row.account.last_login_at ? isoUtc(row.account.last_login_at) : undefined"
                >
                  {{ row.last }}
                </td>
                <td class="sv-table__acts"><i class="ph ph-caret-down" aria-hidden="true"></i></td>
              </tr>
              <tr v-if="row.open" class="sv-table__more">
                <td :colspan="COLUMNS.length + 1"><AccountDetail :account="row.account" /></td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-if="adm.usersPageCount > 1" class="sv-foot ac-pages">
          <button
            type="button"
            class="adm-btn adm-btn--icon"
            :disabled="adm.usersPage <= 1"
            :title="t('admin:accounts.previous_page')"
            :aria-label="t('admin:accounts.previous_page')"
            @click="adm.usersPage -= 1"
          >
            <i class="ph ph-caret-left" aria-hidden="true"></i>
          </button>
          <span>{{ adm.usersPage }} / {{ adm.usersPageCount }}</span>
          <button
            type="button"
            class="adm-btn adm-btn--icon"
            :disabled="adm.usersPage >= adm.usersPageCount"
            :title="t('admin:accounts.next_page')"
            :aria-label="t('admin:accounts.next_page')"
            @click="adm.usersPage += 1"
          >
            <i class="ph ph-caret-right" aria-hidden="true"></i>
          </button>
        </div>
      </div>
    </section>
  </div>
</template>
