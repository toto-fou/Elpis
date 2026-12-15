// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/display.ts — labels of the turn's notices: truncated log, model loading. */

import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";

interface LoadingView {
  readonly model?: string;
  readonly pct?: number | null;
  readonly stage?: string;
  readonly stages?: readonly string[];
}

const STAGES: Readonly<Record<string, TextKey>> = {
  download: "chat:models.stage.download",
  text_model: "chat:models.stage.text_model",
  mmproj_model: "chat:models.stage.mmproj_model",
};

/** "Loading model (1/2) · 42 %"; without a known percentage, "Loading model…". */
export function modelLoadingLabel(c: LoadingView | null | undefined): string {
  if (!c) return "";
  const stage = c.stage ?? "";
  const base = t(STAGES[stage] ?? "chat:models.stage.text_model");
  const stages = c.stages ?? [];
  const rank = stages.indexOf(stage);
  const step = stages.length > 1 && rank >= 0 ? ` (${rank + 1}/${stages.length})` : "";
  const pct =
    typeof c.pct === "number" && Number.isFinite(c.pct)
      ? Math.round(Math.max(0, Math.min(100, c.pct)))
      : null;
  return pct === null
    ? t("chat:models.progress_unknown", { base, step })
    : t("chat:models.progress", { base, step, pct });
}
