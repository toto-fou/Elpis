<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/AppearancePreview.vue — beside the settings of an Appearance page: the home screen of the chat or the sign-in card, as the values being edited would show it. -->
<script setup lang="ts">
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { ELPIS_LOGO } from "../../features/common/logo";
import { chosenLoginColors } from "../../features/common/login-colors";
import { t } from "../../platform/i18n";
import { mascotLabel } from "../../utils/look-names";

const adm = useAdminDomain();
const signIn = adm.adminTab === "login-page";
const form = computed(() => adm.configForm!);
const name = computed(() => form.value.app_info.name || "Elpis");
const colors = computed(() => chosenLoginColors(form.value.login_page));
const welcome = computed(() => form.value.welcome);
const animated = computed(() => adm.adminTab === "welcome" && welcome.value.scene.mascottes_on);
</script>

<template>
  <figure class="sv-preview">
    <div v-if="signIn" class="sv-preview__screen" :style="colors && { background: colors.bg_color }">
      <div
        class="sv-preview__card"
        :style="colors && { background: colors.card_color, color: colors.text_color }"
      >
        <img :src="form.login_page.logo_b64 || ELPIS_LOGO" alt="" />
        <b>{{ form.login_page.title || t("admin:settings.login.title_default") }}</b>
        <span v-if="form.login_page.subtitle">{{ form.login_page.subtitle }}</span>
        <i></i><i></i>
        <em :style="colors && { background: colors.btn_color }">{{ t("admin:preview.sign_in") }}</em>
      </div>
    </div>
    <div v-else class="sv-preview__screen">
      <div class="sv-preview__rail">
        <img :src="form.app_info.logo_b64 || ELPIS_LOGO" alt="" /><b>{{ name }}</b
        ><i></i><i></i><i></i>
      </div>
      <div class="sv-preview__chat">
        <div
          v-if="animated"
          :ref="
            (el) => {
              adm.homePreview = el as typeof adm.homePreview;
            }
          "
          class="accueil sv-preview__scene"
        ></div>
        <template v-else>
          <img v-if="welcome.type === 'image'" :src="welcome.image_b64 || ELPIS_LOGO" alt="" />
          <i v-else class="ph" :class="welcome.icon || 'ph-sparkle'" aria-hidden="true"></i>
          <b>{{ t("admin:preview.greeting") }}</b>
        </template>
        <em>{{ t("admin:preview.write", { name }) }}</em>
      </div>
    </div>
    <figcaption>
      <template v-if="!animated">
        {{ t(signIn ? "admin:preview.sign_in_page" : "admin:preview.home") }}
      </template>
      <select v-else v-model="adm.customPreview" class="set-select" :aria-label="t('admin:preview.mascot')">
        <option v-for="m in adm.MASCOT_PREVIEWS" :key="m.id" :value="m.id">{{ mascotLabel(m) }}</option>
      </select>
    </figcaption>
  </figure>
</template>
