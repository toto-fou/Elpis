// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/prometheus.ts — console › Metrics: Prometheus scrape token (`/api/admin/metrics/scrape-token`) and URL to copy. */
import { ref } from "vue";
import type { Ref } from "vue";
import { schemaReponseJetonScrape } from "@elpis/contracts";
import type { z } from "zod";

import type { HttpClient } from "../../platform/http/client";
import { t } from "../../platform/i18n";

interface ScrapeTokenState {
  configured: boolean;
  token: string | null;
  loading: boolean;
}

interface CtxPrometheusAdmin {
  showToast?(message: string, type?: string): void;
  openConfirm?(title: string, message: string, danger: boolean, label?: string): Promise<boolean>;
}

export function setupAdminPrometheus(ctx: CtxPrometheusAdmin | null | undefined, http: HttpClient) {
  const toast = (m: string, type?: string): void => ctx?.showToast?.(m, type);
  const scrapeToken: Ref<ScrapeTokenState> = ref({ configured: false, token: null, loading: false });
  const set = (j: z.infer<typeof schemaReponseJetonScrape>): void => {
    scrapeToken.value = { configured: j.configured, token: j.token, loading: false };
  };

  async function loadScrapeToken(): Promise<void> {
    scrapeToken.value.loading = true;
    const r = await http.request("/api/admin/metrics/scrape-token", {}, { schema: schemaReponseJetonScrape });
    if (r.type === "ok") set(r.value);
    else scrapeToken.value.loading = false;
  }

  async function setScrapeToken(action: string): Promise<void> {
    if (action === "revoke") {
      const ok = await ctx?.openConfirm?.(
        t("admin:metrics.token.revoke_title"),
        t("admin:metrics.token.revoke_text"),
        true,
        t("admin:metrics.token_revoke"),
      );
      if (!ok) return;
    }
    const r = await http.request(
      "/api/admin/metrics/scrape-token",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) },
      { schema: schemaReponseJetonScrape },
    );
    if (r.type !== "ok") {
      toast(t("admin:metrics.token.refused"), "error");
      return;
    }
    set(r.value);
    const message =
      action === "revoke" ? t("admin:metrics.token.revoked") : t("admin:metrics.token.generated");
    toast(message, "success");
  }

  function copy(text: string, success: string): void {
    navigator.clipboard.writeText(text).then(
      () => toast(success),
      () => toast(t("admin:metrics.token.copy_failed"), "error"),
    );
  }

  function copyScrapeToken(): void {
    const token = scrapeToken.value.token;
    if (token) copy(token, t("admin:metrics.token.copied"));
  }

  const prometheusUrl = (): string => window.location.origin + "/api/admin/metrics/prometheus";
  const copyPrometheusUrl = (): void => copy(prometheusUrl(), t("admin:metrics.token.url_copied"));

  return { scrapeToken, loadScrapeToken, setScrapeToken, copyScrapeToken, prometheusUrl, copyPrometheusUrl };
}
