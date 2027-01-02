<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/AccountDetail.vue — an account unfolded under its row: its role, its groups, the rights it has for itself, its files, its tokens, and what is done to it at once. -->
<script setup lang="ts">
import type { CompteConsole, Right } from "@elpis/contracts";
import { RIGHTS } from "@elpis/contracts";
import { computed, nextTick, ref } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { holderOfAccount } from "../../features/admin/rights";
import { RIGHT_SHOWN } from "../../features/admin/settings";
import { formatNumber } from "../../platform/format";
import { t } from "../../platform/i18n";
import { focusFirst } from "../../utils/menu-keyboard";
import ChoiceList from "./ChoiceList.vue";
import ConsoleRow from "./ConsoleRow.vue";
import CopyText from "./CopyText.vue";
import GroupMenu from "./GroupMenu.vue";
import RightOptions from "./RightOptions.vue";
import SideMenu from "./SideMenu.vue";

const props = defineProps<{ account: CompteConsole }>();
const adm = useAdminDomain();
const holder = computed(() => holderOfAccount(props.account.id));
const form = computed(() => adm.accountForms[props.account.id]!);

// ── Rights of its own ───────────────────────────────────────────────────────
/** An administrator already has every right: only what its sandbox is given can differ. */
const others = computed(() =>
  RIGHTS.filter(
    (right) =>
      adm.ruleOf(holder.value, right) === undefined &&
      (form.value.role !== "admin" || right === "network" || right === "disk"),
  ).map((right) => ({
    right,
    ...RIGHT_SHOWN[right],
    value: adm.rightSaid(right, adm.rightOf(holder.value, right)),
    origin: adm.originOf(holder.value, right),
  })),
);
/** Right being added, whose values have taken the place of the list. */
const added = ref<Right>();
async function pick(right: Right, e: MouseEvent): Promise<void> {
  const menu = (e.currentTarget as HTMLElement).closest<HTMLElement>('[role="menu"]');
  // Its entry goes: the focus stays in the menu.
  menu?.focus();
  added.value = right;
  await nextTick();
  focusFirst(menu);
}

// ── Sign-in and tokens ──────────────────────────────────────────────────────
const source = computed(() => {
  const { identity } = props.account;
  const providers = adm.authState?.providers ?? [];
  if (!identity) return providers.length ? t("admin:accounts.connection.local") : "";
  const label = providers.find(({ id }) => id === identity.provider_id)?.label ?? identity.provider_id;
  return [label, identity.ext_username].filter(Boolean).join(" · ");
});
const access = computed(() => {
  const read = adm.accountAccess;
  if (!read) return null;
  const { tokens, grants } = read;
  const counted = [
    tokens.length &&
      t("admin:accounts.tokens_count", { count: tokens.length, n: formatNumber(tokens.length) }),
    grants.length &&
      t("admin:accounts.grants_count", { count: grants.length, n: formatNumber(grants.length) }),
  ].filter(Boolean);
  return {
    some: counted.length > 0,
    text: counted.join(", ") || t("admin:settings.none"),
    names: [...tokens.map(({ name }) => name), ...grants.map((g) => g.client_name)]
      .filter(Boolean)
      .join("\n"),
  };
});
</script>

