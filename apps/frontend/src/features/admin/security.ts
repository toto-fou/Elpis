// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/security.ts — console › Sessions and HTTPS access: global or per-account revocation, HTTPS switch (Caddy) and listen mode. */
import { schemaHttpsStatusResponse, schemaConsoleSessionsResponse } from "@elpis/contracts";
import type { HttpsStatusResponse } from "@elpis/contracts";
import type { Ref } from "vue";

import { confirmByWord } from "./confirmation";

import { asObject } from "../../utils/json-read";
import { isHttpUrl } from "../../utils/safe-url";
import { objectSchema, reportFailure, reportReadFailure } from "./failure";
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

  async function loadSecurityOverview(): Promise<void> {
    const r = await http.request(
      "/api/admin/security/sessions",
      {},
      { schema: schemaConsoleSessionsResponse },
    );
    if (r.type === "ok") securityOverview.value = r.value;
    else reportReadFailure(ctx, r, t("admin:security.sessions.unavailable"));
  }

  /** Global confirmation: all signed-in users (except the operator) are signed out on their next request. */
  async function revokeAllSessions(): Promise<void> {
    const confirmed = await confirmByWord(
      ctx,
      t("admin:security.sessions.revoke_title"),
      t("admin:security.sessions.revoke_body"),
      t("admin:security.sessions.revoke_word"),
      t("admin:security.sessions.revoke_confirm"),
    );
    if (!confirmed) return;
    securityBusy.value = true;
    try {
      const r = await http.request("/api/admin/security/sessions/revoke-all", { method: "POST" });
      if (r.type === "ok") {
        showToast(t("admin:security.sessions.revoked"), "success");
        await loadSecurityOverview();
      } else
        reportFailure(ctx, r, t("admin:security.sessions.revoke_failed"), {
          ambigu: t("admin:security.sessions.revoke_unconfirmed"),
        });
    } finally {
      securityBusy.value = false;
    }
  }

  async function loadHttpsStatus(): Promise<void> {
    const r = await http.request("/api/admin/security/https", {}, { schema: schemaHttpsStatusResponse });
    if (r.type === "ok") httpsStatus.value = r.value;
    else reportReadFailure(ctx, r, t("admin:security.https.status_unavailable"));
  }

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
    httpsBusy.value = true;
    try {
      const r = await http.request(
        "/api/admin/security/https",
        { method: "POST" },
        { json: { enabled: activation }, schema: objectSchema },
      );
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
    } finally {
      httpsBusy.value = false;
    }
  }

  /** Listen outside HTTPS (`security.listen`): written on the server, then restart; the server refuses "local" from the network. */
  async function setListen(listen: string, ev?: Event): Promise<void> {
    const status = httpsStatus.value;
    if (!status || httpsBusy.value || listen === status.listen) return;
    const target =
      ev?.target instanceof HTMLSelectElement || ev?.target instanceof HTMLInputElement ? ev.target : null;
    const local = listen === "local";
    const confirmed = await openConfirm(
      local ? t("admin:security.https.listen_local_title") : t("admin:security.https.listen_lan_title"),
      local ? t("admin:security.https.listen_local_body") : t("admin:security.https.listen_lan_body"),
      true,
      local ? t("admin:security.https.restrict") : t("common:actions.open"),
    );
    if (!confirmed) {
      if (target) target.value = status.listen;
      return;
    }
    httpsBusy.value = true;
    try {
      const r = await http.request(
        "/api/admin/security/listen",
        { method: "POST" },
        { json: { listen }, schema: objectSchema },
      );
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
    } finally {
      httpsBusy.value = false;
      if (target && httpsStatus.value) target.value = httpsStatus.value.listen;
    }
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
