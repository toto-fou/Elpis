<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/tools/LigneLancement.vue — lancement d'agents ou d'une commande noté dans le fil, sans état (le direct vit dans le dock d'activité) ; chaque nom ouvre la fenêtre de l'agent ou le journal de la commande. -->
<script setup lang="ts">
import { computed } from "vue";

import type { ResumeJob } from "@elpis/contracts";

import type { EtapeOutil, ExecutionSousAgent } from "../../../features/chat/tools/types";

const props = defineProps<{
  agents?: readonly { run: ExecutionSousAgent; ri: number; callId: string | null }[];
  etape?: EtapeOutil;
  job?: ResumeJob | null;
}>();
const emit = defineEmits<{ ouvrir: [ri: number] }>();

const arg = (cle: string): string => {
  const v = props.etape?.args?.[cle];
  return typeof v === "string" ? v.trim() : "";
};
const commande = computed(() => props.job?.command || arg("command"));
const noms = computed(() =>
  props.agents
    ? props.agents.map((a) => ({
        ri: a.ri,
        nom: a.run.agent || "agent",
        titre: a.run.label || "",
        appel: a.callId,
      }))
    : [
        {
          ri: -1,
          nom: props.job?.label || arg("label") || commande.value || "Tâche de fond",
          titre: commande.value,
          appel: props.etape?.callId ?? null,
        },
      ],
);
const texte = computed(() => {
  const n = props.agents?.length ?? 0;
  return !props.agents ? "Lance la commande" : n > 1 ? `Lance ${n} agents :` : "Lance l'agent";
});
const commandeVue = computed(() =>
  !props.agents && commande.value !== noms.value[0]?.nom ? commande.value : "",
);
</script>

<template>
  <div class="flex items-center gap-2 px-1.5 py-1 -mx-1.5 text-[13px] text-slate-600 min-w-0" data-lancement>
    <i
      class="ph shrink-0 text-[14px] text-slate-400"
      :class="props.agents ? 'ph-robot' : 'ph-terminal-window'"
      aria-hidden="true"
    ></i>
    <span class="min-w-0 truncate"
      >{{ texte
      }}<template v-for="(n, i) in noms" :key="n.ri + ':' + n.appel"
        >{{ i ? " · " : " "
        }}<button
          type="button"
          class="font-semibold text-slate-700 rounded hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          :title="n.titre || undefined"
          :data-etape="n.appel || undefined"
          @click="emit('ouvrir', n.ri)"
        >
          {{ n.nom }}
        </button></template
      ><span v-if="commandeVue" class="font-mono text-[12px] text-slate-500">{{
        " " + commandeVue
      }}</span></span
    >
  </div>
</template>