<template>
  <div class="ac-detail">
    <ConsoleRow
      :label="t('admin:accounts.col.role')"
      :for="`account-${account.id}-role`"
      :data-field="`accounts:${account.id}.role`"
    >
      <ChoiceList
        :id="`account-${account.id}-role`"
        v-model="form.role"
        :options="adm.roleChoices(account)"
      />
      <span v-if="account.role_managed" class="adm-unit" :title="t('admin:accounts.role_managed_title')">{{
        t("admin:accounts.role_managed")
      }}</span>
    </ConsoleRow>
    <ConsoleRow :label="t('admin:accounts.col.groups')" :data-field="`accounts:${account.id}.groups`">
      <GroupMenu v-model="form.groups" />
      <button type="button" class="adm-btn adm-btn--quiet" @click="adm.startGroup(undefined, [account.id])">
        <i class="ph ph-plus" aria-hidden="true"></i>{{ t("admin:accounts.new_group") }}
      </button>
    </ConsoleRow>
    <ConsoleRow :label="t('admin:rights.own')" :hint="t('admin:rights.own_help')">
      <span
        v-for="x in adm.exceptionsOf(holder)"
        :key="x.right"
        class="sv-tag"
        :data-field="`rights:${holder}.${x.right}`"
      >
        <SideMenu class="ac-own" :label="x.name" :title="x.text">
          <template #button>{{ x.text }}</template>
          <RightOptions :holder="holder" :right="x.right" />
        </SideMenu>
        <button
          type="button"
          :aria-label="t('admin:rights.drop', { right: x.name })"
          :title="t('common:actions.remove')"
          @click="adm.setRule(holder, x.right, undefined)"
        >
          <i class="ph ph-x" aria-hidden="true"></i>
        </button>
      </span>
      <SideMenu
        v-if="others.length"
        class="adm-btn adm-btn--quiet"
        :label="t('admin:rights.own')"
        @closed="added = undefined"
      >
        <template #button>
          <i class="ph ph-plus" aria-hidden="true"></i>{{ t("common:actions.add") }}
        </template>
        <RightOptions v-if="added" :holder="holder" :right="added" />
        <template v-else>
          <button
            v-for="o in others"
            :key="o.right"
            type="button"
            role="menuitem"
            aria-haspopup="menu"
            class="adm-menu__item"
            :title="t('admin:rights.from', { origin: o.origin })"
            @click="pick(o.right, $event)"
          >
            <i class="ph" :class="o.icon" aria-hidden="true"></i><span>{{ t(o.label) }}</span
            ><small>{{ o.value }}</small>
          </button>
        </template>
      </SideMenu>
    </ConsoleRow>
    <ConsoleRow :label="t('admin:accounts.folder')" :hint="t('admin:accounts.folder_help')">
      <CopyText :text="account.sandbox_dir" />
    </ConsoleRow>
    <ConsoleRow :label="t('admin:accounts.tokens')" :hint="t('admin:accounts.tokens_title')">
      <template v-if="access">
        <span class="sv-value" :title="access.names || undefined">{{ access.text }}</span>
        <button
          v-if="access.some"
          type="button"
          class="adm-btn adm-btn--quiet"
          @click="adm.revokeAccess([account])"
        >
          {{ t("admin:accounts.revoke_all") }}
        </button>
      </template>
    </ConsoleRow>
    <ConsoleRow v-if="source" :label="t('admin:accounts.provider')">
      <span class="sv-value">{{ source }}</span>
      <button
        v-if="account.identity && !adm.isMe(account)"
        type="button"
        class="adm-btn adm-btn--quiet"
        :title="t('admin:accounts.detach_title', { name: account.username })"
        @click="adm.detachOpen(account)"
      >
        {{ t("admin:accounts.modals.detach.confirm") }}
      </button>
    </ConsoleRow>
    <ConsoleRow :label="t('admin:accounts.col.account')">
      <button
        v-if="account.has_local_password"
        type="button"
        class="adm-btn adm-tool"
        @click="adm.startPassword(account)"
      >
        <i class="ph ph-key" aria-hidden="true"></i>{{ t("admin:accounts.new_password") }}
      </button>
      <template v-if="!adm.isMe(account)">
        <button
          type="button"
          class="adm-btn adm-tool"
          @click="adm.setSuspended(account, !account.suspended_at)"
        >
          {{ t(account.suspended_at ? "admin:accounts.unsuspend_action" : "admin:accounts.suspend_action") }}
        </button>
        <button
          type="button"
          class="adm-btn adm-btn--quiet adm-btn--danger-quiet"
          @click="adm.deleteAccounts([account])"
        >
          <i class="ph ph-trash" aria-hidden="true"></i>{{ t("common:actions.delete") }}
        </button>
      </template>
    </ConsoleRow>
  </div>
</template>
