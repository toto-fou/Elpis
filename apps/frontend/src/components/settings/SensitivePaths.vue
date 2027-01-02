<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/SensitivePaths.vue — files and folders held as sensitive, unfolded under their rule: a row leaves after a second press on the same button, the default list comes back in one. -->
<script setup lang="ts">
import { ref } from "vue";

import { KIND_PLACEHOLDERS } from "../../features/settings/approval-rules";
import { useSettingsDomain } from "../../features/settings/domain";
import { usePressTwice } from "../../features/settings/press-twice";
import { t } from "../../platform/i18n";

defineProps<{ open: boolean }>();
const rg = useSettingsDomain();
const added = ref("");
const { armed, press } = usePressTwice();

function add(): void {
  if (added.value.trim() !== "") rg.addSensitivePath(added.value.trim());
  added.value = "";
}
</script>

<template>
  <div class="elpis-approval-fold" :class="{ 'is-closed': !open }" :inert="!open" data-approval-sensitive>
    <div>
      <div class="elpis-approval-paths">
        <div v-for="path in rg.sensitivePaths()" :key="path" class="elpis-approval-path">
          <span class="font-mono truncate" :title="path">{{ path }}</span>
          <button
            type="button"
            class="adm-btn adm-btn--sm"
            :class="armed === path ? 'adm-btn--danger bg-red-50' : 'adm-btn--quiet'"
            :aria-label="armed === path ? undefined : t('settings:approvals.own.remove_of', { rule: path })"
            @click="press(path, () => rg.removeSensitivePath(path))"
          >
            {{ armed === path ? t("common:actions.confirm") : t("common:actions.remove") }}
          </button>
        </div>
      </div>
      <form class="flex items-center gap-2 px-3.5 pb-3" @submit.prevent="add">
        <input
          v-model="added"
          class="set-input font-mono flex-1"
          maxlength="200"
          spellcheck="false"
          :placeholder="t(KIND_PLACEHOLDERS.path)"
          :aria-label="t('settings:approvals.sensitive.add_label')"
        />
        <button type="submit" class="adm-btn adm-btn--sm" :disabled="added.trim() === ''">
          {{ t("common:actions.add") }}
        </button>
        <button
          type="button"
          class="adm-btn adm-btn--sm adm-btn--quiet"
          :disabled="rg.sensitivePathsAreDefault()"
          @click="rg.restoreSensitivePaths()"
        >
          {{ t("settings:approvals.sensitive.restore") }}
        </button>
      </form>
    </div>
  </div>
</template>
