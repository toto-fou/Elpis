<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/GroupEditor.vue — editor of a group (or a new group) unfolded under its row: name, members access ... -->
<script setup lang="ts">
import type { CompteConsole } from "@elpis/contracts";
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import type { DisplayedGroup } from "../../features/admin/state";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";

const props = defineProps<{ group: DisplayedGroup | null; sso: readonly string[] }>();
const adm = useAdminDomain();
const ARROW = "›";
const key = computed(() => (props.group ? String(props.group.id) : "nouveau"));

const SERVER_OPTIONS = [
  ["inherit", "admin:groups.editor.rule.none", "admin:groups.editor.servers_rule.none_help"],
  ["all", "admin:groups.editor.servers_rule.all", "admin:groups.editor.servers_rule.all_help"],
  ["list", "admin:groups.editor.servers_rule.list", "admin:groups.editor.servers_rule.list_help"],
] as const satisfies readonly (readonly [string, TextKey, TextKey])[];
const MODEL_OPTIONS = [
  ["inherit", "admin:groups.editor.rule.none", "admin:groups.editor.models_rule.none_help"],
  ["allow", "admin:groups.editor.models_rule.allow", "admin:groups.editor.models_rule.allow_help"],
  ["deny", "admin:groups.editor.models_rule.deny", "admin:groups.editor.models_rule.deny_help"],
] as const satisfies readonly (readonly [string, TextKey, TextKey])[];

/** Other groups of the account, to the right of its row. */
function otherGroups(u: CompteConsole): string {
  return u.group_ids
    .filter((id) => id !== props.group?.id)
    .map((id) => adm.groupsList.find((g) => g.id === id)?.name ?? "")
    .filter(Boolean)
    .join(", ");
}
</script>

