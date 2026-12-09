<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/PageRapport.vue — page Supervision › Rapport quotidien : états chargement, erreur et vide, indicateurs et graphiques comme la page Métriques, aperçu et feuille A4. -->
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";

import { domaineAdmin } from "../../features/admin/domaine";
import { heureCourte, isoUtc, jourFr } from "../../features/admin/horodatage";
import { cartesGraphiques, ecouterEchap, elementsGraphiques, indicateur } from "../../features/admin/rapport";
import { gardeFocus, piegerTab } from "../../utils/focus";
import CarteGraphe from "./CarteGraphe.vue";
import GraphiqueRapport from "./GraphiqueRapport.vue";

const adm = domaineAdmin();
const graphiques = computed(() => elementsGraphiques(adm.dailyReport));
const cartes = computed(() => cartesGraphiques(adm.dailyReport));
const kpi = (wid: string) => indicateur(adm.dailyReport?.widgets?.[wid]);
const aDesGraphiques = computed(() => graphiques.value.series.length + graphiques.value.tableaux.length > 0);
const jour = computed(() => jourFr(adm.dailyReport?.date ?? adm.reportDay));
const jourDemande = computed(() => (adm.reportDay ? "du " + jourFr(adm.reportDay) : "du jour"));
const vide = computed(
  () => !!adm.dailyReport && !adm.dailyReportError && adm.reportValueSections.length === 0,
);
const bouton = ref<HTMLButtonElement | null>(null);
const couche = ref<HTMLElement | null>(null);
const garde = gardeFocus();

let retirerEchap: (() => void) | null = null;
const arreterEchap = (): void => {
  retirerEchap?.();
  retirerEchap = null;
};

watch(
  () => adm.reportPreview,
  async (ouvert) => {
    if (ouvert) {
      garde.remember();
      arreterEchap();
      retirerEchap = ecouterEchap(() => adm.closeReportPreview());
      await nextTick();
      bouton.value?.focus();
    } else {
      arreterEchap();
      garde.restore();
    }
  },
);
watch(
  () => adm.adminTab,
  (t) => {
    if (t !== "report") adm.closeReportPreview();
  },
);
onBeforeUnmount(() => {
  arreterEchap();
  adm.closeReportPreview();
});
</script>

