// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/models/engine-load.ts — short line of an engine's load (requests running and waiting, rates, first token, prefix cache). */

import { formatNumber } from "../../../platform/format";
import { t } from "../../../platform/i18n";

interface LoadReading {
  en_cours?: number | null;
  en_attente?: number | null;
  debit_tps?: number | null;
  cache_prefixe_pct?: number | null;
  ttft_s?: number | null;
  prefill_tps?: number | null;
}

const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

const decimal = (v: number, digits: number): string => formatNumber(v, { maximumFractionDigits: digits });

/** "2 running · 1 waiting · 41.5 tokens/s · prefill 3 800 tokens/s · 1st token 0.8 s · prefix cache 63 %"; empty if the engine exposes nothing. */
export function loadSummary(c: LoadReading | null | undefined): string {
  if (!c) return "";
  const parts: string[] = [];
  if (isNumber(c.en_cours)) parts.push(t("chat:models.load.running", { count: c.en_cours }));
  if (isNumber(c.en_attente)) parts.push(t("chat:models.load.waiting", { count: c.en_attente }));
  if (isNumber(c.debit_tps) && c.debit_tps > 0)
    parts.push(t("chat:models.load.rate", { value: decimal(c.debit_tps, 1) }));
  if (isNumber(c.prefill_tps) && c.prefill_tps > 0)
    parts.push(t("chat:models.load.prefill", { value: decimal(c.prefill_tps, 0) }));
  if (isNumber(c.ttft_s) && c.ttft_s > 0)
    parts.push(t("chat:models.load.first_token", { value: decimal(c.ttft_s, 1) }));
  if (isNumber(c.cache_prefixe_pct))
    parts.push(t("chat:models.load.prefix_cache", { pct: Math.round(c.cache_prefixe_pct) }));
  return parts.join(" · ");
}
