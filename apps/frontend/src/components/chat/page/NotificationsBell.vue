<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/NotificationsBell.vue — bell at the foot of the sidebar and its bubble: notifications, newest first, read and unread, deletion, pagination. -->
<script setup lang="ts">
import { computed } from "vue";

import { BAR_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { t } from "../../../platform/i18n";
import TransitionMenu from "../../common/TransitionMenu.vue";

const b = useDomain(BAR_DOMAIN_KEY);
const label = computed(() =>
  b.notifUnread
    ? t("chat:page.notifications.unread", { count: b.notifUnread })
    : t("chat:page.notifications.title"),
);
</script>

<template>
  <!-- `data-notif-pop`: a click outside the bell and its panel closes it (outside-click.ts). -->
  <div data-notif-pop>
    <button
      type="button"
      class="elpis-rail-tool"
      :title="label"
      :aria-pressed="b.showNotifPanel"
      @click="b.toggleNotifPanel"
    >
      <i class="ph" :class="b.notifUnread ? 'ph-bell-ringing' : 'ph-bell'" aria-hidden="true"></i>
      <span v-if="b.notifUnread" role="status" :aria-label="label" class="elpis-rail-unread">{{
        b.notifUnread > 99 ? "99+" : b.notifUnread
      }}</span>
    </button>
    <TransitionMenu up>
      <div v-if="b.showNotifPanel" class="menu-ancre-gauche elpis-bubble elpis-bubble--up elpis-notif-pop">
        <header>
          <b>{{ t("chat:page.notifications.title") }}</b>
          <template v-if="b.notifications.length">
            <button
              type="button"
              class="elpis-rail-tool"
              :title="t('chat:page.notifications.mark_all_title')"
              @click="b.markAllNotifsRead"
            >
              <i class="ph ph-checks" aria-hidden="true"></i>
            </button>
            <button
              type="button"
              class="elpis-rail-tool"
              :title="t('chat:page.notifications.clear_title')"
              data-notif-effacer
              @click="b.clearNotifs"
            >
              <i class="ph ph-trash" aria-hidden="true"></i>
            </button>
          </template>
        </header>
        <hr />
        <div v-if="b.notifications.length" class="elpis-rail-scroll">
          <div v-for="n in b.notifications" :key="n.id" class="elpis-rail-chat">
            <button
              type="button"
              class="elpis-rail-row elpis-rail-notif"
              :title="b.notifTitle(n)"
              :data-unread="b.isNotifNew(n) || null"
              @click="b.openNotifItem(n)"
            >
              <i class="ph" :class="b.notifIcon(n.kind)" aria-hidden="true"></i>
              <span>
                <span v-if="b.isNotifNew(n)" class="sr-only">{{
                  t("chat:page.notifications.unread_prefix")
                }}</span>
                <small>{{ b.notifTimeAgo(n.created_at, b.notifNowTick) }}</small>
                <span class="elpis-rail-notif-title">{{ b.notifTitle(n) }}</span>
                <span v-if="b.notifBody(n)" :title="b.notifBody(n)">{{ b.notifBody(n) }}</span>
              </span>
            </button>
            <button
              type="button"
              class="ph elpis-rail-tool"
              :class="n.read_at ? 'ph-circle' : 'ph-check'"
              :title="
                n.read_at ? t('chat:page.notifications.mark_unread') : t('chat:page.notifications.mark_read')
              "
              @click="b.toggleNotifReadState(n)"
            ></button>
            <button
              type="button"
              class="ph ph-x elpis-rail-tool"
              :title="t('common:actions.delete')"
              @click="b.deleteNotif(n.id)"
            ></button>
          </div>
          <button
            v-if="b.notifHasMore"
            type="button"
            class="elpis-rail-row"
            :disabled="b.notifLoading"
            @click="b.loadMoreNotifs"
          >
            <i class="ph ph-arrow-down" aria-hidden="true"></i>
            <span>{{
              b.notifLoading ? t("common:states.loading") : t("chat:page.notifications.see_more")
            }}</span>
          </button>
        </div>
        <p v-else-if="b.notifLoading" class="elpis-rail-note">{{ t("common:states.loading") }}</p>
        <template v-else-if="b.notifError">
          <p class="elpis-rail-note">{{ t("chat:page.notifications.load_failed") }}</p>
          <button type="button" class="elpis-rail-row" @click="b.loadNotifications">
            <i class="ph ph-arrow-clockwise" aria-hidden="true"></i>
            <span>{{ t("common:actions.retry") }}</span>
          </button>
        </template>
        <p v-else class="elpis-rail-note">{{ t("chat:page.notifications.empty") }}</p>
      </div>
    </TransitionMenu>
  </div>
</template>
