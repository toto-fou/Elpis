<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/secrets/SecretList.vue — Settings › Secrets › Web secrets: one block per secret, like Git accounts and tokens (name and states, type, username, last use, sites), actions on the right (verify, rotation, edit, link to the connector, delete confirmed on the same button), panel inside the block, focus restored after each action. -->
<script setup lang="ts">
import type { Secret } from "@elpis/contracts";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";

import { scopeText } from "../../features/secrets/format";
import { useSecrets } from "../../features/secrets/manager";
import {
  nameInfo,
  usageInfo,
  hostPieces,
  siteParts,
  whenUsed,
  collapsibleSites,
  usageCount,
} from "../../features/secrets/presentation";
import { t } from "../../platform/i18n";
import SecretPanel from "./SecretPanel.vue";

const g = useSecrets();
const root = ref<HTMLElement | null>(null);
const { expanded, collapsible, shownSites, hiddenCount, toggleSites } = collapsibleSites();

// Literal table: an icon class built on the fly would be missing from the generated stylesheet.
const ICONS: Readonly<Record<string, string>> = {
  "web-login": "ph-globe",
  "http-auth": "ph-globe",
  token: "ph-key",
  git: "ph-git-branch",
};
const iconFor = (s: Secret): string => ICONS[s.kind] ?? "ph-vault";

const BUTTON_CLASS =
  "w-7 h-7 rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-700 flex items-center justify-center shrink-0";

/** Action button of a block where focus returns: the wanted action's, otherwise the first. */
function actions(id: number | null | undefined, action = ""): HTMLElement | null {
  if (id === null || id === undefined) return null;
  const zone = root.value?.querySelector<HTMLElement>(`[data-actions="${id}"]`);
  return (
    (action ? zone?.querySelector<HTMLElement>(`[data-action="${action}"]:not(:disabled)`) : null) ??
    zone?.querySelector<HTMLElement>("button:not(:disabled)") ??
    null
  );
}

/** Neighbouring blocks of a block, read before the DOM update (a removed block is no longer there after). */
function neighbours(id: number): { next?: number; previous?: number } {
  const ids = [...(root.value?.querySelectorAll<HTMLElement>("[data-secret-id]") ?? [])].map((e) =>
    Number(e.dataset["secretId"]),
  );
  const i = ids.indexOf(id);
  return i < 0 ? {} : { next: ids[i + 1], previous: ids[i - 1] };
}

/** Focus given back to the button of the action done; a neighbour's actions if the block vanished, else the list. */
function restoreFocus(id: number, v: { next?: number; previous?: number }, action = ""): void {
  (actions(id, action) ?? actions(v.next) ?? actions(v.previous) ?? root.value)?.focus();
}

const focusLost = (active: Element | null): boolean => !active || active === globalThis.document.body;

/** The armed trash button and its confirmation line (with "Cancel"): what does not disarm it. */
function insideConfirmation(eventTarget: EventTarget | null): boolean {
  if (g.confirming === null || !(eventTarget instanceof Node)) return false;
  const itemBlock = root.value?.querySelector(`[data-secret-id="${g.confirming}"]`);
  return (
    !!itemBlock?.querySelector('[data-action="supprimer"]')?.contains(eventTarget) ||
    !!itemBlock?.querySelector("[data-confirmation]")?.contains(eventTarget)
  );
}

// Delete armed, then a click elsewhere: disarmed.
function outside(e: Event): void {
  if (g.confirming !== null && !insideConfirmation(e.target)) g.cancelDelete();
}

/** Focus leaving the armed trash button for something other than its confirmation (Tab): disarmed, as by a click elsewhere. */
function focusLeft(e: FocusEvent): void {
  if (g.confirming !== null && e.relatedTarget !== null && !insideConfirmation(e.relatedTarget))
    g.cancelDelete();
}

/** "Cancel": disarms, focus goes back to the trash button. */
function onCancel(id: number): void {
  g.cancelDelete();
  void nextTick(() => actions(id, "supprimer")?.focus());
}
onMounted(() => globalThis.document.addEventListener("pointerdown", outside, true));
onBeforeUnmount(() => {
  globalThis.document.removeEventListener("pointerdown", outside, true);
  g.resetView();
});

// Delete armed: announced to screen readers, and said under the block.
const announcement = computed(() => {
  const s = g.secrets.find((x) => x.id === g.confirming);
  return s ? t("secrets:list.confirm_announce", { name: s.name }) : "";
});
const announceId = `secrets-confirmation-${g.scope}`;

