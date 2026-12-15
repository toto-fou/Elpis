<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/NetworkProfilePanel.vue — console › Sandbox › Network: what the sandboxes of a profile being edited see (graph, table, rules set). -->
<script setup lang="ts">
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import type { EditedNetworkProfile } from "../../features/admin/state";
import { labelRow, rulesText, showText } from "../../features/admin/network-labels";
import {
  viewDestinations,
  VERDICT_ICONS,
  VERDICT_LABELS,
  appliedRules,
  sourceView,
  VERDICTS,
} from "../../features/admin/network-view";
import type { Verdict } from "../../features/admin/network-view";
import type { TextKey } from "../../platform/i18n";
import { NETWORK_VIEWS } from "../../features/admin/sandbox";
import type { NetworkView } from "../../features/admin/sandbox";
import { t } from "../../platform/i18n";

const props = defineProps<{ profile: EditedNetworkProfile }>();
const adm = useAdminDomain();

const TABS: readonly { key: NetworkView; icon: string; label: TextKey }[] = [
  { key: "graphe", icon: "ph-graph", label: "admin:network.panel.tabs.graph" },
  { key: "tableau", icon: "ph-table", label: "admin:network.panel.tabs.table" },
  { key: "regles", icon: "ph-code", label: "admin:network.panel.tabs.rules" },
];
const LEGENDS: Readonly<Record<Verdict, TextKey>> = {
  ok: "admin:network.panel.legend.ok",
  partiel: "admin:network.panel.legend.partial",
  inactif: "admin:network.panel.legend.inactive",
  refus: "admin:network.panel.legend.refused",
  relais: "admin:network.panel.legend.relay",
};
const ORIGINS: Readonly<Record<string, TextKey>> = {
  forced: "admin:network.panel.origin.forced",
  chosen: "admin:network.panel.origin.chosen",
  default: "admin:network.panel.origin.default",
};
/** Accounts shown at most; the others are counted. */
const ACCOUNTS_SHOWN = 24;
/** Height of a graph card and gap between two, in rem: the grid (CSS variables) and the arrows depend on it. */
const ROW_REM = 2.125;
const GAP_REM = 0.5;
/** Width of the arrows in drawing units (16 per rem). */
const WIDTH = 76;
const STEP = (ROW_REM + GAP_REM) * 16;
const GRID_STYLE = { "--np-ligne": `${ROW_REM}rem`, "--np-ecart": `${GAP_REM}rem` };

const tab = computed<NetworkView>(() =>
  (NETWORK_VIEWS as readonly string[]).includes(props.profile._tab)
    ? (props.profile._tab as NetworkView)
    : "graphe",
);
const id = computed(() => "np-vue-" + props.profile._uid);
const state = computed(() => adm.networkContext.state);
const rows = computed(() => viewDestinations(props.profile, adm.networkContext).map(labelRow));
const rules = computed(() => appliedRules(props.profile, adm.networkContext));
const text = computed(() => (rules.value.kind === "rules" ? rulesText(rules.value) : ""));
const source = computed(() => {
  const view = sourceView(props.profile, adm.networkContext);
  return { sudo: showText(view.sudo), network: showText(view.network) };
});
const accounts = computed(() => (adm.networkAccounts === null ? null : adm.profileAccounts(props.profile)));
const height = computed(() => rows.value.length * STEP - GAP_REM * 16);
const noAccounts = computed(() =>
  state.value === "pending" ? t("common:states.loading") : t("admin:network.panel.accounts_unavailable"),
);

const address = (value: string): boolean => /^[0-9./]+$/.test(value);

/** Arrow from the sandbox (middle of its box) to the card of row `i`. */
function arc(i: number): string {
  const y0 = height.value / 2;
  const y = i * STEP + (ROW_REM * 16) / 2;
  return `M0,${y0} C${WIDTH * 0.55},${y0} ${WIDTH * 0.45},${y} ${WIDTH - 2},${y}`;
}

function byKeyboard(ev: KeyboardEvent): void {
  const step = ev.key === "ArrowRight" ? 1 : ev.key === "ArrowLeft" ? -1 : 0;
  if (!step && ev.key !== "Home" && ev.key !== "End") return;
  ev.preventDefault();
  const n = TABS.length;
  const i = TABS.findIndex((o) => o.key === tab.value);
  const target = ev.key === "Home" ? 0 : ev.key === "End" ? n - 1 : (i + step + n) % n;
  const o = TABS[target];
  if (!o) return;
  adm.chooseNetworkView(props.profile, o.key);
  (ev.currentTarget as HTMLElement).querySelectorAll<HTMLElement>("[role=tab]")[target]?.focus();
}
</script>

