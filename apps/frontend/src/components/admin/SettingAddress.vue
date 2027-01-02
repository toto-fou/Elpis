<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/SettingAddress.vue — setting that is the address of a service, tried once typed. -->
<script setup lang="ts">
import { useAdminDomain } from "../../features/admin/domain";
import type { Field } from "../../features/admin/settings";
import AddressInput from "./AddressInput.vue";

defineProps<{ id: string; field: Field }>();
const value = defineModel<string>({ required: true });
const adm = useAdminDomain();
</script>

<template>
  <AddressInput :id="id" v-model="value" :probe="adm.probes[field]" @test="adm.testOf(field)?.()" />
</template>