/** The same button arms then deletes; block gone, focus goes to a neighbour; delete refused, it returns to the trash button. */
async function onDelete(id: number): Promise<void> {
  const around = neighbours(id);
  const armed = g.confirming === id;
  await g.clickDelete(id);
  await nextTick();
  if (!g.secrets.some((s) => s.id === id)) restoreFocus(id, around);
  else if (armed && focusLost(globalThis.document.activeElement)) restoreFocus(id, around, "supprimer");
}

// Panel open: focus on its first field or button; closed with focus inside, focus given back to the button that opened it.
watch(
  () => g.panel,
  async (p, before) => {
    const active = globalThis.document.activeElement;
    const withinPanel = focusLost(active) || !!active?.closest("[data-panneau]");
    const around = before ? neighbours(before.id) : {};
    await nextTick();
    if (p)
      root.value
        ?.querySelector<HTMLElement>(
          `[data-panneau="${p.id}"] input, [data-panneau="${p.id}"] button:not(:disabled)`,
        )
        ?.focus();
    else if (before && withinPanel) restoreFocus(before.id, around, before.mode);
  },
);
</script>

<template>
  <!-- eslint-disable vue/multiline-html-element-content-newline -->
  <div
    ref="root"
    class="elpis-secrets space-y-2"
    tabindex="-1"
    :data-secrets-portee="g.scope"
    :aria-busy="g.loading ? 'true' : undefined"
  >
    <p :id="announceId" class="sr-only" role="status">{{ announcement }}</p>
    <p v-if="g.listError" role="alert" class="elpis-secrets__refus">{{ g.listError }}</p>
    <p v-else-if="g.loading && !g.loaded" class="text-sm text-slate-500 py-4 text-center">
      {{ t("common:states.loading") }}
    </p>
    <p
      v-else-if="g.loaded && !g.secrets.length && !g.creating"
      class="text-sm text-slate-500 py-4 text-center"
    >
      {{ t("secrets:list.empty") }}
    </p>
    <div
      v-for="s in g.secrets"
      :key="s.id"
      class="border border-slate-200 rounded-xl p-3.5"
      :data-secret="s.name"
      :data-secret-id="s.id"
    >
      <div class="flex items-start gap-3">
        <i class="ph text-lg text-slate-400 shrink-0" :class="iconFor(s)" aria-hidden="true"></i>
        <div class="flex-1 min-w-0">
          <div class="text-sm font-medium text-slate-800 elpis-secret-bloc__nom" :title="nameInfo(s)">
            <span data-nom>{{ s.name }}</span>
            <span
              v-if="s.state === 'unverified'"
              class="ml-1.5 text-xs font-normal text-amber-600"
              :title="t('secrets:state.unverified_hint')"
              data-etat
              >{{ t("secrets:state.unverified") }}</span
            >
            <span
              v-if="s.policy.tls === 'insecure'"
              class="ml-1.5 text-xs font-normal text-amber-600"
              :title="t('secrets:state.insecure_hint')"
              data-etat
              >{{ t("secrets:state.insecure") }}</span
            >
            <span
              v-if="!s.key_current"
              class="ml-1.5 text-xs font-normal text-red-600"
              :title="t('secrets:state.other_key_hint')"
              data-etat
              >{{ t("secrets:state.other_key") }}</span
            >
          </div>
          <div class="text-xs text-slate-500 elpis-secret-bloc__resume" data-resume>
            <span data-type>{{ s.kind }}</span> ·
            <span :title="t('secrets:version_hint')" data-version>{{
              t("secrets:version_short", { n: s.version })
            }}</span>
            <template v-if="s.username">
              · <span class="text-slate-700" data-identifiant>{{ s.username }}</span></template
            >
            ·
            <span :title="usageInfo(s)" data-dernier>{{
              s.last_used_at ? t("secrets:usage.used", { when: whenUsed(s) }) : t("secrets:usage.never")
            }}</span><template v-if="s.use_count">
              · <span data-usages>{{ usageCount(s) }}</span></template
            >
          </div>
          <ul
            v-if="scopeText(s).length"
            :id="`secret-sites-${s.id}`"
            class="elpis-secrets__sites font-mono text-xs mt-1.5"
            :aria-label="t('secrets:sites_of', { name: s.name })"
            :title="t('secrets:used_for')"
          >
            <li v-for="o in shownSites(s)" :key="o" class="elpis-secrets__site">
              <span class="elpis-secrets__schema">{{ siteParts(o)[0] }}</span><template
                v-for="(m, n) in hostPieces(siteParts(o)[1])"
                :key="n"
                ><wbr v-if="n" />{{ m }}</template
              >
            </li>
          </ul>
          <button
            v-if="collapsible(s)"
            type="button"
            class="elpis-secrets__plus"
            :aria-expanded="expanded.has(s.id) ? 'true' : 'false'"
            :aria-controls="`secret-sites-${s.id}`"
            :aria-label="
              expanded.has(s.id)
                ? t('secrets:sites_collapse_label', { name: s.name })
                : t('secrets:sites_more_label', { name: s.name, count: hiddenCount(s) })
            "
            data-plus-sites
            @click="toggleSites(s.id)"
          >
            {{
              expanded.has(s.id)
                ? t("secrets:sites_collapse")
                : t("secrets:sites_more", { count: hiddenCount(s) })
            }}
          </button>
        </div>
        <div class="flex items-center gap-1 shrink-0" :data-actions="s.id" @focusout="focusLeft">
          <button
            v-if="g.rights(s).verify"
            type="button"
            :title="t('secrets:list.verify_hint')"
            :aria-label="t('secrets:list.verify_label', { name: s.name })"
            class="px-2 py-1 text-xs rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50 shrink-0"
            data-action="verifier"
            @click="g.choose(s.id, 'verifier')"
          >
            {{ t("secrets:list.verify") }}
          </button>
          <button
            v-if="g.rights(s).rotate"
            type="button"
            :title="t('secrets:list.rotation_hint')"
            :aria-label="t('secrets:list.rotation_label', { name: s.name })"
            :class="BUTTON_CLASS"
            data-action="rotation"
            @click="g.choose(s.id, 'rotation')"
          >
            <i class="ph ph-arrows-clockwise" aria-hidden="true"></i>
          </button>
          <button
            v-if="g.rights(s).edit"
            type="button"
            :title="t('secrets:list.edit')"
            :aria-label="t('secrets:list.edit_label', { name: s.name })"
            :class="BUTTON_CLASS"
            data-action="modifier"
            @click="g.choose(s.id, 'modifier')"
          >
            <i class="ph ph-pencil-simple" aria-hidden="true"></i>
          </button>
          <button
            v-if="g.rights(s).managedBy"
            type="button"
            :title="t('secrets:list.managed_hint', { target: t(g.rights(s).managedBy!.label) })"
            :aria-label="
              t('secrets:list.managed_label', { target: t(g.rights(s).managedBy!.label), name: s.name })
            "
            :class="BUTTON_CLASS"
            data-action="gerer"
            @click="g.choose(s.id, 'gerer')"
          >
            <i class="ph ph-arrow-square-out" aria-hidden="true"></i>
          </button>
          <button
            v-if="g.rights(s).remove"
            type="button"
            :title="g.confirming === s.id ? t('secrets:list.delete_again') : t('secrets:list.delete')"
            :aria-label="t('secrets:list.delete_label', { name: s.name })"
            :aria-describedby="g.confirming === s.id ? announceId : undefined"
            class="w-7 h-7 rounded-md flex items-center justify-center shrink-0"
            :class="
              g.confirming === s.id
                ? 'is-arme bg-red-50 text-red-600'
                : 'text-slate-500 hover:bg-red-50 hover:text-red-600'
            "
            :disabled="g.busy"
            data-action="supprimer"
            @click="onDelete(s.id)"
          >
            <i class="ph ph-trash" aria-hidden="true"></i>
          </button>
        </div>
      </div>
      <p
        v-if="g.confirming === s.id"
        class="mt-2 flex items-center justify-end gap-2 text-xs text-red-600"
        data-confirmation
      >
        <span aria-hidden="true">{{ t("secrets:list.delete_confirm") }}</span>
        <button
          type="button"
          class="px-2 py-1 rounded-md text-slate-600 hover:bg-slate-100"
          @click="onCancel(s.id)"
        >
          {{ t("secrets:list.cancel") }}
        </button>
      </p>
      <div
        v-if="g.panel?.id === s.id || g.error?.target === s.id"
        class="mt-3 pt-3 border-t border-slate-200"
        :data-panneau="s.id"
      >
        <SecretPanel :secret="s" />
      </div>
    </div>
  </div>
</template>
