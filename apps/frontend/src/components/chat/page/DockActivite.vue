<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/DockActivite.vue — dock d'activité en haut de la carte du composeur, au même niveau que le questionnaire : onglet replié (points d'état, libellé court), liste de hauteur fixe des agents et des commandes du tour (œil : fenêtre de l'agent ou journal de la commande ; Arrêter), limite et réveil sous « … ». -->
<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef } from "vue";

import { jobActif } from "../../../features/chat/jobs/format";
import { utiliserHorloge } from "../../../features/chat/jobs/horloge";
import { entreesDock, estActive, metaDock, resumeDock } from "../../../features/chat/page/dock";
import type { EntreeDock, EtatDock } from "../../../features/chat/page/dock";
import { CLE_PAGE, domaine } from "../../../features/chat/page/domaines";

const p = domaine(CLE_PAGE);
const id = useId();
const filtre = ref<"tout" | EntreeDock["genre"]>("tout");
const options = ref(false);
const onglet = useTemplateRef<HTMLButtonElement>("onglet");
const replier = useTemplateRef<HTMLButtonElement>("replier");

const entrees = computed(() => entreesDock(p.messages, p.jobsChat, !!p.settings.enable_editor));
const visibles = computed(() =>
  filtre.value === "tout" ? entrees.value : entrees.value.filter((e) => e.genre === filtre.value),
);
const actives = computed(() => entrees.value.filter(estActive));
const resume = computed(() => resumeDock(entrees.value));
const maintenant = utiliserHorloge(() => p.jobsOuvert && actives.value.length > 0);
const nAgents = computed(() => entrees.value.filter((e) => e.genre === "agent").length);
const FILTRES = [
  { id: "tout", libelle: "Tout" },
  { id: "agent", libelle: "Agents" },
  { id: "commande", libelle: "Commandes" },
] as const;
const compte = (f: (typeof FILTRES)[number]["id"]): number =>
  f === "tout" ? entrees.value.length : f === "agent" ? nAgents.value : entrees.value.length - nAgents.value;
// La limite affichée est celle des commandes : les sous-agents en fond ont leur propre plafond.
const commandesActives = computed(() => p.jobsChat.filter((j) => jobActif(j) && j.kind !== "agent").length);

const ICONES: Readonly<Record<EtatDock, string>> = {
  cours: "ph-spinner-gap animate-spin motion-reduce:animate-none text-blue-500",
  attente: "ph-hourglass-medium text-slate-400",
  fini: "ph-check text-emerald-600",
  partiel: "ph-warning-circle text-amber-600",
  erreur: "ph-x-circle text-red-500",
  arrete: "ph-stop-circle text-slate-400",
};
const POINTS: Readonly<Record<EtatDock, string>> = {
  cours: "bg-blue-500 animate-pulse",
  attente: "border border-slate-300",
  fini: "bg-emerald-500",
  partiel: "bg-amber-500",
  erreur: "bg-red-500",
  arrete: "bg-slate-300",
};
const ETATS: Readonly<Record<EtatDock, string>> = {
  cours: "En cours",
  attente: "En attente",
  fini: "Terminé",
  partiel: "Partiel",
  erreur: "Échec",
  arrete: "Arrêté",
};

// Ouvert ou replié au geste : le focus passe à ce qui reste à l'écran (Replier, sinon l'onglet).
async function basculer(ouvrir: boolean): Promise<void> {
  p.jobsBasculer(ouvrir);
  options.value = false;
  await nextTick();
  (ouvrir ? replier : onglet).value?.focus();
}
function filtrer(f: (typeof FILTRES)[number]["id"]): void {
  filtre.value = f;
  options.value = false;
}
function surEchap(e: KeyboardEvent): void {
  if (!(e as KeyboardEvent & { _elpisEchapPris?: boolean })._elpisEchapPris) void basculer(false);
}
function voir(e: EntreeDock): void {
  if (e.genre === "agent") p.openTaskModal({ idx: e.idx, msg: p.messages[e.idx] }, e.ri);
  else p.jobsOuvrirJournal(e.job);
}
function arreter(e: EntreeDock): void {
  if (e.genre === "agent") void p.cancelTaskRun(e.run);
  else void p.jobsArreter(e.job.id);
}
// Les agents en fond sont des tâches de fond : la conversation les arrête avec les commandes.
function toutArreter(): void {
  const agents = actives.value.flatMap((e) => (e.genre === "agent" && !e.run.background ? [e.run] : []));
  void p.jobsToutArreter(agents.length, () => agents.forEach((r) => void p.cancelTaskRun(r)));
}
</script>

