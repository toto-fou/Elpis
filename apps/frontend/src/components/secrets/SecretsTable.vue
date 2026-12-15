<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/secrets/SecretsTable.vue — table of the instance's secrets (console): name (type, version, states), what it is used for (one whole site per line), username, last use; ⋯ menu by keyboard (rotation, edit, verification, link to the connector, delete confirmed in place), panel under the row, focus restored after each action; Settings has its own list, SecretList. -->
<script setup lang="ts">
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
import TransitionMenu from "../common/TransitionMenu.vue";
import SecretPanel from "./SecretPanel.vue";

const g = useSecrets();
const root = ref<HTMLElement | null>(null);
const COLUMNS = 5;
const { expanded, collapsible, shownSites, hiddenCount, toggleSites } = collapsibleSites();

// Click outside the open menu and its button: menu closed (the armed confirmation with it).
function outside(e: Event): void {
  if (g.menu === null || !(e.target instanceof Node)) return;
  const menu = root.value?.querySelector(`#secret-menu-${g.menu}`);
  if (!menu?.contains(e.target) && !triggerEl(g.menu)?.contains(e.target)) g.closeMenu();
}
onMounted(() => globalThis.document.addEventListener("pointerdown", outside, true));
onBeforeUnmount(() => {
  globalThis.document.removeEventListener("pointerdown", outside, true);
  g.resetView();
});

function menuItems(id: number): HTMLElement[] {
  const menu = root.value?.querySelector(`#secret-menu-${id}`);
  return menu ? [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)')] : [];
}

function triggerEl(id: number | null | undefined): HTMLElement | null {
  if (id === null || id === undefined) return null;
  return root.value?.querySelector<HTMLElement>(`[data-declencheur="${id}"]`) ?? null;
}

/** Neighbouring rows of a row, read before the DOM update (a removed row is no longer there after). */
function neighbours(id: number): { next?: number; previous?: number } {
  const ids = [...(root.value?.querySelectorAll<HTMLElement>("tr[data-secret-id]") ?? [])].map((tr) =>
    Number(tr.dataset["secretId"]),
  );
  const i = ids.indexOf(id);
  return i < 0 ? {} : { next: ids[i + 1], previous: ids[i - 1] };
}

/** Focus given back to the row's ⋯ button, to a neighbour's if it vanished, else to the table. */
function restoreFocus(id: number, v: { next?: number; previous?: number }): void {
  (triggerEl(id) ?? triggerEl(v.next) ?? triggerEl(v.previous) ?? root.value)?.focus();
}

const focusLost = (active: Element | null): boolean => !active || active === globalThis.document.body;

// Menu open: focus on the first entry; closed without an open panel (Escape, click outside, delete), focus given back.
watch(
  () => g.menu,
  async (opened, before) => {
    const active = globalThis.document.activeElement;
    const withinMenu = focusLost(active) || !!root.value?.contains(active);
    const around = before !== null ? neighbours(before) : {};
    await nextTick();
    if (opened !== null) menuItems(opened)[0]?.focus();
    else if (before !== null && withinMenu && g.panel?.id !== before) restoreFocus(before, around);
  },
);

// Delete armed: announced outside the menu (a menu only holds its entries).
const announcement = computed(() => {
  const s = g.secrets.find((x) => x.id === g.confirming);
  return s ? t("secrets:list.confirm_announce", { name: s.name }) : "";
});
const announceId = `secrets-confirmation-${g.scope}`;

function onMenuKey(e: KeyboardEvent, id: number): void {
  const rowList = menuItems(id);
  const i = rowList.indexOf(globalThis.document.activeElement as HTMLElement);
  const go = (n: number): void => {
    e.preventDefault();
    rowList[(n + rowList.length) % rowList.length]?.focus();
  };
  if (e.key === "ArrowDown") go(i + 1);
  else if (e.key === "ArrowUp") go(i < 0 ? -1 : i - 1);
  else if (e.key === "Home") go(0);
  else if (e.key === "End") go(-1);
  else if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    g.closeMenu();
  } else if (e.key === "Tab") g.closeMenu();
}

// Panel open: focus on its first field or button; closed with focus inside, focus given back to the ⋯ button.
watch(
  () => g.panel,
  async (p, before) => {
    const active = globalThis.document.activeElement;
    const withinMenu = focusLost(active) || !!active?.closest("[data-panneau]");
    const around = before ? neighbours(before.id) : {};
    await nextTick();
    if (p)
      root.value
        ?.querySelector<HTMLElement>(
          `[data-panneau="${p.id}"] input, [data-panneau="${p.id}"] button:not(:disabled)`,
        )
        ?.focus();
    else if (before && withinMenu) restoreFocus(before.id, around);
  },
);
</script>

