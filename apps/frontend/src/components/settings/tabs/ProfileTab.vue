<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/tabs/ProfileTab.vue — "profile" tab of Settings. -->
<script setup lang="ts">
import TabHelp from "../TabHelp.vue";
import { useSettingsDomain } from "../../../features/settings/domain";
import { t } from "../../../platform/i18n";

const settings = useSettingsDomain();
</script>

<template>
  <!-- eslint-disable vue/multiline-html-element-content-newline -->
  <div class="space-y-5 max-w-xl">
    <TabHelp :title="t('settings:rail.profile.label')">{{ t("settings:profile.help") }}</TabHelp>

    <div class="flex items-center gap-4 p-4 bg-slate-50 rounded-xl">
      <div class="w-14 h-14 rounded-xl flex items-center justify-center shrink-0 overflow-hidden">
        <img
          v-if="settings.user.avatar"
          :src="'/avatars/' + settings.user.avatar"
          class="w-full h-full object-cover"
        />
        <div
          v-else
          class="w-full h-full bg-blue-600 flex items-center justify-center text-white font-bold text-xl"
        >
          {{ settings.user.username.substring(0, 2).toUpperCase() }}
        </div>
      </div>
      <div class="flex-1 min-w-0">
        <div class="font-semibold text-slate-800">{{ settings.user.username }}</div>
        <div
          class="text-xs font-semibold mt-0.5"
          :class="
            settings.user.role === 'admin'
              ? 'elpis-role-admin'
              : settings.user.role === 'moderator'
                ? 'text-amber-600'
                : 'text-slate-500'
          "
        >
          {{
            settings.user.role === "admin"
              ? t("settings:profile.role.admin")
              : settings.user.role === "moderator"
                ? t("settings:profile.role.moderator")
                : t("settings:profile.role.user")
          }}
        </div>
      </div>
      <div class="flex items-center gap-1.5 shrink-0">
        <label
          class="px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 rounded-md text-xs font-medium text-slate-600 cursor-pointer transition-colors"
          >{{ t("settings:profile.avatar.photo")
          }}<input type="file" class="hidden" accept="image/*" @change="settings.uploadAvatar"
        /></label>
        <button
          v-if="settings.user.avatar"
          :aria-label="t('settings:profile.avatar.remove')"
          class="px-2 py-1.5 bg-white border border-slate-200 hover:bg-red-50 hover:border-red-200 hover:text-red-600 text-slate-500 rounded-md text-xs transition-colors"
          @click="settings.removeAvatar"
        >
          <i class="ph ph-trash" aria-hidden="true"></i>
        </button>
      </div>
    </div>

    <div v-if="settings.user.password_managed === true" class="set-block" data-mot-de-passe-gere>
      <div class="flex items-center gap-2 text-sm text-slate-600">
        <i class="ph ph-lock-key text-slate-400" aria-hidden="true"></i>
        {{ t("settings:profile.password.managed") }}
      </div>
    </div>
    <div v-else class="set-block">
      <div
        class="flex items-center justify-between cursor-pointer"
        @click="settings.showPasswordChange = !settings.showPasswordChange"
      >
        <div class="flex items-center gap-2 text-sm font-medium text-slate-700">
          <i class="ph ph-lock-key text-slate-400"></i> {{ t("settings:profile.password.title") }}
        </div>
        <i
          class="ph text-slate-400 text-xs transition-transform"
          :class="settings.showPasswordChange ? 'ph-caret-up' : 'ph-caret-down'"
        ></i>
      </div>
      <div v-if="settings.showPasswordChange" class="space-y-2.5 mt-3 pt-3 border-t border-slate-100">
        <input
          v-model="settings.passwordForm.old_password"
          type="password"
          :aria-label="t('settings:profile.password.current')"
          :placeholder="t('settings:profile.password.current')"
          class="set-input"
        />
        <input
          v-model="settings.passwordForm.new_password"
          type="password"
          :aria-label="t('settings:profile.password.new')"
          :placeholder="t('settings:profile.password.new')"
          class="set-input"
        />
        <input
          v-model="settings.passwordForm.confirm_password"
          type="password"
          :aria-label="t('settings:profile.password.confirm_label')"
          :placeholder="t('settings:profile.password.confirm')"
          class="set-input"
        />
        <p
          v-if="
            settings.passwordForm.new_password &&
            settings.passwordForm.confirm_password &&
            settings.passwordForm.new_password !== settings.passwordForm.confirm_password
          "
          role="alert"
          class="text-xs text-red-500"
        >
          {{ t("settings:profile.password.mismatch") }}
        </p>
        <button
          :disabled="
            settings.passwordSaving ||
            !settings.passwordForm.old_password ||
            !settings.passwordForm.new_password ||
            settings.passwordForm.new_password !== settings.passwordForm.confirm_password
          "
          class="w-full bg-blue-600 hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed text-white py-2 rounded-lg font-medium text-sm transition-colors inline-flex items-center justify-center gap-2"
          @click="settings.changeMyPassword"
        >
          <i v-if="settings.passwordSaving" class="ph ph-spinner-gap animate-spin" aria-hidden="true"></i>
          {{
            settings.passwordSaving
              ? t("settings:profile.password.updating")
              : t("settings:profile.password.update")
          }}
        </button>
      </div>
    </div>
  </div>
</template>
