<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/PasswordPolicyPage.vue — Users › Passwords. -->
<script setup lang="ts">
import PasswordRule from "./PasswordRule.vue";
import ServicePage from "./ServicePage.vue";
</script>

<template>
  <ServicePage>
    <template #first><PasswordRule /></template>
  </ServicePage>
</template>
