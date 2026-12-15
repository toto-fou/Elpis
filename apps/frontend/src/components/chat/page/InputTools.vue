<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/InputTools.vue — "+" (catalogue) and mic (dictation) of the composer, shared by the normal bar and the questionnaire footer. -->
<script setup lang="ts">
import { PAGE_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import MicButton from "../../voice/MicButton.vue";
import PlusCatalog from "./PlusCatalog.vue";

const p = useDomain(PAGE_DOMAIN_KEY);
</script>

<template>
  <div class="shrink-0 flex items-center gap-0.5">
    <PlusCatalog @anchor="p.composerPlusRef = $event" />
    <MicButton
      v-if="p.voiceCanDictate"
      :state="p.voiceState"
      :busy="p.voiceBusy"
      @toggle="p.toggleDictation"
    />
  </div>
</template>
