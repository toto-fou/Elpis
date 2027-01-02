<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/SsoPage.vue — Users › SSO: what it lacks to work, its sources, the address people sign in at, and who keeps a local password. -->
<script setup lang="ts">
import type { FournisseurAuth } from "@elpis/contracts";
import { computed, watchEffect } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { sourceStatus } from "../../features/admin/identity";
import { t } from "../../platform/i18n";
import AlertList from "./AlertList.vue";
import type { Alert } from "./AlertList.vue";
import ChoiceList from "./ChoiceList.vue";
import ConsoleRow from "./ConsoleRow.vue";
import FoldRow from "./FoldRow.vue";
import ServicePage from "./ServicePage.vue";
import SsoSource from "./SsoSource.vue";
import StatusText from "./StatusText.vue";

const adm = useAdminDomain();
const state = computed(() => adm.authState);
/** The sources, then the one being added: saved, it stays in its place. */
const sources = computed<(FournisseurAuth | null)[]>(() => [
  ...(state.value?.providers ?? []),
  ...(adm.authAdding ? [null] : []),
]);
const full = computed(
  () => !!state.value && state.value.providers.length >= state.value.bounds.providers_max,
);
const edited = (source: FournisseurAuth | null): boolean =>
  !!adm.authForm && (source ? source.id === adm.authProvider?.id : adm.authForm.isNew);

const alerts = computed<Alert[]>(() => {
  if (!state.value) return [];
  const { prerequisites, invalid_providers: unreadable } = state.value;
  const found: Alert[] = [];
  if (!prerequisites.cookie_secure)
    found.push({
      id: "https",
      level: "warn",
      title: t("admin:sso.needs.https"),
      detail: t("admin:sso.needs.https_detail"),
      action: t("admin:sso.needs.https_action"),
      run: () => adm.goAdminPage("https"),
    });
  if (!prerequisites.local_admins)
    found.push({
      id: "local-admin",
      level: "warn",
      title: t("admin:sso.needs.local_admin"),
      detail: t("admin:sso.needs.local_admin_detail"),
      action: t("admin:nav.pages.accounts.label"),
      run: () => adm.goAdminPage("accounts"),
    });
  for (const [i, { id, label }] of unreadable.entries())
    found.push({
      id: `unreadable-${i}`,
      level: "warn",
      title: label ?? id ?? t("admin:sso.page.unreadable_source"),
      detail: t(id === null ? "admin:sso.page.invalid_ask_admin" : "admin:sso.page.invalid_settings"),
      ...(id === null
        ? {}
        : { action: t("common:actions.delete"), busy: adm.authBusy, run: () => adm.authDelete(id) }),
    });
  return found;
});
const local = computed(() => [
  { value: "all" as const, text: t("admin:settings.everyone") },
  { value: "admins" as const, text: t("admin:settings.admins"), locked: adm.authModeAdminsReason },
]);

// Nothing set up yet: the form of the first source is there at once.
watchEffect(() => {
  if (state.value && !state.value.providers.length && !adm.authForm) void adm.authShow("");
});
</script>

<template>
  <ServicePage v-if="state">
    <template v-if="alerts.length" #banner><AlertList :alerts="alerts" /></template>
    <template #first>
      <div class="sv-list">
        <FoldRow
          v-for="(source, i) in sources"
          :key="i"
          group="sso-sources"
          :open="adm.authShown === (source?.id ?? '')"
          @update:open="adm.authShow($event ? (source?.id ?? '') : null)"
        >
          <template #head>
            <b>{{ source?.label ?? t("admin:sso.editor.title_new") }}</b>
            <code>{{ source?.issuer }}</code>
            <StatusText v-if="source" :status="sourceStatus(state, source)" />
            <span v-else></span>
          </template>
          <SsoSource v-if="edited(source)" />
        </FoldRow>
      </div>
      <div v-if="state.providers.length" class="sv-foot">
        <button
          type="button"
          class="adm-btn adm-tool"
          :disabled="full"
          :title="full ? t('admin:sso.page.max_sources', { count: state.bounds.providers_max }) : undefined"
          @click="adm.authShow('')"
        >
          <i class="ph ph-plus" aria-hidden="true"></i>{{ t("admin:sso.page.add") }}
        </button>
      </div>
    </template>
    <template #last>
      <ConsoleRow
        :label="t('admin:sso.page.base_url')"
        :hint="t('admin:sso.page.base_url_help')"
        for="sso-address"
      >
        <input
          id="sso-address"
          v-model="adm.authUrl"
          type="text"
          inputmode="url"
          class="set-input sv-medium sv-code"
          :placeholder="t('admin:sso.page.base_url_example')"
          :disabled="!!adm.authUrlFrozen"
          :title="adm.authUrlFrozen || undefined"
          spellcheck="false"
          autocomplete="off"
        />
        <p v-if="adm.authUrlError" class="sv-problem" role="alert">
          <i class="ph ph-warning" aria-hidden="true"></i>{{ adm.authUrlError }}
        </p>
      </ConsoleRow>
      <ConsoleRow
        for="sso-local"
        :label="t('admin:sso.page.local_password')"
        :hint="t('admin:sso.page.local_password_help')"
      >
        <ChoiceList id="sso-local" v-model="adm.authMode" :options="local" />
        <p v-if="adm.authModeError || adm.authModeHelp" class="sv-problem" role="alert">
          <i class="ph ph-warning" aria-hidden="true"></i>{{ adm.authModeError || adm.authModeHelp }}
        </p>
      </ConsoleRow>
    </template>
  </ServicePage>
</template>
