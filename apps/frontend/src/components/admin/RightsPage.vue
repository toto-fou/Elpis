<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/RightsPage.vue — Users › Groups and rights: one table, a right per row, what everyone gets, then what differs for each group. -->
<script setup lang="ts">
import { EVERYONE, RIGHTS } from "@elpis/contracts";
import type { Right } from "@elpis/contracts";
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { holderOfGroup } from "../../features/admin/rights";
import { RIGHT_SHOWN, rightSign } from "../../features/admin/settings";
import { t } from "../../platform/i18n";
import RightOptions from "./RightOptions.vue";
import SideMenu from "./SideMenu.vue";

const ICONS = { ok: "ph-check-circle", off: "ph-minus-circle", "": "" } as const;
const adm = useAdminDomain();

function cell(right: Right, holder: string) {
  const value = adm.rightOf(holder, right);
  const sign = rightSign(right, value);
  return {
    holder,
    sign,
    icon: ICONS[sign],
    text: adm.rightSaid(right, value),
    name: `${t(RIGHT_SHOWN[right].label)}, ${adm.holderName(holder)}`,
    inherited: holder !== EVERYONE && adm.ruleOf(holder, right) === undefined,
  };
}
const rows = computed(() => {
  const holders = [EVERYONE, ...adm.groupsList.map(({ id }) => holderOfGroup(id))];
  return RIGHTS.map((right) => ({
    right,
    ...RIGHT_SHOWN[right],
    cells: holders.map((holder) => cell(right, holder)),
  }));
});
</script>

<template>
  <div class="sv-page">
    <section class="adm-card sv-card">
      <div class="adm-rows">
        <div class="sv-scroll">
          <table class="sv-table rt-table" :style="{ '--rt-columns': adm.groupsList.length + 1 }">
            <thead>
              <tr>
                <th scope="col">{{ t("admin:rights.right") }}</th>
                <th scope="col">{{ t("admin:settings.everyone") }}</th>
                <th v-for="g in adm.groupsList" :key="g.id" scope="col">
                  <button
                    type="button"
                    class="sv-name"
                    :title="t('admin:rights.members', { count: g.member_count })"
                    @click="adm.showGroupAccounts(g.id)"
                  >
                    {{ g.name }} <span class="adm-unit">{{ g.member_count }}</span>
                  </button>
                </th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in rows" :key="row.right">
                <th scope="row" :title="t(row.hint)">
                  <i class="ph" :class="row.icon" aria-hidden="true"></i>{{ t(row.label) }}
                </th>
                <td v-for="c in row.cells" :key="c.holder">
                  <SideMenu
                    class="rt-cell"
                    :class="{ 'is-inherited': c.inherited }"
                    :label="c.name"
                    :aria-label="t('admin:rights.said', { right: c.name, value: c.text })"
                    :title="c.text"
                    :data-field="`rights:${c.holder}.${row.right}`"
                    :data-sign="c.sign || undefined"
                  >
                    <template #button>
                      <i v-if="c.icon" class="ph" :class="c.icon" aria-hidden="true"></i
                      ><span>{{ c.text }}</span>
                    </template>
                    <RightOptions :holder="c.holder" :right="row.right" />
                  </SideMenu>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="sv-foot">
          <button type="button" class="adm-btn adm-tool" @click="adm.startGroup()">
            <i class="ph ph-plus" aria-hidden="true"></i>{{ t("admin:accounts.new_group") }}
          </button>
          <p class="rt-legend">{{ t("admin:rights.legend") }}</p>
        </div>
      </div>
    </section>
  </div>
</template>
