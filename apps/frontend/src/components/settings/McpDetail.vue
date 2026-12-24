<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/McpDetail.vue — right pane of the MCP manager: the server's fields, then a bar always in view (Delete, test result, Test, Save) that the unsaved-changes guard takes over. -->
<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";

import { useSettingsDomain } from "../../features/settings/domain";
import { MCP_TEMPLATES, MCP_ICONS, NEW_KEY, mcpTypeLabel } from "../../features/settings/mcp";
import { t } from "../../platform/i18n";
import McpFields from "./McpFields.vue";
import McpStatus from "./McpStatus.vue";

const settings = useSettingsDomain();
const admin = computed(() => settings.user?.role === "admin");
const f = computed(() => settings.mcpForm);
const shared = computed(() => f.value?.scope === "shared");
const fresh = computed(() => !!f.value && !f.value.id);
const editable = computed(() => !shared.value || admin.value);
const modifiable = computed(() => editable.value && f.value?.type !== "stdio");
const testKey = computed(() => f.value?.id || NEW_KEY);
const test = computed(() => settings.mcpTests[testKey.value]);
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
const canTest = computed(() => !test.value?.busy && !!f.value?.url.trim() && !settings.mcpPlaceholderLeft);
// Result of the last test, shown beside Test once there is one.
const result = computed(() =>
  modifiable.value && test.value && (test.value.busy || test.value.ok !== null) ? test.value : null,
);
const showTools = ref(false);
watch(
  () => settings.mcpSel,
  () => {
    showTools.value = false;
  },
);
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
          ?.querySelector<HTMLElement>('[data-mcp-row][aria-current="true"]')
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
  if (await settings.mcpSave()) return;
  const field = ["url", "command", "name"].find((k) => settings.mcpErrors[k]);
  if (field) void nextTick(() => root.value?.querySelector<HTMLElement>(`#mcp-${field}`)?.focus());
}

// Enter in a field saves, as in any form.
function onEnter(e: KeyboardEvent): void {
  if (!(e.target instanceof HTMLInputElement) || e.target.type === "checkbox" || e.isComposing) return;
  if (!modifiable.value) return;
  e.preventDefault();
  void save();
}

// A template leaves its placeholder selected in the address, ready to be typed over.
async function applyTemplate(key: string): Promise<void> {
  settings.mcpApplyTemplate(key);
  await nextTick();
  const input = root.value?.querySelector<HTMLInputElement>("#mcp-url");
  const at = input && settings.mcpPlaceholder ? input.value.indexOf(settings.mcpPlaceholder) : -1;
  input?.focus();
  if (input && at >= 0) input.setSelectionRange(at, at + settings.mcpPlaceholder.length);
}
</script>

