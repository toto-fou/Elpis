<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/mascot/PerchedMascot.vue — the perched mascot: it comes to sleep on the input bar when the chat is not empty. -->
<script setup lang="ts">
const ZZZ = "z";

defineProps<{
  active: boolean;
  character: string;
  x: string;
  duration: string;
  anim: string;
  asleep: boolean;
}>();
</script>

<template>
  <span
    v-if="active"
    class="perchoir"
    aria-hidden="true"
    :style="{ left: x, transition: 'left ' + duration + ' linear' }"
  >
    <span
      class="socle-mascotte"
      style="width: 48px; height: 48px"
      :data-perso="character"
      :data-etat="anim"
    ></span>
    <span v-if="asleep" class="perchoir-zzz">
      <i v-for="n in 3" :key="n">{{ ZZZ }}</i>
    </span>
  </span>
</template>
