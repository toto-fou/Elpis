<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/SandboxAlerts.vue — Sandbox pages: Docker not answering, image missing, containers still on former settings; nothing when all is well. -->
<script setup lang="ts">
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { t } from "../../platform/i18n";
import AlertList from "./AlertList.vue";
import type { Alert } from "./AlertList.vue";

const adm = useAdminDomain();

function dockerAlert(): Alert | null {
  const docker = adm.execHealthcheck;
  if (!docker || (docker.daemon_ok && docker.image_loaded)) return null;
  const again = {
    action: t("admin:sandbox.alerts.again"),
    icon: "ph-arrow-clockwise",
    run: adm.loadExecHealthcheck,
  };
  if (!docker.daemon_ok)
    return {
      ...again,
      id: "docker",
      level: "danger",
      title: t("admin:sandbox.alerts.docker"),
      detail: t("admin:sandbox.alerts.docker_help"),
      more: docker.error,
    };
  const { status, error } = docker.image_load_state;
  const detail =
    status === "loading"
      ? t("admin:sandbox.alerts.image_loading")
      : t(docker.archive_available ? "admin:sandbox.alerts.image_later" : "admin:sandbox.alerts.no_archive");
  return {
    ...again,
    id: "image",
    level: "warn",
    title: t("admin:sandbox.alerts.image"),
    detail: status === "error" && error ? String(error) : detail,
    more: docker.image,
  };
}

const alerts = computed(() => {
  const docker = dockerAlert();
  const stale = adm.staleNetContainers;
  const former: Alert | null = stale.length
    ? {
        id: "stale",
        level: "warn",
        title: t("admin:sandbox.alerts.stale", { count: stale.length }),
        detail: t("admin:sandbox.alerts.stale_help"),
        more: stale.map((c) => c.username || `#${c.user_id}`).join(", "),
        action: t("admin:sandbox.alerts.recreate"),
        icon: "ph-arrows-clockwise",
        busy: adm.staleNetBusy,
        run: adm.recreateStaleNetContainers,
      }
    : null;
  return [docker, former].filter((alert) => alert !== null);
});
</script>

<template>
  <AlertList v-if="alerts.length" :alerts="alerts" />
</template>
