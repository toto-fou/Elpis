<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/secrets/ValueField.vue — input of a secret value: masked, not copyable, ignored by password managers (text field masked by CSS, type password only where that masking does not exist). -->
<script setup lang="ts">
const value = defineModel<string>({ required: true });

// A `password` field in a form removed after the call would offer the value as the Elpis password.
const cssMask =
  typeof CSS === "undefined" ||
  typeof CSS.supports !== "function" ||
  CSS.supports("-webkit-text-security", "disc");
</script>

<template>
  <input
    v-model="value"
    :type="cssMask ? 'text' : 'password'"
    class="elpis-valeur-secrete"
    autocomplete="off"
    autocapitalize="off"
    spellcheck="false"
    translate="no"
    data-1p-ignore
    data-lpignore="true"
    data-bwignore
    data-form-type="other"
    @copy.prevent
    @cut.prevent
    @dragstart.prevent
  />
</template>
