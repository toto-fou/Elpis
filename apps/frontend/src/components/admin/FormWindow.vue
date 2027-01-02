<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/FormWindow.vue — window that asks for a few things over the page: its fields, Cancel and the button that sends them; Enter sends, Escape or a click beside closes. -->
<script setup lang="ts">
import { useLayer } from "../../utils/layers";
import { t } from "../../platform/i18n";
import ModalWindow from "../common/ModalWindow.vue";

/** `action`: words of the button; `ready`: the fields can be sent; `refusal`: why they were not taken. */
const props = defineProps<{
  open: boolean;
  title: string;
  hint?: string;
  action: string;
  ready: boolean;
  refusal?: string;
}>();
const emit = defineEmits<{ close: []; send: [] }>();
useLayer(
  () => props.open,
  () => emit("close"),
);
</script>

<template>
  <Transition name="modal">
    <ModalWindow v-if="open" card="max-w-sm" tabindex="-1" :aria-label="title" @close="emit('close')">
      <form class="fw-form" autocomplete="off" @submit.prevent="ready && emit('send')">
        <h2>{{ title }}</h2>
        <p v-if="hint" class="adm-card__hint">{{ hint }}</p>
        <slot></slot>
        <p v-if="refusal" class="adm-field__warn" role="alert">{{ refusal }}</p>
        <div class="fw-form__acts">
          <button type="button" class="adm-btn adm-btn--quiet" @click="emit('close')">
            {{ t("common:actions.cancel") }}
          </button>
          <button type="submit" class="adm-btn adm-btn--primary" :disabled="!ready">{{ action }}</button>
        </div>
      </form>
    </ModalWindow>
  </Transition>
</template>
