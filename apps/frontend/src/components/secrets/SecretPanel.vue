<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/secrets/SecretPanel.vue — what opens under a secret: rotation (new write-only value), verification (scope to reread), edit, and the server's refusal. -->
<script setup lang="ts">
import type { Secret } from "@elpis/contracts";
import { computed } from "vue";

import { scopeText } from "../../features/secrets/format";
import { useSecrets } from "../../features/secrets/manager";
import { t } from "../../platform/i18n";
import SecretForm from "./SecretForm.vue";
import ValueField from "./ValueField.vue";

const props = defineProps<{ secret: Secret }>();
const g = useSecrets();
const s = computed(() => props.secret);
</script>

<template>
  <!-- eslint-disable vue/multiline-html-element-content-newline -->
  <form
    v-if="g.panel?.id === s.id && g.panel.mode === 'rotation'"
    class="elpis-secrets__ligne"
    :aria-label="t('secrets:panel.rotation_label', { name: s.name })"
    @submit.prevent="g.rotate(s.id)"
  >
    <label :for="`secret-rot-${s.id}`" class="elpis-secrets__etiq">{{ t("secrets:panel.new_value") }}</label>
    <ValueField
      :id="`secret-rot-${s.id}`"
      v-model="g.rotationValue"
      class="set-input font-mono elpis-secrets__champ"
    />
    <span class="elpis-secrets__aide">{{
      t("secrets:panel.version", { from: s.version, to: s.version + 1 })
    }}</span>
    <button type="submit" class="adm-btn adm-btn--primary adm-btn--sm" :disabled="!g.rotationValue || g.busy">
      {{ t("secrets:panel.rotation") }}
    </button>
    <button type="button" class="adm-btn adm-btn--quiet adm-btn--sm" @click="g.closePanel()">
      {{ t("secrets:panel.cancel") }}
    </button>
  </form>

  <div v-else-if="g.panel?.id === s.id && g.panel.mode === 'verifier'">
    <dl class="elpis-secrets__dl">
      <dt>{{ t("secrets:panel.used_for") }}</dt>
      <dd class="font-mono">
        <ul class="elpis-secrets__sites" :aria-label="t('secrets:sites_of', { name: s.name })">
          <li v-for="o in scopeText(s)" :key="o" class="elpis-secrets__site">{{ o }}</li>
        </ul>
      </dd>
      <dt>{{ t("secrets:panel.username") }}</dt>
      <dd class="font-mono">{{ s.username ?? "—" }}</dd>
      <dt>{{ t("secrets:panel.tls") }}</dt>
      <dd class="font-mono">{{ s.policy.tls }}</dd>
    </dl>
    <div class="elpis-secrets__ligne">
      <button
        type="button"
        class="adm-btn adm-btn--primary adm-btn--sm"
        :disabled="g.busy"
        @click="g.verify(s.id)"
      >
        {{ t("secrets:panel.verify") }}
      </button>
      <button
        v-if="g.rights(s).edit"
        type="button"
        class="adm-btn adm-tool adm-btn--sm"
        @click="g.choose(s.id, 'modifier')"
      >
        {{ t("secrets:panel.edit") }}
      </button>
      <button
        v-else-if="g.rights(s).managedBy"
        type="button"
        class="adm-btn adm-tool adm-btn--sm"
        @click="g.choose(s.id, 'gerer')"
      >
        {{ t(g.rights(s).managedBy!.label) }}
      </button>
      <button type="button" class="adm-btn adm-btn--quiet adm-btn--sm" @click="g.closePanel()">
        {{ t("secrets:panel.cancel") }}
      </button>
      <span class="elpis-secrets__aide">{{ t("secrets:panel.verify_note") }}</span>
    </div>
  </div>

  <SecretForm v-else-if="g.panel?.id === s.id && g.panel.mode === 'modifier'" mode="edition" />

  <p
    v-if="g.error?.target === s.id && !(g.panel?.id === s.id && g.panel.mode === 'modifier')"
    role="alert"
    class="elpis-secrets__refus"
  >
    {{ g.error.message }}
  </p>
</template>
