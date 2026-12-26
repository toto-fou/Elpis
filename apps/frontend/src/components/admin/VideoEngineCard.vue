<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/VideoEngineCard.vue — console › Images: the video engine of the Studio, its address, its test and its limits. -->
<script setup lang="ts">
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { t } from "../../platform/i18n";
import ConsoleNumberField from "./ConsoleNumberField.vue";
import ConsoleSwitch from "./ConsoleSwitch.vue";

const adm = useAdminDomain();
const video = computed(() => adm.configForm?.video);
const trial = computed(() => adm.videoTest);
const URL_EXAMPLE = "http://10.0.0.5:8085";
const PEM_EXAMPLE = "-----BEGIN CERTIFICATE-----";
</script>

<template>
  <section id="video" class="adm-card scroll-mt-32">
    <header class="adm-card__head">
      <i class="ph ph-film-strip adm-card__icon" aria-hidden="true"></i>
      <div>
        <h3 class="adm-card__title">{{ t("admin:connections.video.title") }}</h3>
        <span class="sr-only">{{ t("admin:connections.video.help") }}</span>
      </div>
    </header>
    <div v-if="video" class="adm-rows">
      <div class="adm-row">
        <label class="adm-row__label" for="cnx-video-on" :title="t('admin:connections.video.enable_help')">{{
          t("admin:connections.voice.activation")
        }}</label>
        <ConsoleSwitch id="cnx-video-on" v-model="video.enabled" data-field="config:video.enabled" />
      </div>
      <div class="adm-row">
        <label class="adm-row__label" for="cnx-video-url" :title="t('admin:connections.video.url_help')">{{
          t("admin:connections.video.url")
        }}</label>
        <input
          id="cnx-video-url"
          v-model="video.url"
          data-field="config:video.url"
          :placeholder="URL_EXAMPLE"
          class="set-input font-mono text-xs"
        />
      </div>
      <template v-if="video.url.startsWith('https')">
        <div class="adm-row">
          <label class="adm-row__label" for="cnx-video-verify">{{
            t("admin:connections.video.verify")
          }}</label>
          <ConsoleSwitch
            id="cnx-video-verify"
            v-model="video.verify"
            data-field="config:video.verify"
            :off-label="t('admin:connections.images.unverified')"
          />
        </div>
        <div v-if="video.verify" class="adm-row adm-row--top">
          <label class="adm-row__label" for="cnx-video-ca" :title="t('admin:connections.images.ca_help')">{{
            t("admin:connections.images.ca")
          }}</label>
          <textarea
            id="cnx-video-ca"
            v-model="video.ca_pem"
            data-field="config:video.ca_pem"
            rows="3"
            :placeholder="PEM_EXAMPLE"
            class="set-input font-mono text-xs"
          ></textarea>
        </div>
      </template>
      <div class="adm-row adm-row--top">
        <span class="adm-row__label">{{ t("admin:connections.voice.check") }}</span>
        <div class="min-w-0">
          <button
            type="button"
            :disabled="trial.busy || !video.url"
            class="adm-btn adm-tool"
            data-video-test
            @click="adm.testVideoEngine()"
          >
            <i
              class="ph"
              :class="trial.busy ? 'ph-circle-notch animate-spin' : 'ph-pulse'"
              aria-hidden="true"
            ></i>
            {{ trial.busy ? t("admin:connections.images.testing") : t("admin:connections.connector.test") }}
          </button>
          <p
            v-if="trial.line"
            class="elpis-img-status mt-2"
            :class="trial.ok ? 'is-ok' : 'is-err'"
            role="status"
          >
            {{ trial.line }}
          </p>
        </div>
      </div>
      <div class="adm-row">
        <label class="adm-row__label" for="cnx-video-seconds">{{
          t("admin:connections.video.max_seconds")
        }}</label>
        <ConsoleNumberField
          id="cnx-video-seconds"
          v-model="video.max_seconds"
          data-field="config:video.max_seconds"
          min="1"
          max="30"
          :unit="t('admin:fields.unit_s')"
        />
      </div>
      <div class="adm-row">
        <label
          class="adm-row__label"
          for="cnx-video-side"
          :title="t('admin:connections.video.max_side_help')"
          >{{ t("admin:connections.images.max_side") }}</label
        >
        <ConsoleNumberField
          id="cnx-video-side"
          v-model="video.max_side"
          data-field="config:video.max_side"
          min="256"
          max="4096"
          step="64"
          :unit="t('admin:fields.unit_px')"
        />
      </div>
      <div class="adm-row">
        <label
          class="adm-row__label"
          for="cnx-video-timeout"
          :title="t('admin:connections.images.timeout_help')"
          >{{ t("admin:connections.engine.timeout") }}</label
        >
        <ConsoleNumberField
          id="cnx-video-timeout"
          v-model="video.timeout_sec"
          data-field="config:video.timeout_sec"
          min="60"
          max="14400"
          :unit="t('admin:fields.unit_s')"
        />
      </div>
    </div>
  </section>
</template>
