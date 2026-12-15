<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/McpDetail.vue — right pane of the MCP manager: header (state, Test, Save), unsaved-changes guard, panel, fields, deletion. -->
<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";

import { useSettingsDomain } from "../../features/settings/domain";
import { MCP_ICONS, MCP_TEMPLATES, mcpTypeLabel } from "../../features/settings/mcp";
import { t } from "../../platform/i18n";
import McpFields from "./McpFields.vue";
import McpStatus from "./McpStatus.vue";

const settings = useSettingsDomain();
const admin = computed(() => settings.user?.role === "admin");
const f = computed(() => settings.mcpForm);
const shared = computed(() => f.value?.scope === "partage");
const fresh = computed(() => !!f.value && !f.value.id);
const editable = computed(() => !shared.value || admin.value);
const modifiable = computed(() => editable.value && f.value?.type !== "stdio");
const testKey = computed(() => f.value?.id || "nouveau");
const test = computed(() => settings.mcpTests[testKey.value]);
const secretHint = computed(() => /\b40[13]\b/.test(test.value?.msg ?? ""));
const sharedServer = computed(() =>
  shared.value && f.value?.id ? settings.sharedMcpServers.find((s) => s.id === f.value?.id) : undefined,
);
const inactive = computed(() => !!sharedServer.value && !sharedServer.value.enabled);
const verb = computed(() => (shared.value ? t("settings:mcp.detail.unpublish") : t("common:actions.delete")));
const saveLabel = computed(() =>
  settings.mcpBusy
    ? t("settings:mcp.detail.saving")
    : fresh.value
      ? shared.value
        ? t("settings:mcp.detail.publish")
        : t("common:actions.add")
      : t("common:actions.save"),
);
const canSave = computed(() => settings.mcpDirty && !settings.mcpBusy);
const root = ref<HTMLElement | null>(null);
const guardButton = ref<HTMLButtonElement | null>(null);
const deleteButton = ref<HTMLButtonElement | null>(null);

// Focus is never lost: the guard and the confirmation take it, then give it back to the chosen row or the original button.
watch(
  () => settings.mcpGuard,
  (g, previous) => {
    if (g) void nextTick(() => guardButton.value?.focus());
    else if (previous && settings.showMcpManagerModal)
      void nextTick(() =>
        root.value
          ?.closest("[role=dialog]")
          ?.querySelector<HTMLElement>('[data-mcp-ligne][aria-current="true"]')
          ?.focus(),
      );
  },
);
watch(
  () => settings.mcpConfirming,
  (c, previous) => {
    if (!c && previous && settings.mcpSel) void nextTick(() => deleteButton.value?.focus());
  },
);

// The same button asks, then confirms, without moving; a double-click does not count as confirmation.
let requestedAt = 0;
function remove(): void {
  if (!settings.mcpConfirming) {
    requestedAt = Date.now();
    settings.mcpRequestDelete();
  } else if (Date.now() - requestedAt >= 400) void settings.mcpDelete();
}

