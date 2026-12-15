<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/message/CompactionSummary.vue — the compaction summary as titled sections, one under the other, read top to bottom like a message. -->
<script setup lang="ts">
import { computed } from "vue";

import { summarySections } from "../../../features/chat/message/summary-sections.ts";

const props = defineProps<{ summary: string }>();
const sections = computed(() => summarySections(props.summary));
</script>

<template>
  <div class="elpis-compaction-summary" data-compaction-summary>
    <section v-for="(s, i) in sections" :key="i" class="elpis-compaction-summary__section">
      <h4 v-if="s.title">{{ s.title }}</h4>
      <p v-for="(l, j) in s.lines.filter((x) => !x.bullet)" :key="'p' + j">
        <template v-for="(p, k) in l.parts" :key="k">
          <code v-if="p.code">{{ p.text }}</code><template v-else>{{ p.text }}</template>
        </template>
      </p>
      <ul v-if="s.lines.some((x) => x.bullet)">
        <li v-for="(l, j) in s.lines.filter((x) => x.bullet)" :key="'l' + j">
          <template v-for="(p, k) in l.parts" :key="k">
            <code v-if="p.code">{{ p.text }}</code><template v-else>{{ p.text }}</template>
          </template>
        </li>
      </ul>
    </section>
  </div>
</template>
