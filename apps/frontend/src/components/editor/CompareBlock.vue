<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/editor/CompareBlock.vue — "Compare with" block of the More and Versions menus of the skin-linked editor: save, last commit, original. -->
<script setup lang="ts">
import DropdownRow from "./DropdownRow.vue";
import { useEditorDomain } from "../../features/editor/domain";
import { t } from "../../platform/i18n";

const ed = useEditorDomain();
const compare = (base: string): boolean => ed.isDiffView && ed.diffBase === base;
</script>

<template>
  <div class="ed2-menu__titre">{{ t("editor:compare.title") }}</div>
  <DropdownRow icon="ph-floppy-disk" :checked="compare('saved')" @click="ed.toggleDiffMode('saved')">
    {{ t("editor:compare.saved") }}
  </DropdownRow>
  <DropdownRow
    v-if="ed.activeInRepo"
    icon="ph-git-commit"
    :checked="compare('head')"
    @click="ed.toggleDiffMode('head')"
  >
    {{ t("editor:compare.head") }}
  </DropdownRow>
  <DropdownRow icon="ph-flag" :checked="compare('history')" @click="ed.toggleOriginalDiff()">
    {{ t("editor:compare.original") }}
  </DropdownRow>
</template>
