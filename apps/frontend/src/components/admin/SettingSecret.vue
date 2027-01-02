<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/SettingSecret.vue — setting that is a key kept by the server. -->
<script setup lang="ts">
import { useAdminDomain } from "../../features/admin/domain";
import type { Field } from "../../features/admin/settings";
import SecretInput from "./SecretInput.vue";

defineProps<{ id: string; field: Field }>();
const adm = useAdminDomain();
</script>

<template>
  <SecretInput :id="id" :secret="adm.secretOf(field)" @write="adm.writeSecret(field, $event)" />
</template>
