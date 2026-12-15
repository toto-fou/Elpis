<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/message/MemoryEffect.vue — one memory write of the message: label, detail read from the log (op), undo, manage. -->
<script setup lang="ts">
import { computed } from "vue";

import { THREAD_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { t } from "../../../platform/i18n";

import LiveLabel from "../../common/LiveLabel.vue";
import type { EffectLine } from "../../../features/chat/message/types";

const props = defineProps<{ line: EffectLine }>();
const thread = useDomain(THREAD_DOMAIN_KEY);
const detail = computed(() => thread.effectDetail(props.line));
</script>

<template>
  <div
    class="elpis-effect"
    :class="{ 'is-error': line.error, 'is-full': line.full, 'is-open': thread.effectIsOpen(line) }"
    data-effect-memory
  >
    <button
      type="button"
      class="elpis-effect-head"
      :disabled="line.running"
      :aria-expanded="thread.effectIsOpen(line) ? 'true' : 'false'"
      @click="thread.toggleEffect(line)"
    >
      <i class="ph ph-brain elpis-effect-ico" aria-hidden="true"></i>
      <LiveLabel class="elpis-effect-label" :live="line.running" :text="line.label" />
      <span v-if="line.storeLabel" class="elpis-effect-store">· {{ line.storeLabel }}</span>
      <span v-if="line.title" class="elpis-effect-title">{{ line.title }}</span>
      <span v-if="detail?.data?.undone" class="elpis-effect-tag" data-effect-undone>{{
        t("chat:message.memory_effect.undone")
      }}</span>
      <i v-if="!line.running" class="ph ph-caret-right elpis-effect-caret" aria-hidden="true"></i>
    </button>
    <div v-if="thread.effectIsOpen(line)" class="elpis-effect-body" data-effect-body>
      <p v-if="line.full" class="elpis-effect-msg">
        {{ t("chat:message.memory_effect.full") }}
      </p>
      <p v-else-if="line.error" class="elpis-effect-msg is-error">
        {{ line.message || t("chat:message.memory_effect.write_failed") }}
      </p>
      <template v-else-if="line.op">
        <p v-if="!detail || detail.state === 'loading'" class="elpis-effect-msg">
          {{ t("common:states.loading") }}
        </p>
        <p v-else-if="detail.state === 'error'" class="elpis-effect-msg is-error">{{ detail.error }}</p>
        <template v-else-if="detail.data">
          <p v-if="detail.data.action === 'rewrite'" class="elpis-effect-msg">
            {{ t("chat:message.memory_effect.notes", { count: detail.data.n_before ?? 0 }) }} →
            {{ t("chat:message.memory_effect.notes", { count: detail.data.n_after ?? 0 }) }}
          </p>
          <div
            v-for="(note, ti) in detail.data.removed"
            :key="'r' + ti"
            class="elpis-effect-entry is-removed"
            data-effect-removed
          >
            {{ note }}
          </div>
          <div
            v-for="(note, ti) in detail.data.added"
            :key="'a' + ti"
            class="elpis-effect-entry is-added"
            data-effect-added
          >
            {{ note }}
          </div>
        </template>
      </template>
      <template v-else>
        <div v-if="line.content" class="elpis-effect-entry is-added">{{ line.content }}</div>
        <div v-else-if="line.target" class="elpis-effect-entry is-removed">{{ line.target }}</div>
      </template>
      <p v-if="detail?.state === 'ok' && detail.error" class="elpis-effect-msg is-error" role="alert">
        {{ detail.error }}
      </p>
      <div class="elpis-effect-actions">
        <button
          v-if="line.op && detail?.data?.can_undo"
          type="button"
          class="elpis-effect-btn"
          data-effect-undo
          :disabled="detail?.undoing"
          @click="thread.undoMemoryEffect(line)"
        >
          {{ t("chat:message.memory_effect.undo") }}
        </button>
        <button type="button" class="elpis-effect-btn" data-effect-manage @click="thread.manageMemory()">
          {{ t("chat:message.memory_effect.manage") }}
        </button>
      </div>
    </div>
  </div>
</template>
