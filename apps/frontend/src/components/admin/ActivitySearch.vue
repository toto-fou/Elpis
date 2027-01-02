<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ActivitySearch.vue — search and outcome above a list of the Activity pages. -->
<script setup lang="ts" generic="Id extends string">
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import ChoiceList from "./ChoiceList.vue";

defineProps<{ hint: string; outcomes: readonly { readonly id: Id; readonly text: TextKey }[] }>();
const search = defineModel<string>("search", { required: true });
const outcome = defineModel<Id>("outcome", { required: true });
</script>

<template>
  <div class="mt-tools">
    <label class="mt-search">
      <i class="ph ph-magnifying-glass" aria-hidden="true"></i>
      <input v-model="search" type="search" maxlength="100" :placeholder="hint" :aria-label="hint" />
    </label>
    <ChoiceList
      v-model="outcome"
      :aria-label="t('admin:runs.col.state')"
      :options="outcomes.map(({ id, text }) => ({ value: id, text: t(text) }))"
    />
    <slot></slot>
  </div>
</template>
