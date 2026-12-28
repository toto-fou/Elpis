<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/ChatWelcome.vue — welcome of an empty conversation: animated scene (host published to the parent), image, icon or logo, question. -->
<script setup lang="ts">
import { useTemplateRef } from "vue";

import { CHAT_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { publishElement } from "../../../features/chat/page/element";
import { ELPIS_LOGO } from "../../../features/common/logo";
import { welcomeQuestion } from "../../../features/chat/page/welcome-phrases";
import { t } from "../../../platform/i18n";

const emit = defineEmits<{ host: [el: HTMLDivElement | null] }>();
const conv = useDomain(CHAT_DOMAIN_KEY);
const question = welcomeQuestion();
publishElement(useTemplateRef<HTMLDivElement>("host"), (el) => emit("host", el));
</script>

<template>
  <div class="elpis-welcome text-center flex flex-col items-center justify-end min-h-[calc(44dvh-4rem)] pb-3">
    <div
      v-if="conv.mascotVisible"
      ref="host"
      class="accueil accueil--bloc w-full mb-4"
      role="img"
      :aria-label="t('chat:page.welcome.logo_label')"
    ></div>
    <div v-else-if="conv.mascotPending" class="h-24 mb-4"></div>
    <div
      v-else-if="conv.welcomeConfig && conv.welcomeConfig.type === 'image' && conv.welcomeConfig.image_b64"
      class="mb-4"
    >
      <img
        :src="conv.welcomeConfig.image_b64"
        draggable="false"
        :style="{
          width: ((conv.welcomeConfig && conv.welcomeConfig.width) || 96) + 'px',
          height: ((conv.welcomeConfig && conv.welcomeConfig.height) || 96) + 'px',
        }"
        class="object-contain opacity-90 drop-shadow-sm select-none pointer-events-none"
      />
    </div>
    <div v-else-if="conv.welcomeConfig?.type === 'icon'" class="mb-4">
      <i
        class="ph text-blue-500 drop-shadow-sm"
        :class="(conv.welcomeConfig && conv.welcomeConfig.icon) || 'ph-sparkle'"
        :style="{ fontSize: ((conv.welcomeConfig && conv.welcomeConfig.width) || 96) + 'px' }"
      ></i>
    </div>
    <div v-else class="mb-4">
      <img
        :src="ELPIS_LOGO"
        alt=""
        draggable="false"
        width="112"
        height="112"
        class="object-contain opacity-90 drop-shadow-sm select-none pointer-events-none"
      />
    </div>
    <h2 class="text-xl font-bold tracking-tight mb-3 text-slate-800">{{ t(question) }}</h2>
  </div>
</template>
