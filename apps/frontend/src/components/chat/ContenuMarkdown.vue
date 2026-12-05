<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/ContenuMarkdown.vue — corps Markdown d'un message : blocs figés et bloc actif pendant le flux (lus sur le porteur du message, seul ce composant se met à jour à chaque image) et après (aucune reconstruction à la fin), rendu complet en cache pour les messages sans blocs, enrichi (code, graphiques, Mermaid, SVG) par ce composant seul. -->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, onUpdated, useTemplateRef } from "vue";

import { vBlocHtml } from "../../features/chat/render/bloc-html";
import { planifierColoration } from "../../features/chat/render/coloration";
import {
  ATTRIBUT_COMPOSANT,
  annulerEnrichissement,
  balayerGraphiques,
  enrichirBloc,
  enrichirBlocs,
  planifierEnrichissement,
} from "../../features/chat/render/enrichissement";
import { listerBlocs } from "../../features/chat/render/flux-blocs";
import { moteurMarkdown } from "../../features/chat/render/instance";
import type { AffichageBlocs, PorteurFlux } from "../../features/chat/render/porteur-flux";

export interface BlocRendu {
  i: number;
  html: string;
}

export interface MessageMarkdown {
  role?: string;
  content?: string | null;
  displayContent?: string | null;
  isStreaming?: boolean;
  _mdBlocks?: readonly BlocRendu[] | null;
  _mdActiveHtml?: string | null;
  /** Texte que les blocs rendent : le message garde ses blocs tant que son contenu lui est égal. */
  _mdFlux?: { source: string } | null;
  /** Porteur du flux en cours : blocs et bloc actif mis à jour sans remplacer le message. */
  _flux?: Pick<PorteurFlux, "corps"> | null;
}

const props = defineProps<{
  msg: MessageMarkdown;
  recherche?: string | null;
}>();
const emit = defineEmits<{ "click-markdown": [evenement: MouseEvent] }>();
const moteur = moteurMarkdown();

const texte = computed(() => props.msg.displayContent || props.msg.content || "");
const enBlocs = computed(
  () =>
    !!props.msg.isStreaming || (!!props.msg._mdBlocks?.length && props.msg._mdFlux?.source === texte.value),
);
// Pendant le flux, le porteur ; sinon les champs du message.
const vue = computed<AffichageBlocs>(
  () =>
    props.msg._flux?.corps.value ?? {
      blocs: props.msg._mdBlocks ?? null,
      actif: props.msg._mdActiveHtml ?? "",
    },
);
const actif = computed(() => vue.value.actif);
// Blocs affichés : figés puis actif ; la recherche surligne chaque bloc une fois le flux fini.
const liste = computed(() => {
  const l = listerBlocs(vue.value.blocs ?? [], actif.value);
  const q = props.recherche;
  return q && !props.msg.isStreaming ? l.map((b) => ({ i: b.i, html: moteur.surlignerHtml(b.html, q) })) : l;
});
const caretSeul = computed(
  () => !!props.msg.isStreaming && !!props.msg.content && !actif.value && !vue.value.blocs?.length,
);
// The user's text is shown as typed: its HTML is never interpreted.
const literalHtml = computed(() => props.msg.role === "user");
const html = computed(() =>
  props.recherche
    ? moteur.renderMarkdownHighlight(texte.value, props.recherche, literalHtml.value)
    : moteur.renderMarkdown(texte.value, literalHtml.value),
);
const racine = useTemplateRef<HTMLElement>("racine");
const racineFlux = useTemplateRef<HTMLElement>("racineFlux");
const proprietaire = { [ATTRIBUT_COMPOSANT]: "" };
// Un `pre` sans habillage (bloc spécial) ou une référence `!id` de graphique : le seul HTML qui demande un parcours du DOM.
const A_ENRICHIR = /<pre(?![^>]*data-cb-done)|![0-9a-fA-F]{12}\b/;

