<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/secrets/SecretForm.vue — form of a secret (create or edit): name as a slug checked while typing, type, sites (editable list), user, write-only value, tls, policy. -->
<script setup lang="ts">
import { computed, ref, useId } from "vue";

import { CREATABLE_KINDS, usesOrigins, formVerdict } from "../../features/secrets/format";
import { useSecrets } from "../../features/secrets/manager";
import { t } from "../../platform/i18n";
import SecretSites from "./SecretSites.vue";
import ValueField from "./ValueField.vue";

const props = defineProps<{ mode: "creation" | "edition" }>();
const g = useSecrets();
const id = useId();
const f = computed(() => (props.mode === "creation" ? g.creating : g.editing));
const verdict = computed(() => (f.value ? formVerdict(f.value) : null));
const attempted = ref(false);
const targetId = computed(() => (props.mode === "creation" ? "nouveau" : (f.value?.id ?? null)));
const refusal = computed(() => (g.error && g.error.target === targetId.value ? g.error.message : ""));

// Slug, origins and the value an expansion requires are flagged while typing; an empty field on submit.
function fieldError(field: "name" | "origins" | "username" | "value"): string {
  const e = verdict.value?.errors[field];
  if (!e || !f.value) return "";
  const filled: Record<typeof field, boolean> = {
    name: f.value.name !== "",
    origins: f.value.origins.trim() !== "",
    username: true,
    value: f.value.value !== "" || !!verdict.value?.requiredValueReason,
  };
  return attempted.value || filled[field] ? e : "";
}

async function onSubmit(): Promise<void> {
  attempted.value = true;
  if (await g.save(f.value)) attempted.value = false;
}

function onCancel(): void {
  if (props.mode === "creation") g.cancelCreation();
  else g.closePanel();
}
</script>

<template>
  <form
    v-if="f"
    class="elpis-secret-form"
    :aria-label="
      mode === 'creation'
        ? t('secrets:form.new_label')
        : t('secrets:form.edit_label', { name: f.before?.name ?? '' })
    "
    novalidate
    data-formulaire-secret
    @submit.prevent="onSubmit"
  >
    <div class="elpis-secret-form__grille">
      <label :for="`${id}-name`">{{ t("secrets:form.name") }}</label>
      <div>
        <input
          :id="`${id}-name`"
          v-model.trim="f.name"
          class="set-input font-mono"
          maxlength="48"
          autocomplete="off"
          spellcheck="false"
          :placeholder="t('secrets:form.name_placeholder')"
          :aria-invalid="fieldError('name') ? 'true' : undefined"
          :aria-describedby="fieldError('name') ? `${id}-name-e` : undefined"
          data-champ="name"
        />
        <p v-if="fieldError('name')" :id="`${id}-name-e`" class="elpis-secret-form__err font-mono">
          {{ fieldError("name") }}
        </p>
      </div>

      <label :for="`${id}-kind`">{{ t("secrets:form.kind") }}</label>
      <select
        :id="`${id}-kind`"
        v-model="f.kind"
        class="set-select font-mono"
        :disabled="mode === 'edition'"
        data-champ="kind"
      >
        <option v-for="k in CREATABLE_KINDS" :key="k" :value="k">{{ k }}</option>
      </select>

      <template v-if="usesOrigins(f.kind)">
        <span :id="`${id}-scope-l`" :title="t('secrets:form.sites_hint')">{{ t("secrets:form.sites") }}</span>
        <div>
          <SecretSites v-model="f.origins" :id-base="`${id}-scope`" :error="fieldError('origins')" />
        </div>
      </template>

      <label :for="`${id}-ident`">{{ t("secrets:form.username") }}</label>
      <div>
        <input
          :id="`${id}-ident`"
          v-model="f.username"
          class="set-input font-mono"
          autocomplete="off"
          spellcheck="false"
          :aria-invalid="fieldError('username') ? 'true' : undefined"
          data-champ="user"
        />
        <p v-if="fieldError('username')" class="elpis-secret-form__err">{{ fieldError("username") }}</p>
      </div>

      <label :for="`${id}-value`">{{ t("secrets:form.value") }}</label>
      <div>
        <ValueField
          :id="`${id}-value`"
          v-model="f.value"
          class="set-input font-mono"
          :placeholder="mode === 'edition' ? t('secrets:form.value_unchanged') : ''"
          :title="
            mode === 'edition' ? t('secrets:form.value_hint_edit') : t('secrets:form.value_hint_write_only')
          "
          :aria-invalid="fieldError('value') ? 'true' : undefined"
          :aria-describedby="fieldError('value') ? `${id}-value-e` : undefined"
          data-champ="value"
        />
        <p v-if="fieldError('value')" :id="`${id}-value-e`" class="elpis-secret-form__err">
          {{ fieldError("value") }}
        </p>
      </div>

      <template v-if="usesOrigins(f.kind)">
        <label :for="`${id}-tls`">{{ t("secrets:form.tls") }}</label>
        <select :id="`${id}-tls`" v-model="f.tls" class="set-select font-mono" data-champ="tls">
          <option value="strict">{{ t("secrets:form.tls_strict") }}</option>
          <option value="insecure">{{ t("secrets:form.tls_insecure") }}</option>
        </select>
      </template>

      <span :id="`${id}-pol`">{{ t("secrets:form.policy") }}</span>
      <div class="elpis-secret-form__politique" role="group" :aria-labelledby="`${id}-pol`">
        <label :title="t('secrets:form.subagents_hint')">
          <input v-model="f.subagents" type="checkbox" data-champ="subagents" />
          {{ t("secrets:form.subagents") }}
        </label>
        <label :title="t('secrets:form.routines_hint')">
          <input v-model="f.routines" type="checkbox" data-champ="routines" />
          {{ t("secrets:form.routines") }}
        </label>
      </div>
    </div>

    <p v-if="refusal" role="alert" class="elpis-secret-form__refus">{{ refusal }}</p>
    <div class="elpis-secret-form__actions">
      <button type="submit" class="adm-btn adm-btn--primary adm-btn--sm" :disabled="g.busy">
        {{ mode === "creation" ? t("secrets:form.create") : t("secrets:form.save") }}
      </button>
      <button type="button" class="adm-btn adm-btn--quiet adm-btn--sm" @click="onCancel">
        {{ t("secrets:form.cancel") }}
      </button>
    </div>
  </form>
</template>