<template>
  <!-- eslint-disable vue/multiline-html-element-content-newline -->
  <div ref="root" class="elpis-secrets" tabindex="-1" :data-secrets-portee="g.scope">
    <p :id="announceId" class="sr-only" role="status">{{ announcement }}</p>
    <p v-if="g.listError" role="alert" class="elpis-secrets__refus">{{ g.listError }}</p>
    <p v-else-if="g.loading && !g.loaded" class="elpis-secrets__vide">{{ t("common:states.loading") }}</p>
    <p v-else-if="g.loaded && !g.secrets.length" class="elpis-secrets__vide">{{ t("secrets:list.empty") }}</p>
    <table
      v-if="g.secrets.length"
      class="adm-table elpis-secrets__table"
      :aria-label="
        g.scope === 'instance' ? t('secrets:table.label_instance') : t('secrets:table.label_account')
      "
      :aria-busy="g.loading ? 'true' : undefined"
    >
      <thead>
        <tr>
          <th scope="col" class="elpis-secrets__c-name">{{ t("secrets:table.name") }}</th>
          <th scope="col" :title="t('secrets:table.used_for_hint')">
            {{ t("secrets:used_for") }}
          </th>
          <th scope="col" class="elpis-secrets__c-user elpis-secrets__opt">
            {{ t("secrets:table.username") }}
          </th>
          <th
            scope="col"
            class="elpis-secrets__c-usage elpis-secrets__opt"
            :title="t('secrets:table.last_usage_hint')"
          >
            {{ t("secrets:table.last_usage") }}
          </th>
          <th scope="col" class="elpis-secrets__menu">
            <span class="sr-only">{{ t("secrets:table.actions") }}</span>
          </th>
        </tr>
      </thead>
      <tbody>
        <template v-for="s in g.secrets" :key="s.id">
          <tr :data-secret="s.name" :data-secret-id="s.id" :class="{ 'is-sel': g.panel?.id === s.id }">
            <td :title="nameInfo(s)">
              <div class="elpis-secrets__nom font-mono">{{ s.name }}</div>
              <div class="elpis-secrets__meta">
                <span class="font-mono" data-type>{{ s.kind }}</span>
                <span class="font-mono" :title="t('secrets:version_hint')" data-version>{{
                  t("secrets:version_short", { n: s.version })
                }}</span>
                <span
                  v-if="s.policy.tls === 'insecure'"
                  class="elpis-secrets__etat font-mono"
                  :title="t('secrets:state.insecure_hint')"
                  >{{ t("secrets:table.tls_insecure") }}</span
                >
                <span
                  v-if="s.state === 'unverified'"
                  class="elpis-secrets__etat font-mono"
                  :title="t('secrets:state.unverified_hint')"
                  >{{ t("secrets:table.unverified") }}</span
                >
                <span
                  v-if="!s.key_current"
                  class="elpis-secrets__etat elpis-secrets__etat--cle font-mono"
                  :title="t('secrets:state.other_key_hint')"
                  >{{ t("secrets:table.other_key") }}</span
                >
              </div>
              <div class="elpis-secrets__details font-mono">
                {{
                  t("secrets:table.details", {
                    user: s.username ?? "—",
                    usage: s.last_used_at
                      ? t("secrets:usage.used", { when: whenUsed(s) })
                      : t("secrets:usage.never"),
                  })
                }}
              </div>
            </td>
            <td class="font-mono">
              <ul
                v-if="scopeText(s).length"
                :id="`secret-sites-${s.id}`"
                class="elpis-secrets__sites"
                :aria-label="t('secrets:sites_of', { name: s.name })"
              >
                <li v-for="o in shownSites(s)" :key="o" class="elpis-secrets__site">
                  <span class="elpis-secrets__schema">{{ siteParts(o)[0] }}</span><template
                    v-for="(m, n) in hostPieces(siteParts(o)[1])"
                    :key="n"
                    ><wbr v-if="n" />{{ m }}</template
                  >
                </li>
              </ul>
              <span v-else class="adm-muted">—</span>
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
            </td>
            <td class="font-mono elpis-secrets__opt elpis-secrets__user">
              <template v-for="(m, n) in hostPieces(s.username ?? '—')" :key="n"
                ><wbr v-if="n" />{{ m }}</template
              >
            </td>
            <td class="elpis-secrets__opt elpis-secrets__usage" :title="usageInfo(s)">
              <span data-dernier>{{ whenUsed(s) }}</span>
              <span v-if="s.use_count" class="elpis-secrets__compte" data-usages>{{ usageCount(s) }}</span>
            </td>
            <td class="elpis-secrets__menu">
              <div class="relative">
                <button
                  type="button"
                  class="adm-btn adm-btn--icon elpis-secrets__declencheur"
                  :aria-label="t('secrets:table.actions_on', { name: s.name })"
                  :title="t('secrets:table.actions')"
                  aria-haspopup="menu"
                  :aria-expanded="g.menu === s.id ? 'true' : 'false'"
                  :aria-controls="g.menu === s.id ? `secret-menu-${s.id}` : undefined"
                  :data-declencheur="s.id"
                  @click="g.toggleMenu(s.id)"
                >
                  <i class="ph ph-dots-three" aria-hidden="true"></i>
                </button>
                <TransitionMenu>
                  <div
                    v-if="g.menu === s.id"
                    :id="`secret-menu-${s.id}`"
                    role="menu"
                    :aria-label="t('secrets:table.actions_on', { name: s.name })"
                    class="adm-pop elpis-secrets__pop"
                    @keydown="onMenuKey($event, s.id)"
                  >
                    <div class="adm-pop__body">
                      <button
                        v-if="g.rights(s).rotate"
                        type="button"
                        role="menuitem"
                        class="adm-menu__item"
                        :title="t('secrets:table.rotation_hint')"
                        @click="g.choose(s.id, 'rotation')"
                      >
                        <i class="ph ph-arrows-clockwise" aria-hidden="true"></i>
                        {{ t("secrets:table.rotation") }}
                      </button>
                      <button
                        v-if="g.rights(s).edit"
                        type="button"
                        role="menuitem"
                        class="adm-menu__item"
                        @click="g.choose(s.id, 'modifier')"
                      >
                        <i class="ph ph-pencil-simple" aria-hidden="true"></i> {{ t("secrets:table.edit") }}
                      </button>
                      <button
                        v-if="g.rights(s).verify"
                        type="button"
                        role="menuitem"
                        class="adm-menu__item"
                        :title="t('secrets:table.verify_hint')"
                        @click="g.choose(s.id, 'verifier')"
                      >
                        <i class="ph ph-seal-check" aria-hidden="true"></i> {{ t("secrets:table.verify") }}
                      </button>
                      <button
                        v-if="g.rights(s).managedBy"
                        type="button"
                        role="menuitem"
                        class="adm-menu__item"
                        :title="t('secrets:table.managed_hint')"
                        @click="g.choose(s.id, 'gerer')"
                      >
                        <i class="ph ph-arrow-square-out" aria-hidden="true"></i>
                        {{ t(g.rights(s).managedBy!.label) }}
                      </button>
                      <template v-if="g.rights(s).remove">
                        <div class="adm-menu__sep" role="separator"></div>
                        <button
                          type="button"
                          role="menuitem"
                          class="adm-menu__item elpis-secrets__suppr"
                          :class="{ 'is-arme': g.confirming === s.id }"
                          :disabled="g.busy"
                          :aria-describedby="g.confirming === s.id ? announceId : undefined"
                          @click="g.clickDelete(s.id)"
                        >
                          <i class="ph ph-trash" aria-hidden="true"></i> {{ t("secrets:table.delete") }}
                        </button>
                        <div v-if="g.confirming === s.id" class="elpis-secrets__confirmer" role="none">
                          <span aria-hidden="true">{{ t("secrets:table.delete_confirm") }}</span>
                          <button
                            type="button"
                            role="menuitem"
                            class="adm-btn adm-btn--quiet adm-btn--sm"
                            @click="g.cancelDelete()"
                          >
                            {{ t("secrets:table.cancel") }}
                          </button>
                        </div>
                      </template>
                    </div>
                  </div>
                </TransitionMenu>
              </div>
            </td>
          </tr>
          <tr
            v-if="g.panel?.id === s.id || g.error?.target === s.id"
            class="elpis-secrets__panneau"
            :data-panneau="s.id"
          >
            <td :colspan="COLUMNS">
              <SecretPanel :secret="s" />
            </td>
          </tr>
        </template>
      </tbody>
    </table>
  </div>
</template>
