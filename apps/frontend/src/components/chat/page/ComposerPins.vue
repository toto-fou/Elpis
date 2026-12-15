<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/ComposerPins.vue — attached secrets, skills pinned by /skill and image to edit, above the input. -->
<script setup lang="ts">
import { COMPOSER_DOMAIN_KEY, IMAGE_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { secretSummary } from "../../../features/secrets/format";
import { t } from "../../../platform/i18n";

const comp = useDomain(COMPOSER_DOMAIN_KEY);
const img = useDomain(IMAGE_DOMAIN_KEY);
</script>

<template>
  <div
    v-if="comp.secretsAttaches.length > 0"
    class="flex flex-wrap gap-1.5 px-3 pt-3 pb-1"
    role="list"
    :aria-label="t('chat:page.composer_pins.secrets_label')"
    data-secrets-attaches
  >
    <span
      v-for="s in comp.secretsAttaches"
      :key="s.id"
      class="elpis-secret-chip"
      role="listitem"
      :title="secretSummary(s)"
      :data-secret="s.name"
    >
      <i class="ph ph-key elpis-secret-chip__icone" aria-hidden="true"></i>
      <span class="elpis-secret-chip__nom font-mono">{{ "secret:" + s.name }}</span>
      <button
        type="button"
        class="elpis-secret-chip__retirer"
        :aria-label="t('chat:page.composer_pins.detach_secret', { name: s.name })"
        :title="t('chat:page.composer_pins.detach')"
        @click="comp.detachSecret(s.id)"
      >
        <i class="ph ph-x" aria-hidden="true"></i>
      </button>
    </span>
  </div>
  <div v-if="comp.pinnedSkills.length > 0" class="flex flex-wrap gap-1.5 px-3 pt-3 pb-1">
    <span
      v-for="sk in comp.pinnedSkills"
      :key="sk.name"
      class="inline-flex items-center gap-1.5 pl-2 pr-1 py-1 rounded-lg bg-blue-50 border border-blue-200 text-[11px] text-blue-700 max-w-[240px]"
      :title="sk.description"
    >
      <i class="ph ph-graduation-cap text-blue-400" style="font-size: 12px"></i>
      <span class="font-mono font-medium truncate">{{ sk.name }}</span>
      <button
        type="button"
        :title="t('common:actions.remove')"
        :aria-label="t('chat:page.composer_pins.remove_skill', { name: sk.name })"
        class="text-blue-600 hover:text-blue-800 transition-colors shrink-0 min-w-[24px] min-h-[24px] -my-1 flex items-center justify-center"
        @click="comp.removePinnedSkill(sk.name)"
      >
        <i class="ph ph-x" style="font-size: 11px" aria-hidden="true"></i>
      </button>
    </span>
  </div>
  <div v-if="img.imageMode && img.imageEditRef" class="flex flex-wrap gap-2 px-3 pt-3 pb-1" data-image-ref>
    <div class="relative group/file">
      <div class="elpis-img-refchip">
        <img
          :src="img.imageEditRef.thumb_url || img.imageEditRef.url"
          :alt="t('chat:page.composer_pins.image_alt')"
        />
        <span class="elpis-img-refchip__label">{{ t("chat:page.composer_pins.image_label") }}</span>
      </div>
      <button
        type="button"
        :title="t('common:actions.remove')"
        :aria-label="t('chat:page.composer_pins.remove_image')"
        class="absolute -top-1.5 -right-1.5 w-5 h-5 flex items-center justify-center rounded-full opacity-0 group-hover/file:opacity-100 focus-visible:opacity-100 transition-all z-20 bg-slate-700 text-white hover:bg-slate-900 shadow-md"
        @click="img.clearImageEditRef()"
      >
        <i class="ph ph-x text-[10px]" aria-hidden="true"></i>
      </button>
    </div>
  </div>
</template>
