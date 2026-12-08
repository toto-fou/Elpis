<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/CarteGraphe.vue — carte d'un graphe de la page Métriques (Chart.js, mêmes options, mêmes états vide et erreur) pour un widget et ses données stockées : graphiques du rapport quotidien. -->
<script setup lang="ts">
import type { DonneesWidget } from "@elpis/contracts";
import type { Chart as ChartJs } from "chart.js";
import { onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from "vue";

import { nouveauGraphe, resumeGraphique } from "../../features/admin/metriques";
import { journal } from "../../platform/journal";
import { ensureVendor } from "../../platform/vendor";

const props = defineProps<{ widget: { id: string; title: string; type: string }; donnees: DonneesWidget }>();
const canvas = useTemplateRef<HTMLCanvasElement>("canvas");
const indisponible = ref(false);
let graphe: ChartJs | null = null;
let tour = 0;

function effacer(): void {
  graphe?.destroy();
  graphe = null;
}

/** Trace le graphe (Chart.js chargé à la demande), le dernier appel seul ; rien pour un tableau, une erreur ou une série vide. */
async function tracer(): Promise<void> {
  const moi = ++tour;
  const d = props.donnees;
  if (props.widget.type === "table" || d.error || !d.labels?.length) return effacer();
  try {
    await ensureVendor("chart");
  } catch (err) {
    journal.avertir("[admin-rapport] chart library unavailable", err);
    indisponible.value = true;
    return;
  }
  const el = canvas.value;
  if (moi !== tour || !el?.isConnected) return;
  effacer();
  graphe = nouveauGraphe(el, props.widget, d);
}

onMounted(() => void tracer());
watch(
  () => props.donnees,
  () => void tracer(),
);
onBeforeUnmount(() => {
  tour += 1;
  effacer();
});
</script>

<template>
  <div class="adm-card h-full flex flex-col">
    <header class="adm-card__head">
      <i
        class="ph adm-card__icon"
        :class="widget.type === 'table' ? 'ph-table' : 'ph-chart-line'"
        aria-hidden="true"
      ></i>
      <div>
        <h3 class="adm-card__title">{{ widget.title }}</h3>
      </div>
    </header>

    <div v-if="widget.type === 'table'" class="p-4 overflow-x-auto">
      <p v-if="donnees.error" class="adm-empty">{{ donnees.error }}</p>
      <p v-else-if="!donnees.rows?.length" class="adm-empty">Aucune donnée sur la période.</p>
      <table v-else class="adm-table">
        <thead>
          <tr>
            <th
              v-for="col in donnees.columns"
              :key="col.key"
              :class="col['align'] === 'right' ? 'text-right' : ''"
            >
              {{ col.label }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, ri) in donnees.rows" :key="ri">
            <td
              v-for="col in donnees.columns"
              :key="col.key"
              :class="col['align'] === 'right' ? 'text-right tabular-nums' : ''"
            >
              {{ row[col.key] }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-else class="relative flex-1 p-4" style="min-height: 220px">
      <div
        v-if="donnees.error"
        class="absolute inset-0 flex items-center justify-center adm-empty adm-empty--error"
      >
        {{ donnees.error }}
      </div>
      <div
        v-else-if="indisponible"
        class="absolute inset-0 flex items-center justify-center adm-empty adm-empty--error"
      >
        Graphique indisponible : bibliothèque non chargée.
      </div>
      <div
        v-else-if="!donnees.labels?.length"
        class="absolute inset-0 flex flex-col items-center justify-center gap-1"
      >
        <i class="ph ph-chart-bar text-3xl adm-empty__icon" aria-hidden="true"></i>
        <span class="adm-empty">Aucune donnée</span>
      </div>
      <canvas ref="canvas" role="img" :aria-label="resumeGraphique(widget.title, donnees)"></canvas>
    </div>
  </div>
</template>