<template>
  <form
    v-if="adm.groupEdit"
    class="adm-user-edit"
    role="group"
    :aria-label="
      group ? t('admin:groups.editor.aria_edit', { name: group.name }) : t('admin:groups.editor.aria_new')
    "
    data-group-edit
    @submit.prevent="adm.saveGroupEdit"
    @keydown.esc.stop="adm.closeGroupEdit"
  >
    <div class="adm-user-edit__grid">
      <section class="adm-form" :aria-label="t('admin:groups.editor.group')">
        <h4 class="adm-form__tete">{{ t("admin:groups.editor.group") }}</h4>
        <label class="adm-form__label" :for="'ge-nom-' + key">{{ t("admin:groups.editor.name") }}</label>
        <div class="adm-form__ctrl">
          <input
            :id="'ge-nom-' + key"
            v-model="adm.groupEdit.name"
            type="text"
            class="set-input"
            :placeholder="t('admin:groups.editor.name_placeholder')"
            data-group-nom
          />
        </div>
        <label class="adm-form__label" :for="'ge-desc-' + key">{{
          t("admin:groups.editor.description")
        }}</label>
        <div class="adm-form__ctrl">
          <input
            :id="'ge-desc-' + key"
            v-model="adm.groupEdit.description"
            type="text"
            class="set-input"
            :placeholder="t('admin:groups.editor.optional')"
          />
        </div>
        <template v-if="sso.length">
          <span class="adm-form__label">{{ t("admin:groups.editor.sso") }}</span>
          <div class="adm-form__ctrl">
            <div class="adm-form__ligne" data-group-sso>
              <span
                v-for="x in sso"
                :key="x"
                class="adm-pill font-mono"
                :title="t('admin:groups.editor.sso_group_help')"
                >{{ x }}</span
              >
              <button
                type="button"
                class="adm-link"
                :title="t('admin:groups.editor.sso_settings_title')"
                @click="adm.goAdminPage('oidc')"
              >
                {{ t("admin:groups.editor.mapping") }}
              </button>
            </div>
          </div>
        </template>
      </section>

      <section class="adm-form" :aria-label="t('admin:groups.editor.member_access')" data-llm-access>
        <h4 class="adm-form__tete">{{ t("admin:groups.editor.member_access") }}</h4>
        <span class="adm-form__label">{{ t("admin:groups.editor.servers") }}</span>
        <div class="adm-form__ctrl" data-llm-access-servers>
          <div
            class="adm-seg adm-seg--sm adm-seg--plein"
            role="group"
            :aria-label="t('admin:groups.editor.servers')"
          >
            <button
              v-for="o in SERVER_OPTIONS"
              :key="o[0]"
              type="button"
              :title="t(o[2])"
              :class="['adm-seg__btn', adm.groupEdit.engineMode === o[0] ? 'is-active' : '']"
              :aria-pressed="adm.groupEdit.engineMode === o[0] ? 'true' : 'false'"
              @click="adm.groupEdit.engineMode = o[0]"
            >
              {{ t(o[1]) }}
            </button>
          </div>
          <div v-if="adm.groupEdit.engineMode === 'list'" class="adm-checks" data-llm-access-list>
            <div v-if="!adm.admLlmAccessOptions.length" class="adm-checks__empty">
              {{ t("admin:groups.editor.no_server") }}
            </div>
            <label
              v-for="e in adm.admLlmAccessOptions"
              :key="e.key"
              class="adm-checks__item"
              :title="e.base_url || e.provider_type"
            >
              <input
                v-model="adm.groupEdit.engineKeys"
                type="checkbox"
                :value="e.key"
                class="w-4 h-4 rounded border-slate-300 text-blue-600"
              />
              <span class="truncate">{{ e.label }}</span>
              <span class="adm-checks__meta">{{
                e.enabled ? e.provider_type : t("admin:groups.editor.disabled")
              }}</span>
            </label>
          </div>
          <span
            v-if="
              adm.groupEdit.engineMode === 'list' &&
              adm.admLlmAccessOptions.length &&
              !adm.groupEdit.engineKeys.length
            "
            class="adm-field__warn"
            >{{ t("admin:groups.editor.no_server_checked") }}</span
          >
        </div>
        <span class="adm-form__label" :title="t('admin:groups.editor.models_title')">{{
          t("admin:groups.editor.models")
        }}</span>
        <div class="adm-form__ctrl" data-llm-access-manage>
          <div
            class="adm-seg adm-seg--sm adm-seg--plein"
            role="group"
            :aria-label="t('admin:groups.editor.models_aria')"
          >
            <button
              v-for="o in MODEL_OPTIONS"
              :key="o[0]"
              type="button"
              :title="t(o[2])"
              :class="['adm-seg__btn', adm.groupEdit.manage === o[0] ? 'is-active' : '']"
              :aria-pressed="adm.groupEdit.manage === o[0] ? 'true' : 'false'"
              @click="adm.groupEdit.manage = o[0]"
            >
              {{ t(o[1]) }}
            </button>
          </div>
        </div>
        <span aria-hidden="true"></span>
        <div class="adm-form__ctrl">
          <span class="adm-ordre" :title="t('admin:groups.editor.order_help')"
            >{{ t("admin:groups.editor.order") }} <b>{{ t("admin:groups.editor.order_account") }}</b>
            {{ ARROW }} <b>{{ t("admin:groups.editor.order_groups") }}</b> {{ ARROW }}
            <b>{{ t("admin:groups.editor.order_all") }}</b></span
          >
          <p v-if="adm.groupEditOwnRules.length" class="adm-alerte" data-regles-propres>
            {{
              t("admin:groups.editor.own_rules", {
                rules: adm.groupEditOwnRules.join(t("common:errors.validation_join")),
              })
            }}
          </p>
        </div>
      </section>

      <section class="adm-form" :aria-label="t('admin:groups.editor.members')">
        <h4 class="adm-form__tete">
          {{ t("admin:groups.editor.members") }}
          <span class="tabular-nums" data-group-nb
            >{{ adm.groupEdit.membres.length }} / {{ adm.usersList.length }}</span
          >
        </h4>
        <div class="adm-form__plein">
          <input
            v-model="adm.groupEditFilter"
            type="search"
            class="set-input"
            :placeholder="t('admin:groups.editor.filter_placeholder')"
            :aria-label="t('admin:groups.editor.filter_aria')"
          />
          <div
            class="adm-checks adm-checks--defile"
            role="group"
            :aria-label="t('admin:groups.editor.members')"
            data-group-membres
          >
            <div v-if="!adm.groupEditAccounts.length" class="adm-checks__empty">
              {{ t("admin:groups.editor.no_account") }}
            </div>
            <label v-for="u in adm.groupEditAccounts" :key="u.id" class="adm-checks__item">
              <input
                v-model="adm.groupEdit.membres"
                type="checkbox"
                :value="u.id"
                class="w-4 h-4 rounded border-slate-300 text-blue-600"
              />
              <span class="truncate">{{ u.username }}</span>
              <span v-if="u.is_admin === 1" class="adm-pill elpis-role-admin-badge">{{
                t("admin:groups.editor.role_admin")
              }}</span>
              <span v-else-if="u.is_admin === 2" class="adm-pill adm-pill--mod">{{
                t("admin:groups.editor.role_moderator")
              }}</span>
              <span
                v-if="u.llm_engine_keys !== null || u.llm_can_manage_models !== null"
                class="adm-pill adm-pill--propre"
                :title="t('admin:groups.editor.own_rule_title')"
                >{{ t("admin:groups.editor.own") }}</span
              >
              <span v-if="u.identity" class="adm-pill">{{ t("admin:groups.editor.sso") }}</span>
              <span class="adm-checks__meta" :title="t('admin:groups.editor.other_groups')">{{
                otherGroups(u)
              }}</span>
            </label>
          </div>
        </div>
      </section>
    </div>
    <div class="adm-user-edit__foot">
      <button
        v-if="group"
        type="button"
        class="adm-btn adm-btn--quiet adm-btn--danger-quiet"
        data-group-supprimer
        @click="adm.confirmDeleteGroup(group)"
      >
        <i class="ph ph-trash" aria-hidden="true"></i> {{ t("common:actions.delete") }}
      </button>
      <span class="adm-users__muted">{{ adm.groupEditDirty ? t("admin:groups.editor.unsaved") : "" }}</span>
      <button type="button" class="adm-btn adm-btn--quiet" @click="adm.closeGroupEdit">
        {{ t("common:actions.cancel") }}
      </button>
      <button
        type="submit"
        class="adm-btn adm-btn--primary"
        :disabled="!adm.groupEditDirty || !adm.groupEdit.name.trim() || adm.groupEdit.saving"
      >
        {{
          adm.groupEdit.saving
            ? t("admin:groups.editor.saving")
            : group
              ? t("common:actions.save")
              : t("common:actions.create")
        }}
      </button>
    </div>
  </form>
</template>
