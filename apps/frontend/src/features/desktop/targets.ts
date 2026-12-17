// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/desktop/targets.ts — the account's desktop machines and the active one the chat's `desktop_*` tools act on (Settings › Tools). */
import { activeDesktopTargetResponseSchema, desktopTargetsResponseSchema } from "@elpis/contracts";
import { ref } from "vue";

import type { HttpClient } from "../../platform/http/client";
import { failureMessage } from "../../platform/http/result";
import type { ApiResult } from "../../platform/http/result";
import { t } from "../../platform/i18n";

type DesktopTarget = (typeof desktopTargetsResponseSchema)["_output"]["targets"][number];

export function createDesktopTargets(http: HttpClient, showToast: (message: string, type?: string) => void) {
  const desktopTargets = ref<DesktopTarget[]>([]);
  /** Empty: the server's default machine. */
  const desktopActiveTarget = ref("");
  /** Last active machine the server confirmed: a refused change goes back to it. */
  let confirmedTarget = "";
  let activeLoaded = false;

  function report(r: ApiResult<unknown>, fallback: string): void {
    const message = failureMessage(r, fallback);
    if (message) showToast(message, "error");
  }

  /** Loads the machines while the list is empty, and the active machine until it is read once. */
  async function ensureDesktopTargets(): Promise<void> {
    if (!desktopTargets.value.length) {
      const r = await http.request("/api/desktop/targets", {}, { schema: desktopTargetsResponseSchema });
      if (r.type !== "ok") return report(r, t("settings:mcp.panel.targets_failed"));
      desktopTargets.value = r.value.targets;
    }
    if (activeLoaded) return;
    const r = await http.request(
      "/api/desktop/active-target",
      {},
      { schema: activeDesktopTargetResponseSchema },
    );
    if (r.type !== "ok") return report(r, t("settings:mcp.panel.targets_failed"));
    activeLoaded = true;
    confirmedTarget = r.value.target ?? "";
    desktopActiveTarget.value = confirmedTarget;
  }

  /** Makes `name` the active machine (empty: the default one). */
  async function setDesktopActiveTarget(name: string): Promise<void> {
    desktopActiveTarget.value = name;
    const r = await http.request(
      "/api/desktop/active-target",
      { method: "POST" },
      { json: { target: name } },
    );
    if (r.type !== "ok") {
      desktopActiveTarget.value = confirmedTarget;
      return report(r, t("settings:mcp.panel.target_change_failed"));
    }
    confirmedTarget = name;
    showToast(
      name ? t("settings:mcp.panel.target_active", { name }) : t("settings:mcp.panel.target_default"),
    );
  }

  /** Forgets the machines of the account that signed out. */
  function clearDesktopTargets(): void {
    desktopTargets.value = [];
    desktopActiveTarget.value = "";
    confirmedTarget = "";
    activeLoaded = false;
  }

  return {
    desktopTargets,
    desktopActiveTarget,
    ensureDesktopTargets,
    setDesktopActiveTarget,
    clearDesktopTargets,
  };
}
