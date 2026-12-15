<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/common/LiveLabel.vue — activity label: the text, swept by a shine while the work lasts (two opposite transforms, played by the compositor). -->
<script setup lang="ts">
withDefaults(defineProps<{ text: string; live?: boolean }>(), { live: true });
</script>

<template>
  <span v-if="live" class="mem-wave"
    >{{ text
    }}<span class="mem-wave-fenetre" aria-hidden="true"
      ><span class="mem-wave-copie" :data-texte="text"></span></span
  ></span>
  <span v-else>{{ text }}</span>
</template>
