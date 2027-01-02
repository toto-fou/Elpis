// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/tool-hosts.ts — console › Sandbox › Tool hosts: host status, assignment and account migration (`/api/admin/toolhosts*`). */
import {
  schemaReponseHotesOutils,
  schemaReponseMigrationPlacement,
  schemaReponsePlacement,
} from "@elpis/contracts";
import type { ReponseHotesOutils } from "@elpis/contracts";
import { ref } from "vue";
import type { Ref } from "vue";

import type { HttpClient } from "../../platform/http/client";
import { t } from "../../platform/i18n";
import type { PageDialogs } from "../../utils/dialogs";
import { pageReader } from "./load-tracking";

export function setupAdminToolHosts(ctx: PageDialogs | null | undefined, http: HttpClient) {
  const toast = (m: string, type?: string): void => ctx?.showToast?.(m, type);
  const toolhosts: Ref<ReponseHotesOutils | null> = ref(null);
  const toolhostMoveTarget: Ref<Record<string, string>> = ref({});
  const toolhostBusy = ref(false);

  const loadToolhosts = pageReader(
    http,
    "loadToolhosts",
    "/api/admin/toolhosts",
    schemaReponseHotesOutils,
    (reply) => (toolhosts.value = reply),
  );

  async function action(userId: string | number, migrate: boolean): Promise<void> {
    const host = toolhostMoveTarget.value[userId];
    if (!host || toolhostBusy.value) return;
    const placed = toolhosts.value?.placements.find((p) => String(p.user_id) === String(userId));
    const name = placed?.username || `#${userId}`;
    const ok = await ctx?.openConfirm?.(
      migrate ? t("admin:sandbox.hosts.migrate_title") : t("admin:sandbox.hosts.reassign_confirm_title"),
      migrate
        ? t("admin:sandbox.hosts.migrate_body", { name, host })
        : t("admin:sandbox.hosts.assign_body", { name, host }),
      migrate,
      migrate ? t("admin:sandbox.hosts.migrate") : t("admin:sandbox.hosts.assign"),
    );
    if (!ok) return;
    toolhostBusy.value = true;
    try {
      const url =
        "/api/admin/toolhosts/placements/" + encodeURIComponent(String(userId)) + (migrate ? "/migrate" : "");
      const body = { host_id: host };
      const r = migrate
        ? await http.post(url, body, schemaReponseMigrationPlacement)
        : await http.post(url, body, schemaReponsePlacement);
      if (r.type === "ok") {
        const files = (r.value as { files?: unknown }).files;
        toast(
          migrate
            ? t("admin:sandbox.hosts.migrated", { value: Number(files) || 0 })
            : t("admin:sandbox.hosts.assigned"),
          "success",
        );
        toolhostMoveTarget.value[userId] = "";
      } else {
        toast(("error" in r && r.error.detail) || t("admin:sandbox.hosts.failed"), "error");
      }
    } finally {
      toolhostBusy.value = false;
      await loadToolhosts();
    }
  }

  return {
    toolhosts,
    toolhostMoveTarget,
    toolhostBusy,
    loadToolhosts,
    migrateToolhostPlacement: (userId: string | number) => action(userId, true),
    assignToolhostPlacement: (userId: string | number) => action(userId, false),
  };
}
