<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/EngineRow.vue — an LLM engine of the list: how it is doing and, once unfolded, where it is, its key, its model and what it says of itself; what it does not say is given by hand. -->
<script setup lang="ts">
import { computed, onMounted, useId } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { addressesOf, factsOf, fieldsOf, LOCAL_TYPES, MAIN_ENGINE } from "../../features/admin/engines";
import { NEW_ROW } from "../../features/admin/form-list";
import { engineStatus } from "../../features/admin/services";
import type { Field } from "../../features/admin/settings";
import { t } from "../../platform/i18n";
import ConsoleRow from "./ConsoleRow.vue";
import FoldRow from "./FoldRow.vue";
import ModelPicker from "./ModelPicker.vue";
import SettingAddress from "./SettingAddress.vue";
import SettingSecret from "./SettingSecret.vue";
import StatusText from "./StatusText.vue";

const props = defineProps<{ id: string }>();
const adm = useAdminDomain();
const dom = useId();
const f = fieldsOf(props.id);
const main = props.id === MAIN_ENGINE;
const edited = (field: Field) =>
  computed<string>({
    get: () => String((adm.readField(field) as string | number | null | undefined) ?? ""),
    set: (next) => adm.writeField(field, next),
  });
const address = edited(f.address);
const model = edited(f.model);

const status = computed(() => engineStatus(adm, props.id));
const reply = computed(() => adm.engineReply(props.id));
const report = computed(() => reply.value?.report);
const facts = computed(() => (reply.value?.ok && report.value ? factsOf(report.value) : ""));
const type = computed(() => String(adm.readField(f.type!) || "generic"));
/** Values given by hand: those the engine was asked for and did not say, or that were given before. */
const byHand = computed(() => {
  const state = adm.probes[f.address]?.state;
  const asked = !!state && state !== "busy";
  const given = (field: Field | undefined, said: unknown): boolean =>
    !!field && ((asked && !said) || !!adm.readField(field));
  return {
    type: asked && !reply.value?.recognized,
    context: LOCAL_TYPES.includes(type.value) && given(f.context, report.value?.contexte),
    models: given(f.models, reply.value?.models.length),
  };
});

onMounted(() => {
  if (props.id === NEW_ROW) globalThis.document.getElementById(`${dom}-address`)?.focus();
});
</script>

<template>
  <FoldRow group="engines" :open="adm.openedEngine === id" eager @update:open="adm.showEngine(id, $event)">
    <template #head>
      <b
        >{{ adm.engineName(id)
        }}<span v-if="main" class="adm-pill" :title="t('admin:engines.by_default_help')">{{
          t("admin:settings.default")
        }}</span></b
      >
      <code>{{ address }}</code>
      <StatusText :status="status" :title="status.text" />
    </template>
    <ConsoleRow
      :label="t('admin:settings.address')"
      :hint="t('admin:engines.address_help')"
      :for="`${dom}-address`"
      :data-field="f.address"
    >
      <SettingAddress
        :id="`${dom}-address`"
        v-model="address"
        :field="f.address"
        :placeholder="t('admin:engines.address_example')"
        :known="main ? undefined : adm.knownProviders"
      />
    </ConsoleRow>
    <ConsoleRow
      v-if="byHand.type"
      :label="t('admin:settings.engines.type')"
      :for="`${dom}-type`"
      :data-field="f.type"
    >
      <select
        :id="`${dom}-type`"
        class="set-select"
        :value="type"
        @change="adm.writeField(f.type!, ($event.target as HTMLSelectElement).value)"
      >
        <option v-for="o in adm.engineTypes(id)" :key="o.value" :value="o.value">{{ o.name }}</option>
      </select>
    </ConsoleRow>
    <ConsoleRow v-if="f.name" :label="t('admin:engines.name')" :for="`${dom}-name`" :data-field="f.name">
      <input
        :id="`${dom}-name`"
        type="text"
        class="set-input sv-medium"
        :value="adm.readField(f.name)"
        :placeholder="adm.typeLabel(type)"
        autocomplete="off"
        @input="adm.writeField(f.name, ($event.target as HTMLInputElement).value)"
      />
    </ConsoleRow>
    <ConsoleRow :label="t('admin:settings.key')" :for="`${dom}-key`" :data-field="f.key">
      <SettingSecret :id="`${dom}-key`" :field="f.key!" />
      <p v-if="adm.engineKeyProblem(id)" class="sv-problem">
        <i class="ph ph-warning" aria-hidden="true"></i>{{ adm.engineKeyProblem(id) }}
      </p>
    </ConsoleRow>
    <ConsoleRow :label="t('admin:settings.model')" :for="`${dom}-model`" :data-field="f.model">
      <ModelPicker :id="`${dom}-model`" v-model="model" :field="f.model" />
    </ConsoleRow>
    <ConsoleRow
      v-if="byHand.models"
      :label="t('admin:engines.models')"
      :hint="t('admin:engines.models_help')"
      :for="`${dom}-models`"
      :data-field="f.models"
    >
      <textarea
        :id="`${dom}-models`"
        class="set-textarea sv-code"
        rows="3"
        :value="adm.readField(f.models!) as string"
        spellcheck="false"
        @input="adm.writeField(f.models!, ($event.target as HTMLTextAreaElement).value)"
      ></textarea>
    </ConsoleRow>
    <ConsoleRow
      v-if="byHand.context"
      :label="t('admin:engines.context_label')"
      :hint="t('admin:engines.context_help')"
      :for="`${dom}-context`"
      :data-field="f.context"
    >
      <input
        :id="`${dom}-context`"
        type="number"
        min="0"
        step="1024"
        class="set-input adm-num"
        :value="adm.readField(f.context!) || ''"
        @input="adm.writeField(f.context!, Number(($event.target as HTMLInputElement).value) || null)"
      />
      <span class="adm-unit">{{ t("admin:units.token", { count: 2 }) }}</span>
    </ConsoleRow>
    <ConsoleRow v-if="facts" :label="t('admin:settings.model_read')" :hint="addressesOf(report!)">
      <span class="sv-facts">{{ facts }}</span>
    </ConsoleRow>
    <div v-if="!main" class="sv-foot">
      <button
        type="button"
        class="adm-btn adm-btn--quiet adm-btn--danger-quiet"
        @click="adm.removeEngine(id)"
      >
        <i class="ph ph-trash" aria-hidden="true"></i>{{ t("admin:engines.remove") }}
      </button>
    </div>
  </FoldRow>
</template>
