<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ConsoleModals.vue — windows of the accounts, over any page: a new account, a group, a new password, a size of its own, the detaching from an identity provider. -->
<script setup lang="ts">
import { computed } from "vue";

import { ROLE_NAMES } from "../../features/admin/accounts";
import type { AccountWindow } from "../../features/admin/accounts";
import { useAdminDomain } from "../../features/admin/domain";
import { t } from "../../platform/i18n";
import ChoiceList from "./ChoiceList.vue";
import FormWindow from "./FormWindow.vue";
import GroupMenu from "./GroupMenu.vue";

const ROLES = (["user", "moderator", "admin"] as const).map((value) => ({
  value,
  text: t(ROLE_NAMES[value]),
}));

const adm = useAdminDomain();
const asked = <K extends AccountWindow["kind"]>(kind: K) =>
  computed(() => {
    const open = adm.accountWindow;
    return open?.kind === kind ? (open as Extract<AccountWindow, { kind: K }>) : null;
  });
const account = asked("account");
const password = asked("password");
const group = asked("group");
const size = asked("size");
const ready = computed(() => !adm.windowBusy);
const provided = computed(() => (group.value?.id ? adm.providerGroups(group.value.id) : []));
const close = (): void => {
  adm.accountWindow = null;
};

async function openSignOn(): Promise<void> {
  close();
  await adm.goAdminPage("oidc");
}
</script>

<template>
  <FormWindow
    :open="!!account"
    :title="t('admin:accounts.modals.new_user.title')"
    :action="t('common:actions.create')"
    :ready="ready && !!account?.username.trim() && !!account.password"
    @close="close()"
    @send="adm.submitWindow()"
  >
    <template v-if="account">
      <label>
        <span>{{ t("admin:accounts.modals.new_user.username") }}</span>
        <input v-model="account.username" type="text" class="set-input" spellcheck="false" />
      </label>
      <label>
        <span>{{ t("admin:accounts.modals.temp_password") }}</span>
        <input v-model="account.password" type="text" class="set-input sv-code" spellcheck="false" />
      </label>
      <label>
        <span>{{ t("admin:accounts.col.role") }}</span>
        <ChoiceList v-model="account.role" :options="ROLES" />
      </label>
      <div v-if="adm.groupsList.length">
        <span>{{ t("admin:accounts.col.groups") }}</span>
        <GroupMenu v-model="account.groups" />
      </div>
    </template>
  </FormWindow>

  <FormWindow
    :open="!!password"
    :title="t('admin:accounts.modals.reset.title', { name: password?.username ?? '' })"
    :action="t('admin:accounts.modals.reset.apply')"
    :ready="ready && !!password?.password"
    @close="close()"
    @send="adm.submitWindow()"
  >
    <label v-if="password">
      <span>{{ t("admin:accounts.modals.temp_password") }}</span>
      <input v-model="password.password" type="text" class="set-input sv-code" spellcheck="false" />
    </label>
  </FormWindow>

  <FormWindow
    :open="!!group"
    :title="t(group?.id ? 'admin:groups.edit' : 'admin:groups.create')"
    :action="t(group?.id ? 'common:actions.save' : 'common:actions.create')"
    :ready="ready && !!group?.name.trim()"
    @close="close()"
    @send="adm.submitWindow()"
  >
    <template v-if="group">
      <label>
        <span>{{ t("admin:groups.name") }}</span>
        <input v-model="group.name" type="text" class="set-input" />
      </label>
      <label>
        <span>{{ t("admin:groups.description") }}</span>
        <input v-model="group.description" type="text" class="set-input" />
      </label>
      <div v-if="group.id && adm.authState?.providers.length">
        <span>{{ t("admin:groups.sso") }}</span>
        <p :title="t('admin:groups.sso_help')">
          <code v-for="name in provided" :key="name">{{ name }}</code>
          <button type="button" class="adm-link" @click="openSignOn()">
            {{ t(provided.length ? "common:actions.edit" : "admin:groups.link") }}
          </button>
        </p>
      </div>
    </template>
  </FormWindow>

  <FormWindow
    :open="!!size"
    :title="t('admin:accounts.modals.size.title', { name: size ? adm.holderName(size.holder) : '' })"
    :hint="t('admin:accounts.modals.size.hint')"
    :action="t('common:actions.validate')"
    :ready="ready && Number(size?.size) > 0"
    @close="close()"
    @send="adm.submitWindow()"
  >
    <label v-if="size">
      <span>{{ t("admin:accounts.modals.size.label") }}</span>
      <input v-model.number="size.size" type="number" class="set-input" min="0.1" max="10240" step="any" />
    </label>
  </FormWindow>

  <FormWindow
    :open="!!adm.detachTarget"
    :title="t('admin:accounts.modals.detach.title', { name: adm.detachTarget?.username ?? '' })"
    :hint="t('admin:accounts.modals.detach.hint')"
    :action="t('admin:accounts.modals.detach.confirm')"
    :ready="!adm.detachBusy && !!adm.detachPassword"
    :refusal="adm.detachError"
    @close="adm.detachClose()"
    @send="adm.detachConfirm()"
  >
    <label>
      <span>{{ t("admin:accounts.modals.temp_password") }}</span>
      <input v-model="adm.detachPassword" type="text" class="set-input sv-code" spellcheck="false" />
    </label>
  </FormWindow>
</template>
