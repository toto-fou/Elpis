<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/BarreComposeur.vue — rangée du composeur sous la saisie : « + » (catalogue), micro et puces d'état à gauche ; menu du modèle et Envoyer à droite ; sous 420 px, libellés abrégés et puces sur la ligne suivante. -->
<script setup lang="ts">
import { useTemplateRef } from "vue";

import { suivreEtroit } from "../../../features/chat/page/largeur";
import BoutonsEnvoi from "./BoutonsEnvoi.vue";
import MenuModele from "./MenuModele.vue";
import OutilsSaisie from "./OutilsSaisie.vue";
import ProgressionModele from "./ProgressionModele.vue";
import PucesComposeur from "./PucesComposeur.vue";

const etroit = suivreEtroit(useTemplateRef<HTMLDivElement>("rangee"), 420);
</script>

<template>
  <div ref="rangee" class="flex flex-wrap items-center w-full gap-1" data-barre-composeur>
    <OutilsSaisie />
    <PucesComposeur :etroit="etroit" :class="etroit ? 'order-last basis-full' : ''" />
    <div class="flex-1"></div>
    <ProgressionModele />
    <MenuModele :etroit="etroit" />
    <BoutonsEnvoi />
  </div>
</template>