<template>
  <template v-if="entrees.length">
    <button
      v-if="!p.jobsOuvert"
      ref="onglet"
      type="button"
      class="elpis-dock-onglet inline-flex items-center gap-1.5 pl-2 pr-2.5 text-xs text-slate-500 hover:text-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      aria-expanded="false"
      :aria-controls="id"
      :title="'Afficher l\'activité : ' + resume.phrase"
      data-dock-onglet
      @click="basculer(true)"
    >
      <i class="ph ph-caret-up text-[11px]" aria-hidden="true"></i>
      <span class="inline-flex items-center gap-1" aria-hidden="true"
        ><i
          v-for="e in entrees.slice(0, 8)"
          :key="e.cle"
          class="block w-1.5 h-1.5 rounded-full"
          :class="POINTS[e.etat]"
        ></i
        ><span v-if="entrees.length > 8" class="ml-0.5 font-mono text-[11px]"
          >+{{ entrees.length - 8 }}</span
        ></span
      >
      <span>{{ resume.court }}</span>
    </button>
    <Transition name="elpis-dock">
      <section
        v-if="p.jobsOuvert"
        :id="id"
        class="elpis-dock flex flex-col"
        role="region"
        aria-label="Activité"
        data-dock
        @keydown.esc="surEchap"
      >
        <div class="flex items-center gap-2 h-11 shrink-0 pl-2 pr-2.5 border-b border-slate-100">
          <button
            ref="replier"
            type="button"
            class="shrink-0 w-6 h-6 inline-flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            aria-expanded="true"
            :aria-controls="id"
            aria-label="Replier l'activité"
            title="Replier"
            @click="basculer(false)"
          >
            <i class="ph ph-caret-down text-sm" aria-hidden="true"></i>
          </button>
          <div
            role="tablist"
            aria-label="Filtrer l'activité"
            class="flex min-w-0 gap-0.5 p-0.5 rounded-lg bg-slate-50"
          >
            <button
              v-for="f in FILTRES"
              :key="f.id"
              type="button"
              role="tab"
              :aria-selected="filtre === f.id ? 'true' : 'false'"
              class="h-[26px] px-2.5 rounded-md text-[12.5px] whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              :class="
                filtre === f.id
                  ? 'bg-white text-slate-900 font-semibold shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              "
              :data-dock-filtre="f.id"
              @click="filtrer(f.id)"
            >
              {{ f.libelle + " "
              }}<span class="elpis-dock__long font-mono text-[11.5px] font-normal text-slate-500">{{
                compte(f.id)
              }}</span>
            </button>
          </div>
          <span class="flex-1"></span>
          <button
            v-if="actives.length"
            type="button"
            class="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs text-red-600 hover:bg-red-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            aria-label="Tout arrêter"
            data-dock-tout-arreter
            @click="toutArreter"
          >
            <i class="ph ph-stop" aria-hidden="true"></i><span class="elpis-dock__long">Tout arrêter</span>
          </button>
          <button
            type="button"
            class="shrink-0 w-6 h-6 inline-flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            :class="options ? 'bg-slate-100 text-slate-800' : ''"
            :aria-pressed="options ? 'true' : 'false'"
            aria-label="Limite et réveil"
            title="Limite et réveil"
            data-dock-options
            @click="options = !options"
          >
            <i class="ph ph-dots-three text-base" aria-hidden="true"></i>
          </button>
        </div>
        <div
          class="elpis-dock__corps custom-scrollbar p-1"
          tabindex="0"
          :aria-label="options ? 'Limite et réveil' : 'Liste de l\'activité'"
        >
          <div v-if="options" class="px-2 py-1.5 space-y-2 text-xs text-slate-600" data-dock-reglages>
            <p>
              Commandes en cours :
              <span class="font-mono tabular-nums">{{ commandesActives }} / {{ p.jobsLimites.chat }}</span>
            </p>
            <p v-if="p.jobsReveilEnCours.length || p.jobsFileReveil.length">
              Réveils du compte : {{ p.jobsReveilEnCours.length }} en cours, {{ p.jobsFileReveil.length }} en
              attente
            </p>
            <label
              v-if="p.currentChatId"
              class="flex items-center gap-2 text-slate-700 cursor-pointer select-none"
            >
              <input
                type="checkbox"
                :checked="p.jobsReveilDesactive"
                data-dock-reveil
                @change="p.jobsBasculerReveil()"
              />
              Ne pas me réveiller dans cette conversation
            </label>
          </div>
          <template v-else>
            <p v-if="!visibles.length" class="py-12 text-center text-[13px] text-slate-500">
              Rien dans cette catégorie.
            </p>
            <div
              v-for="e in visibles"
              :key="e.cle"
              class="elpis-dock__ligne px-2 py-1"
              :data-dock-ligne="e.etat"
              :data-dock-genre="e.genre"
            >
              <div class="flex items-center gap-2 h-[26px] min-w-0">
                <i
                  class="ph shrink-0 w-4 text-center text-[15px]"
                  :class="ICONES[e.etat]"
                  role="img"
                  :aria-label="ETATS[e.etat]"
                ></i>
                <span class="flex flex-1 items-baseline gap-2 min-w-0 overflow-hidden whitespace-nowrap">
                  <i
                    class="ph self-center shrink-0 text-[14px] text-slate-500"
                    :class="e.genre === 'agent' ? 'ph-robot' : 'ph-terminal-window'"
                    aria-hidden="true"
                  ></i>
                  <b class="shrink-0 font-semibold text-[13px] text-slate-800">{{ e.nom }}</b>
                  <span
                    class="min-w-0 truncate text-slate-600"
                    :class="e.genre === 'commande' ? 'font-mono text-[12px]' : 'text-[13px]'"
                    >{{ e.libelle }}</span
                  >
                </span>
                <span class="shrink-0 font-mono text-[12px] tabular-nums text-slate-600">{{
                  metaDock(e, maintenant)
                }}</span>
                <button
                  v-if="e.oeil"
                  type="button"
                  class="shrink-0 w-6 h-6 inline-flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                  :aria-label="(e.genre === 'agent' ? 'Voir le déroulé de ' : 'Voir le journal de ') + e.nom"
                  :title="e.genre === 'agent' ? 'Voir le déroulé' : 'Voir le journal'"
                  data-dock-oeil
                  @click="voir(e)"
                >
                  <i class="ph ph-eye text-sm" aria-hidden="true"></i>
                </button>
                <button
                  v-if="estActive(e) && !(e.genre === 'agent' && e.run.cancelRequested)"
                  type="button"
                  class="shrink-0 w-6 h-6 inline-flex items-center justify-center rounded-md text-slate-500 hover:bg-red-50 hover:text-red-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                  :aria-label="'Arrêter ' + e.nom"
                  title="Arrêter"
                  data-dock-arreter
                  @click="arreter(e)"
                >
                  <i class="ph ph-stop text-sm" aria-hidden="true"></i>
                </button>
              </div>
              <p
                class="pl-6 truncate text-[12px] leading-4"
                :class="[
                  e.genre === 'commande' ? 'font-mono' : '',
                  e.etat === 'erreur'
                    ? 'text-red-600'
                    : e.etat === 'partiel'
                      ? 'text-amber-700'
                      : 'text-slate-500',
                ]"
              >
                {{ e.ligne }}
              </p>
            </div>
          </template>
        </div>
      </section>
    </Transition>
    <span class="sr-only" role="status">{{ actives.length ? "" : resume.court }}</span>
  </template>
</template>
