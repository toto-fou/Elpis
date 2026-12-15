<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/ComposerBar.vue — composer row below the input: "+" (catalogue), mic and status chips on the left; model menu and Send on the right; under 420 px, shortened labels and chips on the next line. -->
<script setup lang="ts">
import { useTemplateRef } from "vue";

import { trackNarrow } from "../../../features/chat/page/width";
import SendButtons from "./SendButtons.vue";
import ModelMenu from "./ModelMenu.vue";
import InputTools from "./InputTools.vue";
import ModelProgress from "./ModelProgress.vue";
import ComposerChips from "./ComposerChips.vue";

const narrow = trackNarrow(useTemplateRef<HTMLDivElement>("row"), 420);
</script>

<template>
  <div ref="row" class="flex flex-wrap items-center w-full gap-1" data-barre-composeur>
    <InputTools />
    <ComposerChips :narrow="narrow" :class="narrow ? 'order-last basis-full' : ''" />
    <div class="flex-1"></div>
    <ModelProgress />
    <ModelMenu :narrow="narrow" />
    <SendButtons />
  </div>
</template>
