<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ModelAccess.vue — servers open to an account or a group and its right to manage the models: rows of the access form in both editors. -->
<script setup lang="ts">
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { t } from "../../platform/i18n";

const props = defineProps<{ group?: boolean }>();
const adm = useAdminDomain();
const form = computed(() => (props.group ? adm.groupEdit : adm.userEdit));

/** Choices of an account, which follows its groups by default, then of a group: value, text, tooltip. */
const SERVERS = {
  account: [
    ["inherit", "admin:accounts.servers_option.inherit", "admin:accounts.servers_option.inherit_title"],
    ["all", "admin:accounts.servers_option.all", "admin:accounts.servers_option.all_title"],
    ["list", "admin:accounts.servers_option.list", "admin:accounts.servers_option.list_title"],
  ],
  group: [
    ["inherit", "admin:groups.editor.rule.none", "admin:groups.editor.servers_rule.none_help"],
    ["all", "admin:accounts.servers_option.all", "admin:groups.editor.servers_rule.all_help"],
    ["list", "admin:accounts.servers_option.list", "admin:accounts.servers_option.list_title"],
  ],
} as const;
const MODELS = {
  account: [
    ["inherit", "admin:accounts.models_option.inherit", "admin:accounts.models_option.inherit_title"],
    ["allow", "admin:accounts.models_option.allow", "admin:accounts.models_option.allow_title"],
    ["deny", "admin:accounts.models_option.deny", "admin:accounts.models_option.deny_title"],
  ],
  group: [
    ["inherit", "admin:groups.editor.rule.none", "admin:groups.editor.models_rule.none_help"],
    ["allow", "admin:accounts.models_option.allow", "admin:groups.editor.models_rule.allow_help"],
    ["deny", "admin:accounts.models_option.deny", "admin:accounts.models_option.deny_title"],
  ],
} as const;
</script>

<template>
  <template v-if="form">
    <span class="adm-form__label">{{ t("admin:accounts.servers_label") }}</span>
    <div class="adm-form__ctrl" data-llm-access-servers>
      <div
        class="adm-seg adm-seg--sm adm-seg--plein"
        role="group"
        :aria-label="t('admin:accounts.servers_label')"
      >
        <button
          v-for="[mode, text, help] in SERVERS[group ? 'group' : 'account']"
          :key="mode"
          type="button"
          :title="t(help)"
          :class="['adm-seg__btn', form.engineMode === mode ? 'is-active' : '']"
          :aria-pressed="form.engineMode === mode ? 'true' : 'false'"
          @click="form.engineMode = mode"
        >
          {{ t(text) }}
        </button>
      </div>
      <div v-if="form.engineMode === 'list'" class="adm-checks" data-llm-access-list>
        <div v-if="!adm.admLlmAccessOptions.length" class="adm-checks__empty">
          {{ t("admin:accounts.group_rule.no_server") }}
        </div>
        <label
          v-for="e in adm.admLlmAccessOptions"
          :key="e.key"
          class="adm-checks__item"
          :title="e.base_url || e.provider_type"
        >
          <input
            v-model="form.engineKeys"
            type="checkbox"
            :value="e.key"
            class="w-4 h-4 rounded border-slate-300 text-blue-600"
          />
          <span class="truncate">{{ e.label }}</span>
          <span class="adm-checks__meta">{{
            e.enabled ? e.provider_type : t("admin:accounts.engine_disabled")
          }}</span>
        </label>
      </div>
      <span
        v-if="form.engineMode === 'list' && adm.admLlmAccessOptions.length && !form.engineKeys.length"
        class="adm-field__warn"
        >{{ t("admin:accounts.no_server_checked") }}</span
      >
    </div>
    <span class="adm-form__label" :title="t('admin:accounts.models_title')">{{
      t("admin:accounts.col.models")
    }}</span>
    <div class="adm-form__ctrl" data-llm-access-manage>
      <div
        class="adm-seg adm-seg--sm adm-seg--plein"
        role="group"
        :aria-label="t(group ? 'admin:groups.editor.models_aria' : 'admin:accounts.manage_models')"
      >
        <button
          v-for="[right, text, help] in MODELS[group ? 'group' : 'account']"
          :key="right"
          type="button"
          :title="t(help)"
          :class="['adm-seg__btn', form.manage === right ? 'is-active' : '']"
          :aria-pressed="form.manage === right ? 'true' : 'false'"
          @click="form.manage = right"
        >
          {{ t(text) }}
        </button>
      </div>
    </div>
  </template>
</template>