async function save(): Promise<void> {
  if (!canSave.value) return;
  if (!(await settings.mcpSave()) && Object.keys(settings.mcpErrors).length)
    void nextTick(() => root.value?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
}
</script>

<template>
  <section ref="root" class="flex flex-col min-w-0 min-h-0">
    <template v-if="f">
      <div class="relative flex flex-wrap items-center gap-3 px-5 py-3.5 border-b border-slate-200">
        <span
          class="w-10 h-10 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center shrink-0"
        >
          <i
            class="ph text-xl"
            :class="fresh ? 'ph-plus' : MCP_ICONS[f.type] || 'ph-globe'"
            aria-hidden="true"
          ></i>
        </span>
        <div class="flex-1 min-w-[140px]">
          <h4 class="text-base font-semibold text-slate-800 truncate">
            {{ f.name || t("settings:mcp.new_server") }}
          </h4>
          <p class="text-xs text-slate-500 flex items-center gap-1">
            <i v-if="shared" class="ph ph-users-three" aria-hidden="true"></i>
            {{ shared ? t("settings:mcp.detail.shared") : t("settings:mcp.list.mine") }} ·
            {{ mcpTypeLabel(f.type)
            }}<template v-if="inactive"> · {{ t("settings:mcp.state.disabled") }}</template>
          </p>
        </div>
        <div class="flex items-center gap-2">
          <span v-if="modifiable" aria-live="polite"
            ><McpStatus :id="testKey" dot :long="!(test && test.ok === false)"
          /></span>
          <button
            v-if="modifiable"
            type="button"
            class="adm-btn adm-tool"
            :disabled="!!test?.busy"
            :title="t('settings:mcp.detail.test_title')"
            @click="settings.mcpRunTest()"
          >
            <i class="ph" :class="test?.busy ? 'ph-spinner' : 'ph-plugs-connected'" aria-hidden="true"></i>
            {{ t("settings:test") }}
          </button>
          <button
            v-if="modifiable"
            type="button"
            class="adm-btn elpis-mcp-enr"
            :class="settings.mcpGuard ? 'adm-tool' : 'adm-btn--primary'"
            :aria-disabled="canSave ? undefined : 'true'"
            @click="save()"
          >
            <template v-if="settings.mcpFlash && !settings.mcpDirty">
              <i class="ph ph-check" aria-hidden="true"></i>
              {{ settings.mcpFlash }}
            </template>
            <template v-else>{{ saveLabel }}</template>
          </button>
        </div>
        <span v-if="test?.busy" class="elpis-mcp-fil" aria-hidden="true"></span>
      </div>

      <div
        v-if="settings.mcpGuard"
        role="alert"
        class="flex flex-wrap items-center gap-2 px-5 py-2 bg-amber-50 border-b border-amber-200 text-sm"
      >
        <i class="ph ph-warning text-amber-700" aria-hidden="true"></i>
        <span class="flex-1 font-medium text-slate-700">{{ t("settings:unsaved_changes") }}</span>
        <button type="button" class="adm-btn adm-btn--quiet adm-btn--sm" @click="settings.mcpDiscard()">
          {{ t("settings:mcp.detail.discard") }}
        </button>
        <button
          ref="guardButton"
          :disabled="settings.mcpBusy"
          type="button"
          class="adm-btn adm-btn--primary adm-btn--sm"
          @click="settings.mcpGuardSave()"
        >
          {{ t("common:actions.save") }}
        </button>
      </div>

      <div class="flex-1 overflow-y-auto custom-scrollbar px-5 py-4 space-y-4">
        <div
          v-if="fresh"
          class="flex flex-wrap items-center gap-1.5 p-2.5 rounded-xl border border-dashed border-slate-200 bg-slate-50 max-w-[600px]"
          role="group"
          :aria-label="t('settings:mcp.detail.template_label')"
        >
          <span class="text-xs font-semibold text-slate-500 mr-1">{{
            t("settings:mcp.detail.template")
          }}</span>
          <button
            v-for="m in MCP_TEMPLATES"
            :key="m.key"
            type="button"
            class="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full border border-slate-200 bg-white text-[13px] font-medium text-slate-700 hover:border-blue-500 hover:text-blue-600 disabled:opacity-50 disabled:cursor-not-allowed"
            @click="settings.mcpApplyTemplate(m.key)"
          >
            <i class="ph" :class="MCP_ICONS[m.type]" aria-hidden="true"></i>{{ m.label }}
          </button>
        </div>

        <label
          v-if="!fresh && !inactive"
          class="flex items-center gap-2.5 px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer max-w-[600px]"
        >
          <i class="ph ph-sidebar-simple text-slate-500" aria-hidden="true"></i>
          <span class="flex-1 text-[13px] font-medium text-slate-700">{{
            t("settings:mcp.detail.show_in_panel")
          }}</span>
          <span class="relative inline-flex items-center">
            <input
              type="checkbox"
              class="sr-only peer"
              :aria-label="t('settings:mcp.detail.show_in_panel_label')"
              :checked="settings.mcpIsPinned(f.scope, f.id)"
              @change="settings.mcpTogglePanel()"
            />
            <span class="set-switch-track block peer-checked:bg-blue-600 peer-checked:border-blue-600"></span>
          </span>
        </label>

        <p
          v-if="test && test.ok === false"
          class="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-red-200 bg-red-50 text-[13px] text-red-600 max-w-[600px]"
        >
          <i class="ph ph-warning-circle" aria-hidden="true"></i>
          {{ secretHint ? t("settings:mcp.detail.check_secret", { message: test.msg }) : test.msg }}
        </p>
        <p v-if="settings.mcpError" role="alert" class="text-[13px] text-red-600">
          {{ settings.mcpError }}
        </p>

        <p
          v-if="!editable && f.secret_error"
          class="flex items-center gap-1.5 text-xs text-amber-700 max-w-[600px]"
          role="status"
        >
          <i class="ph ph-warning" aria-hidden="true"></i>{{ t("settings:mcp.detail.secret_unusable") }}
        </p>
        <McpFields v-if="editable" />
        <dl v-else class="grid grid-cols-[88px_minmax(0,1fr)] gap-x-3 gap-y-2.5 text-[13px] max-w-[600px]">
          <dt class="text-slate-500">{{ t("settings:mcp.fields.type") }}</dt>
          <dd class="text-slate-700">{{ mcpTypeLabel(f.type) }}</dd>
          <dt class="text-slate-500">{{ t("settings:mcp.fields.address") }}</dt>
          <dd class="font-mono text-xs text-slate-700 break-all">{{ f.url || "—" }}</dd>
          <dt class="text-slate-500">{{ t("settings:mcp.fields.auth") }}</dt>
          <dd class="text-slate-700 flex items-center gap-1.5">
            <i v-if="f.has_auth" class="ph ph-lock-simple" aria-hidden="true"></i>
            {{ f.has_auth ? t("settings:mcp.detail.admin_managed") : t("settings:mcp.detail.no_auth") }}
          </dd>
        </dl>

        <div
          v-if="!fresh && editable"
          class="flex flex-wrap items-center gap-2 pt-3.5 border-t border-slate-100 max-w-[600px]"
        >
          <button
            ref="deleteButton"
            type="button"
            class="adm-btn"
            :class="
              settings.mcpConfirming ? 'adm-btn--danger bg-red-50' : 'adm-btn--danger-quiet text-red-600'
            "
            :disabled="settings.mcpBusy"
            :aria-describedby="settings.mcpConfirming ? 'mcp-suppr-q' : undefined"
            @click="remove()"
          >
            <i class="ph ph-trash" aria-hidden="true"></i> {{ verb }}
          </button>
          <template v-if="settings.mcpConfirming">
            <button type="button" class="adm-btn adm-btn--quiet" @click="settings.mcpCancelDelete()">
              {{ t("common:actions.cancel") }}
            </button>
            <span id="mcp-suppr-q" role="status" class="text-sm text-slate-600">{{
              t(shared ? "settings:mcp.detail.confirm_shared" : "settings:mcp.detail.confirm_private", {
                name: f.name,
              })
            }}</span>
          </template>
        </div>
      </div>
    </template>

    <div v-else class="flex-1 flex flex-col items-center justify-center gap-3 text-slate-500">
      <i class="ph ph-plug text-3xl text-slate-400" aria-hidden="true"></i>
      <span class="text-sm">{{ t("settings:mcp.detail.none_selected") }}</span>
      <button type="button" class="adm-btn adm-btn--primary" @click="settings.mcpNew()">
        <i class="ph ph-plus" aria-hidden="true"></i> {{ t("common:actions.add") }}
      </button>
    </div>
  </section>
</template>
