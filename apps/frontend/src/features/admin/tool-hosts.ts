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
import { valueOrNull } from "../../platform/http/result";
import { t } from "../../platform/i18n";

interface CtxToolHostsAdmin {
  showToast?(message: string, type?: string): void;
  openConfirm?(title: string, message: string, danger: boolean, label?: string): Promise<boolean>;
}

export function setupAdminToolHosts(ctx: CtxToolHostsAdmin | null | undefined, http: HttpClient) {
  const toast = (m: string, type?: string): void => ctx?.showToast?.(m, type);
  const toolhosts: Ref<ReponseHotesOutils | null> = ref(null);
  const toolhostMoveTarget: Ref<Record<string, string>> = ref({});
  const toolhostBusy = ref(false);

  async function loadToolhosts(): Promise<void> {
    toolhosts.value = valueOrNull(
      await http.request("/api/admin/toolhosts", {}, { schema: schemaReponseHotesOutils }),
    );
  }

  async function action(userId: string | number, migrate: boolean): Promise<void> {
    const host = toolhostMoveTarget.value[userId];
    if (!host || toolhostBusy.value) return;
    const ok = await ctx?.openConfirm?.(
      migrate ? t("admin:sandbox.hosts.migrate_title") : t("admin:sandbox.hosts.reassign_confirm_title"),
      migrate
        ? t("admin:sandbox.hosts.migrate_body", { userId, host })
        : t("admin:sandbox.hosts.assign_body", { userId, host }),
      migrate,
      migrate ? t("admin:sandbox.hosts.migrate") : t("admin:sandbox.hosts.assign"),
    );
    if (!ok) return;
    toolhostBusy.value = true;
    try {
      const url =
        "/api/admin/toolhosts/placements/" + encodeURIComponent(String(userId)) + (migrate ? "/migrate" : "");
      const init: RequestInit = {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ host_id: host }),
      };
      const r = migrate
        ? await http.request(url, init, { schema: schemaReponseMigrationPlacement })
        : await http.request(url, init, { schema: schemaReponsePlacement });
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
        const detail =
          r.type === "rejected" || r.type === "forbidden" || r.type === "server" || r.type === "conflict"
            ? r.error.detail
            : null;
        toast(detail || t("admin:sandbox.hosts.failed"), "error");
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
