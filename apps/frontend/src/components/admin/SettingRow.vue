<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/SettingRow.vue — one setting of a console page: its words, its control, the way back to its default and what is wrong with it; the slot replaces the control. -->
<script setup lang="ts">
import { computed, useId } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { chosen, optionText, settingOf } from "../../features/admin/settings";
import type { Field, Setting } from "../../features/admin/settings";
import { t } from "../../platform/i18n";
import CheckMenu from "./CheckMenu.vue";
import ConsoleRow from "./ConsoleRow.vue";
import ConsoleSwitch from "./ConsoleSwitch.vue";
import IconChoice from "./IconChoice.vue";
import ModelPicker from "./ModelPicker.vue";
import SettingAddress from "./SettingAddress.vue";
import SettingImage from "./SettingImage.vue";
import SettingNumber from "./SettingNumber.vue";
import SettingSecret from "./SettingSecret.vue";

const props = defineProps<{ field: Field }>();
defineSlots<{ default?(props: { id: string }): unknown }>();
/** Several controls: the label names their group. */
const GROUPED: ReadonlySet<Setting["kind"]> = new Set(["chips", "right", "icon", "own"]);

const adm = useAdminDomain();
const id = useId();
const setting = settingOf(props.field);
const options = computed(() => adm.settingOptions(setting));
const grouped = GROUPED.has(setting.kind);
const value = computed({
  get: () => adm.readField(setting.field),
  set: (next) => adm.writeSetting(setting, next),
});
const usual = computed(() => adm.settingDefault(setting));
const problem = computed(() => adm.settingProblem(setting));
const who = computed(() => (setting.kind === "right" ? adm.whoHas(setting.right) : ""));
const text = computed(() =>
  Array.isArray(value.value)
    ? value.value.join(setting.kind === "area" ? "\n" : ", ")
    : String((value.value as string | null | undefined) ?? ""),
);

/** A list is read once typed: its codes are kept in lower case, its lines as they are. */
function write(event: Event, typed: boolean): void {
  const field = event.target as HTMLInputElement;
  if (!("list" in setting) || !setting.list) value.value = field.value;
  else if (typed) {
    const { list, accepts } = setting;
    const items = list === "lines" ? field.value.split("\n") : field.value.toLowerCase().split(/[\s,;]+/u);
    value.value = items.map((x) => x.trim()).filter((x) => x && (accepts?.test(x) ?? true));
    field.value = text.value;
  }
}
</script>

<template>
  <ConsoleRow
    :label="t(setting.kind === 'right' ? 'admin:settings.access' : setting.label)"
    :hint="setting.hint && t(setting.hint)"
    :for="grouped ? undefined : id"
    :data-field="field"
  >
    <slot :id="id">
      <ConsoleSwitch
        v-if="setting.kind === 'switch'"
        :id="id"
        v-model="value as boolean"
        :on-label="t('admin:settings.yes')"
        :off-label="t('admin:settings.no')"
        :aria-describedby="setting.hint && `${id}-hint`"
      />
      <SettingNumber v-else-if="setting.kind === 'number'" :id="id" v-model="value" :setting="setting" />
      <select v-else-if="setting.kind === 'choice'" :id="id" v-model="value" class="set-select">
        <option v-for="o in options" :key="o.value" :value="o.value">{{ optionText(o) }}</option>
      </select>
      <CheckMenu
        v-else-if="setting.kind === 'chips'"
        :label="t(setting.label)"
        :options="options.map((o) => ({ value: o.value, text: optionText(o) }))"
        :chosen="chosen(value)"
        @toggle="adm.toggleOption(setting, $event)"
      />
      <template v-else-if="setting.kind === 'right'">
        <span class="sv-value" :title="who">{{ who }}</span>
        <button type="button" class="adm-link" @click="adm.goSetting('rights', field)">
          {{ t("common:actions.edit") }}
        </button>
      </template>
      <SettingAddress
        v-else-if="setting.kind === 'address'"
        :id="id"
        v-model="value as string"
        :field="field"
        :placeholder="setting.placeholder ? t(setting.placeholder) : setting.example"
      />
      <SettingSecret v-else-if="setting.kind === 'secret'" :id="id" :field="field" />
      <ModelPicker v-else-if="setting.kind === 'model'" :id="id" v-model="value as string" :field="field" />
      <SettingImage
        v-else-if="setting.kind === 'image'"
        :id="id"
        v-model="value as string"
        :crop="setting.crop"
      />
      <IconChoice v-else-if="setting.kind === 'icon'" v-model="value as string" />
      <template v-else-if="setting.kind === 'color'">
        <input :id="id" v-model="value" type="color" class="sv-color" />
        <span class="adm-unit">{{ value }}</span>
      </template>
      <component
        :is="setting.kind === 'area' ? 'textarea' : 'input'"
        v-else-if="setting.kind === 'text' || setting.kind === 'area'"
        :id="id"
        :type="setting.kind === 'text' ? 'text' : undefined"
        :rows="setting.kind === 'area' ? 3 : undefined"
        :class="[
          setting.kind === 'area' ? 'set-textarea' : 'set-input sv-medium',
          { 'sv-code': !setting.prose },
        ]"
        :value="text"
        :placeholder="setting.placeholder ? t(setting.placeholder) : setting.example"
        :spellcheck="!!setting.prose"
        autocomplete="off"
        :aria-describedby="setting.hint && `${id}-hint`"
        @input="write($event, false)"
        @change="write($event, true)"
      />
    </slot>
    <button
      v-if="usual"
      type="button"
      class="sv-usual"
      :title="t('admin:settings.restore', { value: usual })"
      @click="adm.restoreSetting(setting)"
    >
      <i class="ph ph-arrow-counter-clockwise" aria-hidden="true"></i>{{ usual }}
    </button>
    <p v-if="problem" class="sv-problem" role="alert">
      <i class="ph ph-warning" aria-hidden="true"></i>{{ problem }}
    </p>
  </ConsoleRow>
</template>