<template>
  <div v-if="adm.adminTab === 'report'" class="animate-[fadeIn_0.2s] space-y-4">
    <section class="adm-card">
      <header class="adm-card__head">
        <i class="ph ph-file-text adm-card__icon" aria-hidden="true"></i>
        <div>
          <h3 class="adm-card__title">Rapport du jour</h3>
          <p class="adm-card__hint">
            Usage de l'IA sur les dernières 24 h<span v-if="adm.dailyReport && adm.dailyReport.date">
              · {{ jour }}</span
            ><span v-if="adm.dailyReport && adm.dailyReport.generated_at">
              · généré le
              <time
                :datetime="isoUtc(adm.dailyReport.generated_at)"
                :title="isoUtc(adm.dailyReport.generated_at)"
                >{{ heureCourte(adm.dailyReport.generated_at) }}</time
              ></span
            >
          </p>
        </div>
        <div class="adm-card__actions">
          <select
            v-if="adm.reportHistory && adm.reportHistory.length"
            class="set-select text-sm"
            aria-label="Jour du rapport"
            :value="adm.reportDay"
            @change="adm.loadDailyReport(($event.target as HTMLSelectElement).value || undefined)"
          >
            <option value="">Aujourd'hui</option>
            <option
              v-for="r in adm.reportHistory"
              :key="r.date"
              :value="r.date"
              :title="isoUtc(r.created_at)"
            >
              {{ jourFr(r.date) }}
            </option>
          </select>
          <button
            id="rap-imprimer"
            type="button"
            class="adm-btn adm-btn--quiet adm-tool"
            :disabled="!adm.dailyReport"
            @click="adm.openReportPreview()"
          >
            <i class="ph ph-printer" aria-hidden="true"></i> Imprimer
          </button>
          <button
            v-if="adm.user?.role === 'admin'"
            type="button"
            :disabled="adm.dailyReportGenerating"
            class="adm-btn adm-btn--primary"
            @click="adm.generateDailyReport()"
          >
            <i
              class="ph"
              :class="adm.dailyReportGenerating ? 'ph-spinner animate-spin' : 'ph-paper-plane-tilt'"
              aria-hidden="true"
            ></i>
            Générer
          </button>
        </div>
      </header>
      <div class="adm-rows">
        <div v-if="adm.user?.role === 'admin'" class="adm-row">
          <div>
            <span class="adm-row__label" title="Chaque jour, aux administrateurs.">Envoi automatique</span>
            <span class="sr-only">Chaque jour, aux administrateurs.</span>
          </div>
          <div>
            <label class="flex items-center gap-2 text-sm cursor-pointer w-fit">
              <span class="relative inline-flex items-center shrink-0">
                <input
                  type="checkbox"
                  class="sr-only peer"
                  :checked="adm.dailyDigestAuto"
                  @change="adm.setDailyDigestAuto(($event.target as HTMLInputElement).checked)"
                />
                <span class="set-switch-track peer-checked:bg-blue-600 peer-checked:border-blue-600"></span>
              </span>
              <span class="adm-row__label">{{ adm.dailyDigestAuto ? "Activé" : "Désactivé" }}</span>
            </label>
          </div>
        </div>
        <div class="adm-row">
          <div>
            <span
              class="adm-row__label"
              title="Courbes du jour sur la page et sur la feuille imprimée. Préférence de ce navigateur."
              >Graphiques</span
            >
          </div>
          <div>
            <label class="flex items-center gap-2 text-sm cursor-pointer w-fit">
              <span class="relative inline-flex items-center shrink-0">
                <input
                  type="checkbox"
                  class="sr-only peer"
                  aria-label="Graphiques du rapport"
                  :checked="adm.reportCharts"
                  @change="adm.setReportCharts(($event.target as HTMLInputElement).checked)"
                />
                <span class="set-switch-track peer-checked:bg-blue-600 peer-checked:border-blue-600"></span>
              </span>
              <span class="adm-row__label">{{ adm.reportCharts ? "Affichés" : "Retirés" }}</span>
            </label>
          </div>
        </div>
      </div>
    </section>

    <div v-if="adm.dailyReportLoading && !adm.dailyReport" class="adm-card p-12 text-center" aria-busy="true">
      <div class="flex flex-col gap-3 rap-squelettes">
        <span class="adm-skeleton" style="width: 60%"></span>
        <span class="adm-skeleton"></span>
        <span class="adm-skeleton" style="width: 80%"></span>
      </div>
      <span class="sr-only">Chargement du rapport…</span>
    </div>

    <div v-else-if="adm.dailyReportError" class="adm-card" role="alert">
      <div class="rap-erreur">
        <i class="ph ph-warning-circle" aria-hidden="true"></i>
        <b>Rapport indisponible</b>
        <span>Le serveur n'a pas pu fournir le rapport {{ jourDemande }} : {{ adm.dailyReportError }}.</span>
        <button type="button" class="adm-btn adm-tool adm-btn--sm" @click="adm.retryDailyReport()">
          <i class="ph ph-arrows-clockwise" aria-hidden="true"></i> Réessayer
        </button>
      </div>
    </div>

    <div v-else-if="vide" class="adm-card p-12 text-center">
      <i class="ph ph-file-dashed text-3xl mb-2 block adm-empty__icon" aria-hidden="true"></i>
      <span class="adm-empty">Ce rapport ne contient aucune donnée.</span>
    </div>

    <div
      v-else-if="adm.dailyReport"
      class="space-y-4"
      :class="{ 'rap-attenue': adm.dailyReportLoading }"
      :aria-busy="adm.dailyReportLoading"
    >
      <section class="adm-kpis" aria-label="Indicateurs du rapport">
        <div v-for="sec in adm.reportValueSections" :key="sec.id" class="adm-kpis__group">
          <h3 class="adm-kpis__label">{{ sec.label }}</h3>
          <div class="adm-kpis__grid">
            <div
              v-for="wid in sec.widgets"
              :key="wid"
              class="adm-kpi"
              :class="kpi(wid).etat ? 'adm-kpi--' + kpi(wid).etat : ''"
            >
              <div class="adm-kpi__icon">
                <i class="ph" :class="kpi(wid).icone" aria-hidden="true"></i>
              </div>
              <div class="min-w-0 flex-1">
                <div class="adm-kpi__title" :title="adm.reportTitle(wid)">
                  {{ adm.reportTitle(wid)
                  }}<span v-if="kpi(wid).etat" class="sr-only">
                    ({{ kpi(wid).etat === "danger" ? "alerte" : "à surveiller" }})</span
                  >
                </div>
                <div class="adm-kpi__value tabular-nums">{{ kpi(wid).valeur }}</div>
                <div class="adm-kpi__unit">{{ kpi(wid).unite }}</div>
                <div v-if="kpi(wid).detail" class="adm-kpi__detail">{{ kpi(wid).detail }}</div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section v-if="adm.reportCharts" aria-labelledby="rap-graphes-h">
        <h2 id="rap-graphes-h" class="sr-only">Graphiques</h2>
        <p v-if="!cartes.length" class="adm-empty">
          Ce rapport ne contient pas de données de série : aucun graphique à tracer.
        </p>
        <div v-else class="flex flex-wrap -mx-2">
          <div
            v-for="c in cartes"
            :key="c.widget.id"
            :class="c.widget.width === 'full' ? 'w-full' : 'w-full md:w-1/2'"
            class="px-2 mb-4"
          >
            <CarteGraphe :widget="c.widget" :donnees="c.donnees" />
          </div>
        </div>
      </section>
      <p v-else class="adm-row__hint sup-hint-large">
        <i class="ph ph-chart-line" aria-hidden="true"></i> Graphiques retirés de la page et de la feuille
        imprimée ·
        <button type="button" class="adm-link" @click="adm.setReportCharts(true)">Les afficher</button>
      </p>
    </div>

    <Teleport to="body">
      <div
        v-if="adm.reportPreview && adm.dailyReport"
        ref="couche"
        class="rap-couche"
        role="dialog"
        aria-modal="true"
        aria-label="Aperçu avant impression"
        tabindex="-1"
        @keydown="piegerTab($event, couche)"
      >
        <div class="rap-barre">
          <i class="ph ph-printer" aria-hidden="true"></i><b>Aperçu avant impression</b>
          <span class="adm-muted">A4 portrait · lisible en noir et blanc</span>
          <span class="flex-1"></span>
          <label class="flex items-center gap-2 text-sm cursor-pointer w-fit">
            <span class="relative inline-flex items-center shrink-0">
              <input
                type="checkbox"
                class="sr-only peer"
                :checked="adm.reportCharts"
                @change="adm.setReportCharts(($event.target as HTMLInputElement).checked)"
              />
              <span class="set-switch-track peer-checked:bg-blue-600 peer-checked:border-blue-600"></span>
            </span>
            Graphiques
          </label>
          <button type="button" class="adm-btn adm-btn--quiet" @click="adm.closeReportPreview()">
            Fermer
          </button>
          <button ref="bouton" type="button" class="adm-btn adm-btn--primary" @click="adm.printDailyReport()">
            <i class="ph ph-printer" aria-hidden="true"></i> Imprimer
          </button>
        </div>
        <div class="rap-defil">
          <article class="rap-feuille">
            <div class="rap-feuille__entete">
              <div>
                <div class="rap-feuille__marque">Elpis</div>
                <h1>Rapport d'usage du {{ jour }}</h1>
              </div>
              <div class="rap-feuille__meta">
                Période : {{ adm.dailyReport.scope_hours }} h<br />
                Généré le {{ heureCourte(adm.dailyReport.generated_at) }} · heure locale
              </div>
            </div>
            <template v-for="sec in adm.reportValueSections" :key="sec.id">
              <h2>{{ sec.label }}</h2>
              <table>
                <tbody>
                  <tr v-for="wid in sec.widgets" :key="wid">
                    <td>{{ adm.reportTitle(wid) }}</td>
                    <td>{{ adm.reportVal(wid) }}</td>
                  </tr>
                </tbody>
              </table>
            </template>
            <p v-if="adm.reportCharts && !aDesGraphiques" class="rap-feuille__note">
              Pas de données de série dans ce rapport : aucun graphique.
            </p>
            <template v-if="adm.reportCharts && aDesGraphiques">
              <h2>Graphiques</h2>
              <div class="rap-feuille__graphes">
                <div v-for="s in graphiques.series" :key="s.id" class="rap-feuille__graphe">
                  <p>{{ s.titre }}</p>
                  <GraphiqueRapport :serie="s" :hauteur="90" />
                </div>
                <div v-for="t in graphiques.tableaux" :key="t.id" class="rap-feuille__graphe">
                  <p>{{ t.titre }}</p>
                  <table>
                    <tbody>
                      <tr v-for="(l, i) in t.lignes" :key="i">
                        <td v-for="c in t.colonnes" :key="c.key">{{ l[c.key] }}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            </template>
            <div class="rap-feuille__pied"><span>Document interne · diffusion restreinte</span></div>
          </article>
        </div>
      </div>
    </Teleport>
  </div>
</template>