let enrichi: { el: HTMLElement; html: string } | null = null;
let hoteVu: HTMLElement | null = null;
const vus: { colores: string[]; enrichis: string[] } = {
  colores: [],
  enrichis: [],
};

/** Rangs des blocs figés dont le HTML affiché a changé depuis le dernier passage de `vus` (un nouvel hôte repart de zéro). */
function nouveauxRangs(cle: keyof typeof vus): number[] {
  const el = racineFlux.value;
  if (el !== hoteVu) {
    hoteVu = el;
    for (const k of Object.keys(vus) as (keyof typeof vus)[]) vus[k] = [];
  }
  const l = liste.value;
  const n = l.length - (actif.value ? 1 : 0);
  const connus = vus[cle];
  const rangs: number[] = [];
  for (let i = 0; i < n; i++) {
    const h = l[i]?.html;
    if (h !== undefined && connus[i] !== h) {
      rangs.push(i);
      connus[i] = h;
    }
  }
  connus.length = n;
  return rangs;
}

/** Enrichit un corps rendu en bloc ; un nouveau rendu à HTML et racine égaux le laisse tel quel (Vue n'a pas réécrit le DOM). */
function enrichirComplet(): void {
  const el = racine.value;
  if (!el) return;
  if (enrichi && enrichi.el === el && enrichi.html === html.value) return;
  enrichi = { el, html: html.value };
  enrichirBlocs(el);
}

/** Enrichit en place les blocs dont le HTML vient de changer : seuls ceux qui portent un bloc spécial ou une référence de graphique sont parcourus, les autres vont à la coloration. */
function enrichirFlux(): void {
  const el = racineFlux.value;
  if (!el) return;
  const rangs = nouveauxRangs("enrichis");
  for (const i of rangs) {
    const bloc = el.children[i];
    const h = liste.value[i]?.html ?? "";
    if (!bloc) continue;
    if (A_ENRICHIR.test(h)) {
      balayerGraphiques();
      enrichirBloc(bloc);
    } else if (h.includes("code-wrapper")) planifierColoration(bloc);
  }
}

function enrichir(): void {
  if (props.msg.isStreaming) return;
  if (enBlocs.value) enrichirFlux();
  else enrichirComplet();
}

/** Confie à la coloration les blocs qui viennent d'être figés (ou réécrits) ; le corps entier n'est jamais parcouru. */
function colorerFiges(): void {
  const el = props.msg.isStreaming ? racineFlux.value : null;
  if (!el) return;
  for (const i of nouveauxRangs("colores")) {
    const bloc = el.children[i];
    if (bloc) planifierColoration(bloc);
  }
}

onMounted(() => {
  planifierEnrichissement(enrichir);
  colorerFiges();
});
onUpdated(() => {
  enrichir();
  colorerFiges();
});
onUnmounted(() => {
  annulerEnrichissement(enrichir);
  balayerGraphiques();
});
</script>

<!-- eslint-disable vue/no-v-html -- HTML produit par le moteur Markdown : purifié (crochet de marked) ou échappé ; `v-bloc-html` pose le même HTML, un bloc de code qui grandit ne reçoit que ses nouveaux caractères. -->
<template>
  <div
    v-if="enBlocs"
    ref="racineFlux"
    v-bind="proprietaire"
    :aria-busy="props.msg.isStreaming ? 'true' : undefined"
    class="markdown-body bg-transparent"
    @click="emit('click-markdown', $event)"
  >
    <template v-for="blk in liste" :key="blk.i">
      <div v-bloc-html="blk.html" style="display: contents"></div>
    </template>
    <span v-if="caretSeul" class="elpis-stream-caret"></span>
  </div>
  <div
    v-else
    ref="racine"
    v-bind="proprietaire"
    class="markdown-body bg-transparent"
    @click="emit('click-markdown', $event)"
    v-html="html"
  ></div>
</template>
