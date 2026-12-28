<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/VideoEngineCard.vue — console › Images: the video engine of the Studio, its address, its test and its limits. -->
<script setup lang="ts">
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { t } from "../../platform/i18n";
import ConsoleCardHead from "./ConsoleCardHead.vue";
import ConsoleNumberField from "./ConsoleNumberField.vue";
import ConsoleRow from "./ConsoleRow.vue";
import ConsoleSwitch from "./ConsoleSwitch.vue";

const adm = useAdminDomain();
const video = computed(() => adm.configForm?.video);
const trial = computed(() => adm.videoTest);
const URL_EXAMPLE = "http://10.0.0.5:8085";
const PEM_EXAMPLE = "-----BEGIN CERTIFICATE-----";
</script>

<template>
  <section id="video" class="adm-card scroll-mt-32">
    <ConsoleCardHead
      icon="ph-film-strip"
      :title="t('admin:connections.video.title')"
      :hint="t('admin:connections.video.help')"
    />
    <div v-if="video" class="adm-rows">
      <ConsoleRow
        bare
        :label="t('admin:connections.voice.activation')"
        :hint="t('admin:connections.video.enable_help')"
        for="cnx-video-on"
      >
        <ConsoleSwitch id="cnx-video-on" v-model="video.enabled" data-field="config:video.enabled" />
      </ConsoleRow>
      <ConsoleRow
        bare
        :label="t('admin:connections.video.url')"
        :hint="t('admin:connections.video.url_help')"
        for="cnx-video-url"
      >
        <input
          id="cnx-video-url"
          v-model="video.url"
          data-field="config:video.url"
          :placeholder="URL_EXAMPLE"
          class="set-input font-mono text-xs"
        />
      </ConsoleRow>
      <template v-if="video.url.startsWith('https')">
        <ConsoleRow bare :label="t('admin:connections.video.verify')" for="cnx-video-verify">
          <ConsoleSwitch
            id="cnx-video-verify"
            v-model="video.verify"
            data-field="config:video.verify"
            :off-label="t('admin:connections.images.unverified')"
          />
        </ConsoleRow>
        <ConsoleRow
          v-if="video.verify"
          bare
          :label="t('admin:connections.images.ca')"
          :hint="t('admin:connections.images.ca_help')"
          for="cnx-video-ca"
          class="adm-row--top"
        >
          <textarea
            id="cnx-video-ca"
            v-model="video.ca_pem"
            data-field="config:video.ca_pem"
            rows="3"
            :placeholder="PEM_EXAMPLE"
            class="set-input font-mono text-xs"
          ></textarea>
        </ConsoleRow>
      </template>
      <ConsoleRow bare :label="t('admin:connections.voice.check')" class="adm-row--top">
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
      </ConsoleRow>
      <ConsoleRow bare :label="t('admin:connections.video.max_seconds')" for="cnx-video-seconds">
        <ConsoleNumberField
          id="cnx-video-seconds"
          v-model="video.max_seconds"
          data-field="config:video.max_seconds"
          min="1"
          max="30"
          :unit="t('admin:fields.unit_s')"
        />
      </ConsoleRow>
      <ConsoleRow
        bare
        :label="t('admin:connections.images.max_side')"
        :hint="t('admin:connections.video.max_side_help')"
        for="cnx-video-side"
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
      </ConsoleRow>
      <ConsoleRow
        bare
        :label="t('admin:connections.engine.timeout')"
        :hint="t('admin:connections.images.timeout_help')"
        for="cnx-video-timeout"
      >
        <ConsoleNumberField
          id="cnx-video-timeout"
          v-model="video.timeout_sec"
          data-field="config:video.timeout_sec"
          min="60"
          max="14400"
          :unit="t('admin:fields.unit_s')"
        />
      </ConsoleRow>
    </div>
  </section>
</template>
