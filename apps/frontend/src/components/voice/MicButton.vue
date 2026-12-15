<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/voice/MicButton.vue — dictation button of the composer: microphone state, level meter (width set in the DOM by the dictation) and transcription indicator. -->
<script setup lang="ts">
import type { MicState } from "../../features/voice/mic";
import { t } from "../../platform/i18n";

defineProps<{ state: MicState; busy: boolean }>();
defineEmits<{ toggle: [] }>();
</script>

<template>
  <button
    :title="state === 'stopped' ? t('shell:mic.start_title') : t('shell:mic.stop')"
    :aria-label="state === 'stopped' ? t('shell:mic.start') : t('shell:mic.stop')"
    :aria-pressed="state !== 'stopped'"
    class="w-8 h-8 flex items-center justify-center rounded-lg transition-colors relative"
    :class="
      state === 'stopped'
        ? 'text-slate-400 hover:text-blue-600 hover:bg-slate-100'
        : 'text-red-600 bg-red-50 hover:bg-red-100'
    "
    @click.prevent="$emit('toggle')"
  >
    <i
      class="ph text-lg"
      :class="
        state === 'stopped'
          ? 'ph-microphone'
          : state === 'suspended'
            ? 'ph-microphone-slash'
            : 'ph-microphone'
      "
    ></i>
    <span
      v-if="state === 'speaking' || state === 'listening'"
      id="voice-vu"
      class="absolute bottom-1 left-1/2 -translate-x-1/2 h-1 rounded-full bg-red-500 transition-all duration-150"
      style="width: 2px"
      aria-hidden="true"
    ></span>
    <span
      v-if="state === 'starting' || state === 'calibrating'"
      class="absolute bottom-1 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-red-400 animate-pulse"
      aria-hidden="true"
    ></span>
    <span
      v-if="busy"
      class="absolute -top-0.5 -right-0.5 w-1.5 h-1.5 rounded-full bg-blue-500"
      aria-hidden="true"
    ></span>
  </button>
</template>
