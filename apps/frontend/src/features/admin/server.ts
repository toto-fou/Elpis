// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/server.ts — server restart from the console: confirmation, alert banner, reload once `/api/health` answers. */
import type { BaseAdmin } from "./state";
import { log } from "../../platform/log";
import { t } from "../../platform/i18n";

export function createServer(b: BaseAdmin) {
  const { ctx, e, http } = b;

  async function restartServer(): Promise<void> {
    const n = e.restartPending.value.length;
    const confirmed = await ctx.openConfirm(
      t("admin:general.server.restart.title"),
      (n ? t("admin:general.server.restart.pending", { count: n }) : "") +
        t("admin:general.server.restart.body"),
      true,
      t("admin:general.server.restart.confirm"),
    );
    if (!confirmed) return;
    // The server drops the connection while restarting: the request outcome is not read.
    await http.request("/api/admin/restart", { method: "POST" });
    // The modal shows at once, without waiting for the event stream.
    ctx.systemAlert.value = t("admin:general.server.restart.alert");
    const tryReload = async (attempt: number): Promise<void> => {
      if (attempt > 20) {
        window.location.reload();
        return;
      }
      try {
        const r = await fetch("/api/health", { cache: "no-store" });
        if (r.ok) {
          window.location.reload();
          return;
        }
      } catch (err) {
        log.debug("[admin-serveur] server still down", err);
      }
      setTimeout(() => void tryReload(attempt + 1), 1000);
    };
    setTimeout(() => void tryReload(0), 6000);
  }

  return { restartServer };
}
