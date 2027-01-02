<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/RemoteDestination.vue — rows of the server the backups are sent to: its address and its test, then the key or the password it asks for. -->
<script setup lang="ts">
import { useAdminDomain } from "../../features/admin/domain";
import { t } from "../../platform/i18n";
import AddressInput from "./AddressInput.vue";
import ConsoleRow from "./ConsoleRow.vue";
import SecretInput from "./SecretInput.vue";

const adm = useAdminDomain();
</script>

<template>
  <ConsoleRow
    :label="t('admin:data.remote.destination')"
    :hint="t('admin:backup.address_help')"
    for="remote-address"
  >
    <AddressInput
      id="remote-address"
      v-model="adm.remoteForm.address"
      :probe="adm.remoteProbe"
      :placeholder="t('admin:backup.address_example')"
      :asked="adm.remoteEntry === 'password'"
      @test="adm.testRemote()"
    />
  </ConsoleRow>
  <ConsoleRow
    v-if="adm.remoteEntry === 'key'"
    :label="t('admin:data.remote.private_key')"
    :hint="t('admin:data.remote.key_hint')"
  >
    <span class="adm-unit">{{
      adm.remoteKeySaved ? adm.remoteKeyPrint || t("admin:backup.key_saved") : t("admin:backup.no_key")
    }}</span>
    <span class="adm-btn adm-tool sv-file">
      <i class="ph ph-key" aria-hidden="true"></i
      >{{ adm.remoteKeySaved ? t("admin:backup.replace") : t("admin:data.remote.upload_key") }}
      <input
        type="file"
        :aria-label="t('admin:data.remote.upload_key')"
        :disabled="adm.remoteBusy"
        @change="adm.uploadRemoteKey"
      />
    </span>
  </ConsoleRow>
  <ConsoleRow
    v-else-if="adm.remoteEntry === 'password'"
    :label="t('admin:data.remote.password_label')"
    :hint="t('admin:data.remote.password_hint')"
    for="remote-password"
  >
    <SecretInput id="remote-password" :secret="adm.remotePassword" needed @write="adm.writeRemotePassword" />
  </ConsoleRow>
</template>
