// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/prometheus.ts — console › Metrics: address and token a Prometheus server collects the metrics with. */
import { scrapeTokenSchema } from "@elpis/contracts";
import { ref } from "vue";

import type { HttpClient } from "../../platform/http/client";
import { t } from "../../platform/i18n";
import { copyText } from "../../utils/clipboard";
import { whileBusy } from "./failure";
import type { CtxAdmin } from "./types";

const PATH = "/api/admin/metrics/scrape-token";

type Dialogs = Pick<CtxAdmin, "showToast" | "openConfirm">;

export function setupAdminPrometheus({ showToast, openConfirm }: Dialogs, http: HttpClient) {
  const sending = ref(false);
  /** `null` until it is read. */
  const scrapeToken = ref<{ configured: boolean; token: string | null } | null>(null);

  async function loadScrapeToken(): Promise<void> {
    const r = await http.get(PATH, scrapeTokenSchema);
    if (r.type === "ok") scrapeToken.value = r.value;
    else showToast(t("admin:common.server_no_answer"), "error");
  }

  async function setScrapeToken(action: "generate" | "revoke"): Promise<void> {
    const revoke = action === "revoke";
    const title = t(revoke ? "admin:metrics.token.revoke_title" : "admin:metrics.token.regenerate_title");
    const act = t(revoke ? "admin:metrics.token.revoke" : "admin:metrics.token.regenerate");
    const cuts = revoke || scrapeToken.value?.configured;
    if (cuts && !(await openConfirm(title, t("admin:metrics.token.revoke_text"), true, act))) return;
    if (sending.value) return;
    const r = await whileBusy(sending, () => http.post(PATH, { action }, scrapeTokenSchema));
    if (r.type !== "ok") return showToast(t("admin:metrics.token.refused"), "error");
    scrapeToken.value = r.value;
    showToast(revoke ? t("admin:metrics.token.revoked") : t("admin:metrics.token.generated"), "success");
  }

  const prometheusUrl = (): string => `${window.location.origin}/api/admin/metrics/prometheus`;
  /** Copies what a click asks for, and says whether it worked. */
  async function copyToClipboard(text: string): Promise<void> {
    if (await copyText(text)) showToast(t("admin:common.copied"));
    else showToast(t("admin:common.copy_failed"), "error");
  }

  return { scrapeToken, loadScrapeToken, setScrapeToken, prometheusUrl, copyToClipboard };
}
