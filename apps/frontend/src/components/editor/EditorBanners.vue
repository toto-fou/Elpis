<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/editor/EditorBanners.vue — breadcrumb of the active file and protection banner (AI proposal, backup copy, encoding, disk conflict). -->
<script setup lang="ts">
import { computed } from "vue";

import VersionsMenu from "./VersionsMenu.vue";
import { useEditorDomain } from "../../features/editor/domain";
import { t } from "../../platform/i18n";

const ed = useEditorDomain();
const skinned = computed(() => ed.editorUi === "skin");
</script>

<template>
  <div
    v-if="ed.editorMode === 'code' && ed.breadcrumbSegments.length"
    :class="skinned ? 'elpis-ed-fil' : ''"
    :style="skinned ? undefined : 'display: contents'"
  >
    <nav
      :aria-label="t('editor:banners.breadcrumb')"
      class="h-6 shrink-0 bg-[#1e1e1e] border-b border-black/20 flex items-center px-2 overflow-x-auto no-scrollbar text-[11px] text-slate-500 font-mono"
    >
      <template v-for="(seg, i) in ed.breadcrumbSegments" :key="seg.prefix">
        <i v-if="i > 0" class="ph ph-caret-right text-[8px] text-slate-600 mx-0.5 shrink-0"></i>
        <button
          v-if="!seg.isLast"
          class="shrink-0 hover:text-slate-200 transition-colors px-0.5 rounded"
          @click="ed.revealFolderInTree(seg.prefix)"
        >
          {{ seg.name }}
        </button>
        <button
          v-else
          :title="t('editor:banners.reveal')"
          class="shrink-0 text-slate-300 hover:text-white transition-colors px-0.5 rounded"
          @click="ed.revealActiveInTree()"
        >
          {{ seg.name }}
        </button>
      </template>
    </nav>
    <VersionsMenu v-if="skinned" />
  </div>
  <div
    v-if="ed.editorMode === 'code' && (ed.aiProposal || ed.activeBanner)"
    role="status"
    class="elpis-editor-banner shrink-0"
    :class="ed.aiProposal ? 'elpis-editor-banner--ai' : ''"
  >
    <template v-if="ed.aiProposal">
      <i class="ph ph-sparkle text-sm shrink-0"></i>
      <span class="truncate flex-1" :title="t('editor:banners.ai_title', { label: ed.aiProposal.label })">{{
        t("editor:banners.ai_text", { label: ed.aiProposal.label })
      }}</span>
      <button class="elpis-banner-btn" @click="ed.rejectAiProposal()">
        {{ t("editor:banners.reject") }}
      </button>
      <button class="elpis-banner-btn elpis-banner-btn--primary" @click="ed.acceptAiProposal()">
        {{ t("editor:banners.accept") }}
      </button>
    </template>
    <template v-else-if="ed.activeBanner?.kind === 'stash'">
      <i class="ph ph-lifebuoy text-sm shrink-0"></i>
      <span class="truncate flex-1" :title="t('editor:banners.stash_title')">{{
        t("editor:banners.stash_text")
      }}</span>
      <button class="elpis-banner-btn" @click="ed.stashCompare()">{{ t("editor:banners.compare") }}</button>
      <button class="elpis-banner-btn elpis-banner-btn--primary" @click="ed.stashRestore()">
        {{ t("editor:banners.restore") }}
      </button>
      <button
        class="elpis-banner-x"
        :title="t('editor:banners.keep_assistant')"
        :aria-label="t('common:actions.close')"
        @click="ed.stashDismiss()"
      >
        <i class="ph ph-x"></i>
      </button>
    </template>
    <template v-else-if="ed.activeBanner?.kind === 'encoding'">
      <i class="ph ph-text-aa text-sm shrink-0"></i>
      <span class="truncate flex-1" :title="t('editor:banners.encoding_title')">{{
        t("editor:banners.encoding_text")
      }}</span>
    </template>
    <template v-else>
      <i class="ph ph-warning text-sm shrink-0"></i>
      <span
        class="truncate flex-1"
        :title="
          ed.activeBanner?.kind === 'missing'
            ? t('editor:banners.missing_title')
            : t('editor:banners.changed_title')
        "
        >{{
          ed.activeBanner?.kind === "missing" ? t("editor:banners.missing") : t("editor:banners.changed")
        }}</span
      >
      <button
        v-if="ed.activeBanner?.kind !== 'missing'"
        class="elpis-banner-btn"
        @click="ed.conflictCompare()"
      >
        {{ t("editor:banners.compare") }}
      </button>
      <button
        v-if="ed.activeBanner?.kind !== 'missing'"
        class="elpis-banner-btn"
        @click="ed.conflictReload()"
      >
        {{ t("common:actions.reload") }}
      </button>
      <button class="elpis-banner-btn elpis-banner-btn--primary" @click="ed.conflictOverwrite()">
        {{
          ed.activeBanner?.kind === "missing" ? t("editor:banners.recreate") : t("editor:banners.overwrite")
        }}
      </button>
      <button
        class="elpis-banner-x"
        :title="t('editor:banners.hide')"
        :aria-label="t('common:actions.close')"
        @click="ed.conflictDismiss()"
      >
        <i class="ph ph-x"></i>
      </button>
    </template>
  </div>
</template>
