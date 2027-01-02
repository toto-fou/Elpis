// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/security.ts — console › Sessions and HTTPS access: global or per-account revocation, HTTPS switch (Caddy) and listen mode. */
import { schemaHttpsStatusResponse, schemaConsoleSessionsResponse } from "@elpis/contracts";
import type { HttpsStatusResponse } from "@elpis/contracts";
import type { Ref } from "vue";

import { asObject } from "../../utils/json-read";
import { isHttpUrl } from "../../utils/safe-url";
import { objectSchema, reportFailure, send, whileBusy } from "./failure";
import { pageReader } from "./load-tracking";
import type { BaseAdmin } from "./state";
import { writePath } from "./state";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";

type SessionsResponse = typeof schemaConsoleSessionsResponse._output;
export const MANUAL_RESTART = "admin:security.restart_manual" as const satisfies TextKey;

export function createSecurity(b: BaseAdmin) {
  const { vue, ctx, e, links, http } = b;
  const { ref } = vue;
  const { showToast, openConfirm } = ctx;
  const securityOverview: Ref<SessionsResponse | null> = ref(null);
  const securityBusy = ref(false);
  const httpsStatus: Ref<HttpsStatusResponse | null> = ref(null);
  const httpsBusy = ref(false);
  const httpsRedirectUrl = ref("");

  const loadSecurityOverview = pageReader(
    http,
    "loadSecurityOverview",
    "/api/admin/security/sessions",
    schemaConsoleSessionsResponse,
    (reply) => (securityOverview.value = reply),
  );

  /** Global confirmation: all signed-in users (except the operator) are signed out on their next request. */
  async function revokeAllSessions(): Promise<void> {
    const confirmed = await ctx.openTypedConfirm(
      t("admin:security.sessions.revoke_title"),
      t("admin:security.sessions.revoke_body"),
      t("admin:security.sessions.revoke_word"),
      t("admin:security.sessions.revoke_confirm"),
    );
    if (!confirmed) return;
    await whileBusy(securityBusy, async () => {
      const url = "/api/admin/security/sessions/revoke-all";
      const r = await send(b, "POST", url, "admin:security.sessions.revoke_failed", {
        unconfirmed: "admin:security.sessions.revoke_unconfirmed",
      });
      if (!r) return;
      showToast(t("admin:security.sessions.revoked"), "success");
      await loadSecurityOverview();
    });
  }

  const loadHttpsStatus = pageReader(
    http,
    "loadHttpsStatus",
    "/api/admin/security/https",
    schemaHttpsStatusResponse,
    (reply) => (httpsStatus.value = reply),
  );

  /** Realigns the local form copy with what the switch just wrote on the server. */
  function realignHttpsForm(active: boolean): void {
    const form = e.configForm.value;
    if (!form) return;
    const wasClean =
      e.adminPristine.value.config === null || e.adminPristine.value.config === links.storeSnapshot("config");
    const s = form.security;
    s.https = { ...(s.https ?? {}), enabled: active };
    s.session.https_only = active;
    if (!active && String(s.session.same_site || "").toLowerCase() === "none") s.session.same_site = "lax";
    writePath(e.configRaw, "security.https.enabled", active);
    writePath(e.configRaw, "security.session.https_only", active);
    if (wasClean) links.markAdminStoreClean("config");
  }

  async function toggleHttps(): Promise<void> {
    if (!httpsStatus.value || httpsBusy.value) return;
    const activation = !httpsStatus.value.enabled;
    const confirmed = await openConfirm(
      activation ? t("admin:security.https.enable_title") : t("admin:security.https.back_title"),
      activation ? t("admin:security.https.enable_body") : t("admin:security.https.back_body"),
      true,
      activation ? t("admin:security.https.enable_confirm") : t("admin:security.https.back_confirm"),
    );
    if (!confirmed) return;
    await whileBusy(httpsBusy, async () => {
      const r = await http.post("/api/admin/security/https", { enabled: activation }, objectSchema);
      if (r.type === "ok") {
        const data = r.value;
        realignHttpsForm(activation);
        if (data["ok"] === false) {
          showToast(t(MANUAL_RESTART), "error");
          return;
        }
        showToast(
          activation ? t("admin:security.https.enabled_toast") : t("admin:security.https.disabled_toast"),
          "success",
        );
        const target = asObject(data["urls"])["admin"];
        if (typeof target === "string" && isHttpUrl(target)) {
          httpsRedirectUrl.value = target;
          setTimeout(() => {
            window.location.href = target;
          }, 8000);
        }
      } else if (r.type === "conflict") {
        showToast(r.error.detail ?? t("admin:security.https.caddy_missing_toast"), "error");
        await loadHttpsStatus();
      } else
        reportFailure(ctx, r, t("admin:security.https.switch_failed"), {
          ambigu: t("admin:security.https.switch_unconfirmed"),
        });
    });
  }

  /** Who can reach the application without HTTPS: written on the server, then a restart. */
  async function setListen(listen: string): Promise<void> {
    const status = httpsStatus.value;
    if (!status || httpsBusy.value || listen === status.listen) return;
    const local = listen === "local";
    const confirmed = await openConfirm(
      local ? t("admin:security.https.listen_local_title") : t("admin:security.https.listen_lan_title"),
      local ? t("admin:security.https.listen_local_body") : t("admin:security.https.listen_lan_body"),
      true,
      local ? t("admin:security.https.restrict") : t("common:actions.open"),
    );
    if (!confirmed) return;
    await whileBusy(httpsBusy, async () => {
      const r = await http.post("/api/admin/security/listen", { listen }, objectSchema);
      if (r.type === "ok" && httpsStatus.value) {
        httpsStatus.value = { ...httpsStatus.value, listen };
        if (r.value["ok"] === false) showToast(t(MANUAL_RESTART), "error");
        else showToast(t("admin:security.https.listen_changed"), "success");
      } else if (r.type !== "ok") {
        reportFailure(ctx, r, t("admin:security.https.listen_failed"), {
          detail: true,
          ambigu: t("admin:security.https.listen_unconfirmed"),
        });
        await loadHttpsStatus();
      }
    });
  }

  return {
    securityOverview,
    securityBusy,
    loadSecurityOverview,
    revokeAllSessions,
    httpsStatus,
    httpsBusy,
    httpsRedirectUrl,
    loadHttpsStatus,
    toggleHttps,
    setListen,
  };
}
