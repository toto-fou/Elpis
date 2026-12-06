<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/composer/ZoneSaisie.vue — zone de saisie du composeur (combobox des menus « / » et « @ ») : texte (v-model:texte), élément publié au parent (focus, curseur, hauteur), touches, saisie et collage transmis ; deux lignes au moins (60 px) sur la page de nouveau chat. -->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, useTemplateRef, watch } from "vue";

const props = defineProps<{
  texte: string;
  placeholder: string;
  nouveauChat?: boolean;
  etiquette?: string;
  listeId?: string | null;
  optionActive?: string | null;
  decritPar?: string;
}>();
const emit = defineEmits<{
  "update:texte": [texte: string];
  element: [el: HTMLTextAreaElement | null];
  touche: [e: KeyboardEvent];
  saisie: [e: Event];
  colle: [e: ClipboardEvent];
}>();

const zone = useTemplateRef<HTMLTextAreaElement>("zone");
const valeur = computed({
  get: () => props.texte,
  set: (v: string) => emit("update:texte", v),
});

// Sortie de la page de nouveau chat : la hauteur posée par l'ajustement (deux lignes) est rendue à la ligne unique.
watch(
  () => props.nouveauChat,
  (nouveau) => {
    if (!nouveau && zone.value) zone.value.style.height = "";
  },
);

onMounted(() => emit("element", zone.value));
onBeforeUnmount(() => emit("element", null));
</script>

<template>
  <textarea
    ref="zone"
    v-model="valeur"
    rows="1"
    role="combobox"
    :aria-label="props.etiquette || 'Message'"
    aria-autocomplete="list"
    aria-haspopup="listbox"
    aria-multiline="true"
    :aria-describedby="props.decritPar || undefined"
    :aria-expanded="props.listeId ? 'true' : 'false'"
    :aria-controls="props.listeId || undefined"
    :aria-activedescendant="props.listeId && props.optionActive ? props.optionActive : undefined"
    :placeholder="props.placeholder"
    class="w-full bg-transparent px-3 py-2 outline-none resize-none max-h-40 text-slate-800 placeholder:text-slate-500 disabled:opacity-50 text-sm font-medium"
    :style="{ minHeight: props.nouveauChat ? '60px' : '40px' }"
    @keydown="emit('touche', $event)"
    @input="emit('saisie', $event)"
    @paste="emit('colle', $event)"
  ></textarea>
</template>
