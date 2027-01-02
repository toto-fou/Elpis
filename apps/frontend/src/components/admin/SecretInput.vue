<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/SecretInput.vue — key kept by the server: never shown, replaced or erased by the next save. -->
<script setup lang="ts">
import { computed } from "vue";

import type { Secret } from "../../features/admin/state";
import { t } from "../../platform/i18n";

/** `needed`: the service does not work without it. */
const props = defineProps<{ id: string; secret: Secret; needed?: boolean }>();
/** What replaces the key: `""` erases it, `null` leaves it. */
const emit = defineEmits<{ write: [draft: string | null] }>();
const placeholder = computed(() => {
  const { saved, stale, draft } = props.secret;
  if (!saved) return props.needed ? "" : t("admin:settings.optional");
  if (draft === "") return t("admin:secret.erased");
  return stale ? t("admin:secret.stale") : t("admin:secret.saved");
});
</script>

<template>
  <input
    :id="id"
    type="password"
    class="set-input sv-medium sv-code"
    :value="secret.draft ?? ''"
    :placeholder="placeholder"
    autocomplete="new-password"
    spellcheck="false"
    @input="emit('write', ($event.target as HTMLInputElement).value || null)"
  />
  <button
    v-if="secret.saved && !secret.lasting"
    type="button"
    class="adm-btn adm-btn--icon"
    :title="secret.draft === null ? t('admin:secret.erase') : t('admin:secret.keep')"
    :aria-label="secret.draft === null ? t('admin:secret.erase') : t('admin:secret.keep')"
    @click="emit('write', secret.draft === null ? '' : null)"
  >
    <i
      class="ph"
      :class="secret.draft === null ? 'ph-trash' : 'ph-arrow-counter-clockwise'"
      aria-hidden="true"
    ></i>
  </button>
</template>
