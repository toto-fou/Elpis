<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/SkinsPage.vue — Appearance › Skins: the one everybody gets, those offered beside it, whether the accounts choose, and the way to add some. -->
<script setup lang="ts">
import type { SkinConsole } from "@elpis/contracts";
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { t } from "../../platform/i18n";
import { skinDescription, skinLabel } from "../../utils/look-names";
import ChoiceList from "./ChoiceList.vue";
import ConsoleRow from "./ConsoleRow.vue";
import ConsoleSwitch from "./ConsoleSwitch.vue";
import ServicePage from "./ServicePage.vue";
import SkinEditor from "./SkinEditor.vue";

const CHOICE = [
  { value: false, text: t("admin:appearance.skins.free") },
  { value: true, text: t("admin:appearance.skins.enforced") },
];

const adm = useAdminDomain();
const offered = computed(() => adm.skinAdm.list.filter((s) => s.enabled));
const about = (s: SkinConsole): string =>
  [skinDescription(s), s.brand?.name, s.version, s.author, s.license].filter(Boolean).join(" · ");
</script>

<template>
  <ServicePage>
    <template #first>
      <ConsoleRow
        :label="t('admin:appearance.skins.default')"
        :hint="t('admin:appearance.skins.default_help')"
        for="skins-default"
      >
        <select id="skins-default" v-model="adm.skinAdm.default" class="set-select">
          <option v-for="s in offered" :key="s.id" :value="s.id">{{ skinLabel(s) }}</option>
        </select>
      </ConsoleRow>
      <ul class="sv-skins" :aria-label="t('admin:nav.pages.skins.label')">
        <li
          v-for="s in adm.skinAdm.list"
          :key="s.id"
          :class="{ 'is-off': adm.skinAdm.enforced ? s.id !== adm.skinAdm.default : !s.enabled }"
        >
          <span
            class="adm-swatch"
            :style="{ '--sw-rail': s.sw[0], '--sw-bg': s.sw[1], '--sw-acc': s.sw[2] }"
            aria-hidden="true"
          ></span>
          <b :title="about(s)">{{ skinLabel(s) }}</b>
          <span class="sv-skins__acts">
            <template v-if="s.source === 'plugin'">
              <button
                type="button"
                class="adm-btn adm-btn--icon"
                :title="t('common:actions.edit')"
                :aria-label="t('admin:appearance.skins.edit_aria', { name: skinLabel(s) })"
                :disabled="!!adm.skinEd"
                @click="adm.skinEdit(s)"
              >
                <i class="ph ph-pencil-simple" aria-hidden="true"></i>
              </button>
              <button
                type="button"
                class="adm-btn adm-btn--icon"
                :title="t('common:actions.delete')"
                :aria-label="t('admin:appearance.skins.delete_aria', { name: skinLabel(s) })"
                :disabled="s.is_default || s.id === adm.skinAdm.default || adm.skinAdmBusy === s.id"
                @click="adm.skinDelete(s)"
              >
                <i class="ph ph-trash" aria-hidden="true"></i>
              </button>
            </template>
            <button
              v-if="s.id"
              type="button"
              class="adm-btn adm-btn--icon"
              :title="t('admin:appearance.skins.export_title')"
              :aria-label="t('admin:appearance.skins.export_aria', { name: skinLabel(s) })"
              @click="adm.skinExport(s)"
            >
              <i class="ph ph-download-simple" aria-hidden="true"></i>
            </button>
          </span>
          <span v-if="s.id === adm.skinAdm.default" class="adm-pill">{{ t("admin:settings.default") }}</span>
          <ConsoleSwitch
            v-else
            v-model="s.enabled"
            text=""
            :aria-label="t('admin:appearance.skins.offer', { name: skinLabel(s) })"
            :disabled="adm.skinLocked(s) || adm.skinAdm.enforced"
          />
        </li>
      </ul>
      <ConsoleRow
        for="skins-choice"
        :label="t('admin:appearance.skins.choice')"
        :hint="t('admin:appearance.skins.choice_help')"
      >
        <ChoiceList id="skins-choice" v-model="adm.skinAdm.enforced" :options="CHOICE" />
      </ConsoleRow>
      <div class="sv-foot">
        <button type="button" class="adm-btn adm-tool" :disabled="!!adm.skinEd" @click="adm.skinNew()">
          <i class="ph ph-plus" aria-hidden="true"></i>{{ t("admin:appearance.skins.create") }}
        </button>
        <span class="adm-btn adm-tool sv-file" :title="t('admin:appearance.skins.import_title')">
          <i
            class="ph"
            :class="adm.skinAdmBusy === '__import' ? 'ph-spinner-gap animate-spin' : 'ph-upload-simple'"
            aria-hidden="true"
          ></i
          >{{ t("admin:appearance.skins.import") }}
          <input
            type="file"
            accept=".zip,application/zip"
            :aria-label="t('admin:appearance.skins.import')"
            :disabled="adm.skinAdmBusy === '__import'"
            @change="adm.skinImportFile"
          />
        </span>
        <p v-if="adm.skinImportErr" class="sv-problem" role="alert">
          <i class="ph ph-warning" aria-hidden="true"></i>{{ adm.skinImportErr }}
        </p>
      </div>
    </template>
    <template v-if="adm.skinEd" #below><SkinEditor /></template>
  </ServicePage>
</template>