<template>
  <div class="np-panneau min-w-0">
    <div class="np-panneau__tete">
      <span class="np-panneau__titre"
        ><i class="ph ph-eye" aria-hidden="true"></i>{{ t("admin:network.panel.title") }}</span
      >
      <div
        class="np-seg np-seg--xs ml-auto"
        role="tablist"
        :aria-label="t('admin:network.panel.view_aria')"
        @keydown="byKeyboard"
      >
        <button
          v-for="o in TABS"
          :id="id + '-onglet-' + o.key"
          :key="o.key"
          type="button"
          role="tab"
          :class="['np-seg__btn', tab === o.key ? 'is-on' : '']"
          :aria-selected="tab === o.key ? 'true' : 'false'"
          :aria-controls="id + '-panneau'"
          :tabindex="tab === o.key ? 0 : -1"
          @click="adm.chooseNetworkView(profile, o.key)"
        >
          <i :class="['ph', o.icon]" aria-hidden="true"></i> {{ t(o.label) }}
        </button>
      </div>
    </div>

    <p v-if="adm.remoteHosts" class="np-aide np-aide--info">
      <i class="ph ph-info shrink-0" aria-hidden="true"></i>{{ t("admin:network.panel.survey_help") }}
    </p>

    <div
      :id="id + '-panneau'"
      :key="tab"
      role="tabpanel"
      :aria-labelledby="id + '-onglet-' + tab"
      class="np-fondu"
      :data-vue="tab"
    >
      <template v-if="tab === 'graphe'">
        <div class="np-graphe">
          <div class="np-graphe__grille">
            <div class="np-graphe__source">
              <span class="np-graphe__titre"
                ><i class="ph ph-cube" aria-hidden="true"></i>{{ t("admin:network.panel.source") }}</span
              >
              <span>{{
                accounts !== null
                  ? t("admin:network.panel.accounts_count", { count: accounts.length })
                  : state === "pending"
                    ? t("admin:network.panel.accounts_loading")
                    : t("admin:network.panel.accounts_unavailable_lower")
              }}</span>
              <span>{{ source.sudo }}</span>
              <span>{{ source.network }}</span>
            </div>
            <svg
              class="np-graphe__fleches"
              :viewBox="'0 0 ' + WIDTH + ' ' + height"
              :style="{ height: height / 16 + 'rem' }"
              aria-hidden="true"
            >
              <defs>
                <marker
                  v-for="v in VERDICTS"
                  :id="id + '-fleche-' + v"
                  :key="v"
                  viewBox="0 0 8 8"
                  refX="7"
                  refY="4"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto"
                >
                  <path d="M0,0 L8,4 L0,8 z" :class="'np-fl--' + v" />
                </marker>
              </defs>
              <path
                v-for="(l, i) in rows"
                :key="l.key"
                :class="['np-arc', 'np-arc--' + l.verdict]"
                :d="arc(i)"
                :marker-end="'url(#' + id + '-fleche-' + l.verdict + ')'"
              />
            </svg>
            <ul class="np-graphe__dest" :style="GRID_STYLE">
              <li
                v-for="l in rows"
                :key="l.key"
                :class="['np-dest', 'np-dest--' + l.verdict]"
                :title="
                  t('admin:network.panel.dest_title', {
                    name: l.name,
                    verdict: t(VERDICT_LABELS[l.verdict]),
                    detail: l.detail,
                  })
                "
              >
                <span class="np-dest__nom"
                  ><i :class="['ph', l.icon]" aria-hidden="true"></i
                  ><span :class="['np-dest__texte', address(l.name) ? 'np-mono' : '']">{{ l.name }}</span
                  ><i v-if="l.risk" class="ph ph-warning-circle np-risque" aria-hidden="true"></i
                  ><span class="sr-only">{{ ", " + t(VERDICT_LABELS[l.verdict]).toLowerCase() }}</span
                  ><span v-if="l.risk" class="sr-only">{{ t("admin:network.panel.sr_risk") }}</span></span
                >
                <span class="np-dest__detail">{{ l.detail }}</span>
              </li>
            </ul>
          </div>
        </div>
        <div class="np-legende">
          <span v-for="v in VERDICTS" :key="v"
            ><svg viewBox="0 0 26 8" aria-hidden="true">
              <path :class="['np-arc', 'np-arc--' + v]" d="M1,4 L25,4" /></svg
            >{{ t(LEGENDS[v]) }}</span
          >
          <span
            ><i class="ph ph-warning-circle np-risque" aria-hidden="true"></i
            >{{ t("admin:network.panel.risk_legend") }}</span
          >
        </div>
      </template>

      <div v-else-if="tab === 'tableau'" class="overflow-x-auto">
        <table class="np-table">
          <thead>
            <tr>
              <th scope="col">{{ t("admin:network.panel.col_destination") }}</th>
              <th scope="col">{{ t("admin:network.panel.col_ports") }}</th>
              <th scope="col">{{ t("admin:network.panel.col_verdict") }}</th>
              <th scope="col">{{ t("admin:network.panel.col_detail") }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="l in rows" :key="l.key">
              <td :class="{ 'np-mono': address(l.name) }">
                {{ l.name
                }}<i
                  v-if="l.risk"
                  class="ph ph-warning-circle np-risque"
                  :title="t('admin:network.panel.risk_title')"
                  aria-hidden="true"
                ></i
                ><span v-if="l.risk" class="sr-only"> {{ t("admin:network.panel.risk_paren") }}</span>
              </td>
              <td class="np-mono">{{ l.ports || "—" }}</td>
              <td>
                <span :class="['np-verdict', 'np-verdict--' + l.verdict]"
                  ><i :class="['ph', VERDICT_ICONS[l.verdict]]" aria-hidden="true"></i
                  >{{ t(VERDICT_LABELS[l.verdict]) }}</span
                >
              </td>
              <td class="np-table__d">{{ l.detail }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <template v-else>
        <p v-if="rules.kind === 'no-network'" class="np-vide">
          <i class="ph ph-prohibit" aria-hidden="true"></i>{{ t("admin:network.panel.no_interface") }}
        </p>
        <p v-else-if="rules.kind === 'no-filter'" class="np-vide">
          <i class="ph ph-warning" aria-hidden="true"></i>{{ t("admin:network.panel.no_filter") }}
        </p>
        <p v-else-if="rules.kind === 'unknown-machine'" class="np-vide">
          <i class="ph ph-warning" aria-hidden="true"></i
          >{{
            state === "pending"
              ? t("admin:network.panel.machine_reading")
              : adm.networkContext.machine === null
                ? t("admin:network.panel.machine_unavailable")
                : t("admin:network.panel.machine_no_ipv4")
          }}
        </p>
        <template v-else>
          <div class="np-regles__tete">
            <span class="np-aide">{{ t("admin:network.panel.rules_help") }}</span>
            <button type="button" class="adm-btn adm-btn--sm ml-auto" @click="adm.copyNetworkRules(profile)">
              <i class="ph ph-copy" aria-hidden="true"></i> {{ t("common:actions.copy") }}
            </button>
          </div>
          <p v-if="rules.unread.length" class="np-aide np-aide--warn">
            <i class="ph ph-warning shrink-0" aria-hidden="true"></i
            >{{
              state === "loaded"
                ? t("admin:network.panel.recorded_missing", { names: rules.unread.join(", ") })
                : state === "pending"
                  ? t("admin:network.panel.resolving")
                  : t("admin:network.panel.resolution_unavailable")
            }}
          </p>
          <pre class="np-regles">{{ text }}</pre>
        </template>
      </template>
    </div>

    <div class="np-comptes">
      <span class="np-sec__t"
        ><i class="ph ph-users" aria-hidden="true"></i
        >{{
          accounts === null
            ? t("admin:network.panel.accounts")
            : t("admin:network.panel.accounts_count", { count: accounts.length })
        }}</span
      >
      <span v-if="accounts === null" class="np-chips__empty">{{ noAccounts }}</span>
      <template v-else>
        <span v-for="c in accounts.slice(0, ACCOUNTS_SHOWN)" :key="c.user_id" class="np-compte"
          >{{ c.username }}
          <small>{{ t(ORIGINS[c.origin] ?? "admin:network.panel.origin.default") }}</small></span
        >
        <span v-if="accounts.length > ACCOUNTS_SHOWN" class="np-chips__empty">{{
          t("admin:network.panel.and_others", { count: accounts.length - ACCOUNTS_SHOWN })
        }}</span>
        <span v-if="!accounts.length" class="np-chips__empty">{{ t("admin:network.panel.no_account") }}</span>
      </template>
      <button type="button" class="adm-link np-comptes__lien" @click="adm.goAdminPage('accounts')">
        {{ t("admin:network.panel.enforce_profile") }}
      </button>
    </div>
  </div>
</template>
