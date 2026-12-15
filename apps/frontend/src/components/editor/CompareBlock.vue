<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/editor/CompareBlock.vue — "Compare with" block of the More and Versions menus of the skin-linked editor: save, last commit, original. -->
<script setup lang="ts">
import { useEditorDomain } from "../../features/editor/domain";
import { t } from "../../platform/i18n";

const ed = useEditorDomain();
const compare = (base: string): boolean => ed.isDiffView && ed.diffBase === base;
</script>

<template>
  <div class="ed2-menu__titre">{{ t("editor:compare.title") }}</div>
  <button
    role="menuitemcheckbox"
    class="ed2-menu__item"
    :aria-checked="compare('saved') ? 'true' : 'false'"
    @click="ed.toggleDiffMode('saved')"
  >
    <i class="ph ph-floppy-disk" aria-hidden="true"></i
    ><span class="ed2-menu__libelle">{{ t("editor:compare.saved") }}</span>
    <i v-if="compare('saved')" class="ph ph-check" aria-hidden="true"></i>
  </button>
  <button
    v-if="ed.activeInRepo"
    role="menuitemcheckbox"
    class="ed2-menu__item"
    :aria-checked="compare('head') ? 'true' : 'false'"
    @click="ed.toggleDiffMode('head')"
  >
    <i class="ph ph-git-commit" aria-hidden="true"></i
    ><span class="ed2-menu__libelle">{{ t("editor:compare.head") }}</span>
    <i v-if="compare('head')" class="ph ph-check" aria-hidden="true"></i>
  </button>
  <button
    role="menuitemcheckbox"
    class="ed2-menu__item"
    :aria-checked="compare('history') ? 'true' : 'false'"
    @click="ed.toggleOriginalDiff()"
  >
    <i class="ph ph-flag" aria-hidden="true"></i
    ><span class="ed2-menu__libelle">{{ t("editor:compare.original") }}</span>
    <i v-if="compare('history')" class="ph ph-check" aria-hidden="true"></i>
  </button>
</template>