<template>
  <section ref="root" class="flex flex-col min-w-0 min-h-0">
    <template v-if="f">
      <div class="flex-1 min-h-0 overflow-y-auto custom-scrollbar" @keydown.enter="onEnter">
        <div class="flex flex-col gap-6 px-6 pt-5 pb-6">
          <header class="min-w-0">
            <h4 class="flex items-center gap-2 text-base font-semibold text-slate-800">
              <span
                v-if="settings.mcpDirty && !fresh"
                class="w-[7px] h-[7px] rounded-full bg-amber-600 shrink-0"
                :title="t('settings:unsaved_changes')"
              ></span>
              <span class="truncate">{{ f.name || t("settings:mcp.new_server") }}</span>
            </h4>
            <p class="text-xs text-slate-500 flex items-center gap-1">
              <template v-if="fresh">
                {{ shared ? t("settings:mcp.detail.visible_all") : t("settings:mcp.detail.visible_me") }}
              </template>
              <template v-else>
                <i v-if="shared" class="ph ph-users-three" aria-hidden="true"></i>
                {{ shared ? t("settings:mcp.detail.shared") : t("settings:mcp.list.mine") }} ·
                {{ mcpTypeLabel(f.type)
                }}<template v-if="settings.mcpInactive"> · {{ t("settings:mcp.state.disabled") }}</template>
              </template>
            </p>
          </header>

          <div
            v-if="fresh"
            class="flex flex-wrap items-center gap-1.5 -mt-2"
            role="group"
            :aria-label="t('settings:mcp.detail.template_label')"
          >
            <span class="mr-1 text-[12.5px] text-slate-500">{{
              t("settings:mcp.detail.template_label")
            }}</span>
            <button
              v-for="m in MCP_TEMPLATES"
              :key="m.key"
              type="button"
              class="inline-flex items-center gap-1.5 h-7 px-3 rounded-full border border-slate-200 bg-white text-[13px] font-medium text-slate-700 hover:border-blue-500 hover:text-blue-600"
              @click="applyTemplate(m.key)"
            >
              <i class="ph" :class="MCP_ICONS[m.type]" aria-hidden="true"></i>{{ m.label }}
            </button>
          </div>

          <p v-if="settings.mcpError" role="alert" class="text-[13px] text-red-600">
            {{ settings.mcpError }}
          </p>
          <p
            v-if="!editable && f.secret_error"
            class="flex items-center gap-1.5 text-xs text-amber-700"
            role="status"
          >
            <i class="ph ph-warning" aria-hidden="true"></i>{{ t("settings:mcp.detail.secret_unusable") }}
          </p>

          <McpFields v-if="editable" />
          <template v-else>
            <dl class="grid grid-cols-[120px_minmax(0,1fr)] gap-x-4 gap-y-2.5 text-[13px]">
              <dt class="text-slate-500">{{ t("settings:mcp.fields.address") }}</dt>
              <dd class="font-mono text-xs text-slate-700 break-all">{{ f.url || "—" }}</dd>
              <dt class="text-slate-500">{{ t("settings:mcp.fields.type") }}</dt>
              <dd class="text-slate-700">{{ mcpTypeLabel(f.type) }}</dd>
              <dt class="text-slate-500">{{ t("settings:mcp.fields.auth") }}</dt>
              <dd class="text-slate-700 flex items-center gap-1.5">
                <i v-if="f.has_auth" class="ph ph-lock-simple" aria-hidden="true"></i>
                {{ f.has_auth ? t("settings:mcp.detail.admin_managed") : t("settings:mcp.detail.no_auth") }}
              </dd>
            </dl>
            <p class="flex items-center gap-2 text-[12.5px] text-slate-500">
              <i class="ph ph-users-three" aria-hidden="true"></i
              >{{ t("settings:mcp.detail.published_by_admin") }}
            </p>
            <label
              v-if="!settings.mcpInactive"
              class="inline-flex items-center gap-2.5 cursor-pointer text-[13px] text-slate-700"
            >
              <span class="relative inline-flex items-center">
                <input
                  type="checkbox"
                  class="sr-only peer"
                  :checked="settings.mcpIsPinned(f.scope, f.id)"
                  @change="settings.mcpTogglePanel()"
                />
                <span
                  class="set-switch-track block peer-checked:bg-blue-600 peer-checked:border-blue-600"
                ></span>
              </span>
              {{ t("settings:mcp.detail.show_in_panel_label") }}
            </label>
          </template>

          <div v-if="showTools && result?.ok && result.names.length" class="pt-4 border-t border-slate-200">
            <p class="mb-2 text-[12.5px] text-slate-500">
              {{ t("settings:mcp.detail.tools_list", { count: result.names.length, name: f.name }) }}
            </p>
            <ul class="columns-[140px] gap-4">
              <li
                v-for="n in result.names"
                :key="n"
                class="truncate font-mono text-xs leading-[22px] text-slate-700"
                :title="n"
              >
                {{ n }}
              </li>
            </ul>
          </div>
        </div>
      </div>

      <div class="relative shrink-0">
        <span v-if="test?.busy" class="elpis-mcp-fil" aria-hidden="true"></span>
      </div>
      <footer
        v-if="settings.mcpGuard"
        role="alert"
        class="flex flex-wrap items-center gap-2 min-h-[60px] px-6 py-3 shrink-0 border-t border-amber-200 bg-amber-50 text-[13px]"
      >
        <i class="ph ph-warning text-amber-700" aria-hidden="true"></i>
        <span class="flex-1 font-medium text-slate-700">{{ t("settings:unsaved_changes") }}</span>
        <button type="button" class="adm-btn adm-btn--quiet" @click="settings.mcpDiscard()">
          {{ t("settings:mcp.detail.discard") }}
        </button>
        <button
          ref="guardButton"
          :disabled="settings.mcpBusy"
          type="button"
          class="adm-btn adm-btn--primary"
          @click="settings.mcpGuardSave()"
        >
          {{ t("common:actions.save") }}
        </button>
      </footer>
      <footer
        v-else-if="editable"
        class="flex flex-wrap items-center gap-2 min-h-[60px] px-6 py-3 shrink-0 border-t border-slate-200"
      >
        <button
          v-if="!fresh"
          ref="deleteButton"
          type="button"
          class="adm-btn"
          :class="settings.mcpConfirming ? 'adm-btn--danger bg-red-50' : 'adm-btn--danger-quiet text-red-600'"
          :disabled="settings.mcpBusy"
          :aria-describedby="settings.mcpConfirming ? 'mcp-delete-question' : undefined"
          @click="remove()"
        >
          <i class="ph ph-trash" aria-hidden="true"></i>
          {{
            settings.mcpConfirming
              ? t(shared ? "settings:mcp.detail.confirm_unpublish" : "settings:mcp.detail.confirm_delete")
              : verb
          }}
        </button>
        <button
          v-if="settings.mcpConfirming"
          type="button"
          class="adm-btn adm-btn--quiet"
          @click="settings.mcpCancelDelete()"
        >
          {{ t("common:actions.cancel") }}
        </button>
        <span v-if="settings.mcpConfirming" id="mcp-delete-question" class="sr-only">{{
          t(shared ? "settings:mcp.detail.confirm_shared" : "settings:mcp.detail.confirm_private", {
            name: f.name,
          })
        }}</span>
        <span class="flex-1"></span>
        <span
          v-if="settings.mcpFlash && !settings.mcpDirty"
          class="flex items-center gap-1.5 text-[13px] text-emerald-700"
          role="status"
        >
          <i class="ph ph-check" aria-hidden="true"></i>{{ settings.mcpFlash }}
        </span>
        <template v-else-if="result">
          <button
            v-if="result.ok && result.names.length"
            type="button"
            class="flex items-center gap-1 h-8 px-2 rounded-lg hover:bg-slate-100"
            :aria-expanded="showTools"
            :title="t('settings:mcp.detail.tools_toggle')"
            @click="showTools = !showTools"
          >
            <McpStatus :id="testKey" long />
            <i
              class="ph text-[11px] text-slate-500"
              :class="showTools ? 'ph-caret-down' : 'ph-caret-up'"
              aria-hidden="true"
            ></i>
          </button>
          <span v-else class="px-2" aria-live="polite"><McpStatus :id="testKey" /></span>
        </template>
        <template v-if="modifiable">
          <button
            type="button"
            class="adm-btn adm-tool"
            :disabled="!canTest"
            :title="t('settings:mcp.detail.test_title')"
            @click="settings.mcpRunTest()"
          >
            <i class="ph" :class="test?.busy ? 'ph-spinner' : 'ph-plugs-connected'" aria-hidden="true"></i>
            {{ t("settings:test") }}
          </button>
          <button
            type="button"
            class="adm-btn elpis-mcp-enr adm-btn--primary"
            :aria-disabled="canSave ? undefined : 'true'"
            @click="save()"
          >
            {{ saveLabel }}
          </button>
        </template>
      </footer>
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
