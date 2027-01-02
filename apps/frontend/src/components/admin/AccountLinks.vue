<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/AccountLinks.vue — source of single sign-on: the existing accounts it will take over at their first sign-in, and the way to add one. -->
<script setup lang="ts">
import type { CompteConsole } from "@elpis/contracts";
import { ref } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { shortDateTime } from "../../features/admin/timestamps";
import { t } from "../../platform/i18n";
import ConsoleRow from "./ConsoleRow.vue";

const adm = useAdminDomain();
const adding = ref(false);
function written({ username: name, is_admin: role }: CompteConsole): string {
  if (role === 1) return t("admin:sso.links.admin", { name });
  return role === 2 ? t("admin:sso.links.moderator", { name }) : name;
}
async function add(): Promise<void> {
  if (await adm.prelinkAdd()) adding.value = false;
}
</script>

<template>
  <ConsoleRow :label="t('admin:sso.links.label')" :hint="t('admin:sso.links.help')">
    <span
      v-for="link in adm.prelinks"
      :key="link.id"
      class="sv-tag"
      :title="t('admin:sso.links.until', { time: shortDateTime(link.expires_at) })"
    >
      <span
        >{{ link.username ?? t("admin:sso.attach.deleted_account") }} → {{ link.expected
        }}{{ link.waiver ? t("admin:sso.links.waived") : "" }}</span
      >
      <button
        type="button"
        :title="t('common:actions.remove')"
        :aria-label="t('admin:sso.links.remove', { name: link.username ?? link.expected })"
        :disabled="adm.prelinksBusy"
        @click="adm.prelinkDelete(link)"
      >
        <i class="ph ph-x" aria-hidden="true"></i>
      </button>
    </span>
    <button v-if="!adding" type="button" class="adm-btn adm-tool" @click="adding = true">
      <i class="ph ph-link" aria-hidden="true"></i>{{ t("admin:sso.links.add") }}
    </button>
    <template v-else>
      <select
        v-model.number="adm.prelinkForm.user_id"
        class="set-select"
        :aria-label="t('admin:sso.links.account')"
      >
        <option :value="0">{{ t("admin:sso.links.account") }}</option>
        <option v-for="account in adm.prelinkAccounts" :key="account.id" :value="account.id">
          {{ written(account) }}
        </option>
      </select>
      <input
        v-model="adm.prelinkForm.expected"
        type="text"
        class="set-input sv-code"
        maxlength="256"
        autocomplete="off"
        :placeholder="t('admin:sso.links.expected')"
        :aria-label="t('admin:sso.links.expected')"
        :title="t('admin:sso.links.expected_help')"
        @keydown.enter.prevent="add()"
      />
      <label
        class="sv-check"
        :title="t(adm.prelinkAdmin ? 'admin:sso.links.never_admin' : 'admin:sso.links.waiver_help')"
      >
        <input v-model="adm.prelinkForm.waiver" type="checkbox" :disabled="adm.prelinkAdmin" />
        {{ t("admin:sso.links.waiver") }}
      </label>
      <button
        type="button"
        class="adm-btn adm-tool"
        :disabled="adm.prelinksBusy || !adm.prelinkReady"
        @click="add()"
      >
        {{ t("admin:sso.attach.link") }}
      </button>
      <button type="button" class="adm-btn adm-btn--quiet" @click="adding = false">
        {{ t("common:actions.cancel") }}
      </button>
    </template>
    <p v-if="adm.prelinksError" class="sv-problem" role="alert">
      <i class="ph ph-warning" aria-hidden="true"></i>{{ adm.prelinksError }}
    </p>
  </ConsoleRow>
</template>
