<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/CopyText.vue — address, path or command as it is written, and its copy; or a button that copies a text not shown. -->
<script setup lang="ts">
import { useAdminDomain } from "../../features/admin/domain";
import { t } from "../../platform/i18n";
import { copyText } from "../../utils/clipboard";

const props = defineProps<{ text: string; label?: string }>();
const adm = useAdminDomain();
async function copy(): Promise<void> {
  if (await copyText(props.text)) adm.notify(t("admin:copy.done"), "success");
  else adm.notify(t("admin:copy.failed"), "error");
}
</script>

<template>
  <button v-if="label" type="button" class="adm-btn adm-tool" @click="copy()">
    <i class="ph ph-copy" aria-hidden="true"></i>{{ label }}
  </button>
  <span v-else class="sv-copy">
    <code>{{ text }}</code>
    <button
      type="button"
      class="adm-btn adm-btn--icon"
      :title="t('admin:copy.copy')"
      :aria-label="t('admin:copy.copy_text', { text })"
      @click="copy()"
    >
      <i class="ph ph-copy" aria-hidden="true"></i>
    </button>
  </span>
</template>
