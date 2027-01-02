<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/PromptRow.vue — a text sent to the model: its name, what it is for, and its editor once opened. -->
<script setup lang="ts">
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { t } from "../../platform/i18n";
import FoldRow from "./FoldRow.vue";

const props = defineProps<{ category: string; name: string; role: string; modified: boolean }>();
const adm = useAdminDomain();
const text = computed(() => adm.promptTexts[props.category]);
</script>

<template>
  <FoldRow
    group="prompts"
    :data-field="`prompts:${category}`"
    @update:open="(open) => open && adm.showPrompt(category)"
  >
    <template #head>
      <b
        >{{ name }}<span v-if="modified" class="adm-pill">{{ t("admin:prompts.modified") }}</span></b
      >
      <span class="sv-about">{{ role }}</span>
    </template>
    <div v-if="text === undefined" class="adm-skeleton h-40 w-full" aria-busy="true"></div>
    <template v-else>
      <textarea
        v-model="adm.promptTexts[category]"
        class="set-textarea sv-text custom-scrollbar"
        rows="16"
        spellcheck="false"
        :aria-label="name"
      ></textarea>
      <div class="sv-foot">
        <code class="adm-unit">{{ `${category}.md` }}</code>
        <span class="adm-unit">{{ t("admin:prompts.length", { count: text.length }) }}</span>
        <button
          v-if="modified"
          type="button"
          class="adm-btn adm-btn--quiet sv-foot__end"
          @click="adm.restorePrompt(category)"
        >
          <i class="ph ph-arrow-counter-clockwise" aria-hidden="true"></i>{{ t("admin:prompts.restore") }}
        </button>
      </div>
    </template>
  </FoldRow>
</template>
