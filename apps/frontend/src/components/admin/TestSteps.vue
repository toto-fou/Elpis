<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/TestSteps.vue — list of the steps of a test (level, label, target, sentence), grouped by target when there are several. -->
<script setup lang="ts">
import type { ReponseEssaiFournisseur } from "@elpis/contracts";
import { computed } from "vue";

import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";

type Step = ReponseEssaiFournisseur["steps"][number];
interface Group {
  target: string | null;
  steps: Step[];
}

const props = defineProps<{ steps: readonly Step[] }>();

const GLYPHES = { ok: "✓", warn: "⚠", fail: "✗" } as const;
const ICONS = { ok: "ph-check-circle", warn: "ph-warning", fail: "ph-x-circle" } as const;
const STATUS_LABELS = {
  ok: "admin:test_steps.ok",
  warn: "admin:test_steps.warn",
  fail: "admin:test_steps.fail",
} as const satisfies Record<keyof typeof GLYPHES, TextKey>;

const groups = computed<Group[]>(() => {
  const targets = new Set(props.steps.map((s) => s.target).filter((name) => name !== null));
  if (targets.size < 2) return [{ target: null, steps: [...props.steps] }];
  const output: Group[] = [];
  for (const s of props.steps) {
    const last = output[output.length - 1];
    const g =
      s.target === null
        ? last?.target === null
          ? last
          : undefined
        : output.find((x) => x.target === s.target);
    if (g) g.steps.push(s);
    else output.push({ target: s.target, steps: [s] });
  }
  return output;
});
const grouped = computed(() => groups.value.some((g) => g.target !== null));
</script>

<template>
  <div class="min-w-0" data-etapes-essai>
    <p v-if="steps.length === 0" class="text-xs text-slate-500" data-etapes-vide>
      {{ t("admin:test_steps.empty") }}
    </p>
    <div v-for="(g, i) in groups" :key="(g.target ?? '') + i" class="space-y-0.5" data-groupe-essai>
      <p v-if="g.target !== null" class="mt-2 text-[11px] font-mono text-slate-500" data-cible-groupe>
        {{ g.target }}
      </p>
      <ul class="space-y-1">
        <li
          v-for="s in g.steps"
          :key="s.id"
          class="flex items-start gap-1.5 text-xs"
          :class="
            s.level === 'fail' ? 'text-red-600' : s.level === 'warn' ? 'text-amber-700' : 'text-slate-700'
          "
          :data-etape="s.id"
          :data-niveau="s.level"
        >
          <i class="ph mt-0.5 shrink-0" :class="ICONS[s.level]" aria-hidden="true"></i>
          <span class="shrink-0 font-mono" aria-hidden="true">{{ GLYPHES[s.level] }}</span>
          <span class="sr-only">{{ t(STATUS_LABELS[s.level]) }}</span>
          <span class="min-w-0 break-words">
            <span class="font-medium">{{ s.label }}</span>
            <span v-if="!grouped && s.target !== null" class="ml-1 text-[11px] font-mono text-slate-500">{{
              s.target
            }}</span>
            <span class="block text-slate-600">{{ s.detail }}</span>
          </span>
        </li>
      </ul>
    </div>
  </div>
</template>
