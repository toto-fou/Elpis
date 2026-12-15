// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/usage.ts — Settings › Usage: account metrics (`/api/usage/me`) and token bars. */
import { schemaReponseUsageMoi, schemaUsageSource, schemaUsageTokens } from "@elpis/contracts";
import { computed, ref } from "vue";
import type { Ref } from "vue";
import { z } from "zod";

import type { HttpClient } from "../../platform/http/client";
import { formatNumber } from "../../platform/format";
import type { ApiResult } from "../../platform/http/result";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { fmtTokenCount } from "../../utils/pure-utils";

const schemaSource = schemaUsageSource.partial();
/** Contract response, read without requiring every field: an older server does not break the tab. */
const myUsageSchema = schemaReponseUsageMoi
  .extend({
    chats: schemaReponseUsageMoi.shape.chats.partial(),
    messages: schemaReponseUsageMoi.shape.messages.partial(),
    routines: schemaReponseUsageMoi.shape.routines.partial(),
    tokens: schemaUsageTokens.partial().extend({ by_source: z.array(schemaSource).optional() }),
  })
  .partial()
  .loose();
type MyUsage = z.infer<typeof myUsageSchema>;
type SourceUsage = z.infer<typeof schemaSource>;

interface UsageBar {
  key: string;
  label: string;
  cls: string;
  value: number | undefined;
  sub?: boolean;
  note: string;
  title: string;
}

const SOURCE_LABELS = {
  chat: "settings:usage.source.chat",
  routine: "settings:usage.source.routine",
  webhook: "settings:usage.source.webhook",
  subagent: "settings:usage.source.subagent",
  title: "settings:usage.source.title",
  compression: "settings:usage.source.compression",
  scenario: "settings:usage.source.scenario",
  unknown: "settings:usage.source.unknown",
} as const satisfies Record<string, TextKey>;

const nb = (x: unknown): string => formatNumber(Number(x) || 0);
const pc = (part: unknown, total: unknown): number =>
  Number(total) > 0 ? Math.round((100 * (Number(part) || 0)) / Number(total)) : 0;

export const usageSourceLabel = (s: string | undefined): string =>
  s && s in SOURCE_LABELS
    ? t(SOURCE_LABELS[s as keyof typeof SOURCE_LABELS])
    : s || t("settings:usage.source.other");

export function usageWidth(part: unknown, total: unknown): string {
  const p = Number(part) || 0;
  const max = Number(total) || 0;
  return (max > 0 ? Math.max(0, Math.min(100, (100 * p) / max)) : 0).toFixed(2) + "%";
}

export function usageSourceTitle(s: SourceUsage): string {
  return t("settings:usage.source_title", {
    label: usageSourceLabel(s.source),
    tokens: nb(s.tokens),
    turns: nb(s.turns),
    input: nb(s.input),
    cache: nb(s.cache),
    tools: nb(s.tools),
    output: nb(s.output),
    thinking: nb(s.thinking),
  });
}

function loadErrorMessage(r: ApiResult<unknown>): string {
  switch (r.type) {
    case "rejected":
    case "server":
    case "forbidden":
    case "conflict":
      return t("settings:usage.load_error.server", { status: r.status });
    case "network":
    case "aborted":
    case "stale":
    case "expired":
      return t("settings:usage.load_error.unreachable");
    default:
      return t("settings:usage.load_error.loading");
  }
}

export function setupUsage(http: HttpClient) {
  const usageData: Ref<MyUsage | null> = ref(null);
  const usageLoading = ref(false);
  const usageError = ref("");
  const usageDays = ref(30);

  async function loadUsageData(): Promise<void> {
    usageLoading.value = true;
    usageError.value = "";
    try {
      const r = await http.request(`/api/usage/me?days=${usageDays.value}`, {}, { schema: myUsageSchema });
      if (r.type === "ok") usageData.value = r.value;
      else usageError.value = loadErrorMessage(r);
    } finally {
      usageLoading.value = false;
    }
  }

  function setUsageDays(d: number): void {
    usageDays.value = [1, 7, 90].includes(d) ? d : 30;
    void loadUsageData();
  }

  const usageThinkingPct = computed(() => {
    const tok = usageData.value?.tokens;
    if (!tok?.output) return 0;
    return Math.round((1000 * (tok.thinking || 0)) / tok.output) / 10;
  });

  const usageFmt = (n: unknown): string => fmtTokenCount(n);

  const usageBars = computed<UsageBar[]>(() => {
    const tok = usageData.value?.tokens ?? {};
    const inp = Number(tok.input) || 0;
    const out = Number(tok.output) || 0;
    return [
      {
        key: "input",
        label: t("settings:usage.bar.input"),
        cls: "bg-blue-500",
        value: inp,
        note: t("settings:usage.bar.input_note", { value: usageFmt(tok.input_new) }),
        title: t(
          tok.cache_creation ? "settings:usage.bar.input_title_cached" : "settings:usage.bar.input_title",
          {
            input: nb(inp),
            cache: nb(tok.cache),
            fresh: nb(tok.input_new),
            created: nb(tok.cache_creation),
          },
        ),
      },
      {
        key: "cache",
        label: t("settings:usage.bar.cache"),
        cls: "bg-slate-300",
        value: tok.cache,
        sub: true,
        note: t("settings:usage.bar.cache_note", { pct: pc(tok.cache, inp) }),
        title: t("settings:usage.bar.cache_title", { value: nb(tok.cache) }),
      },
      {
        key: "tools",
        label: t("settings:usage.bar.tools"),
        cls: "bg-blue-400",
        value: tok.tools,
        sub: true,
        note: t("settings:usage.bar.tools_note", { pct: pc(tok.tools, inp) }),
        title: t("settings:usage.bar.tools_title", { value: nb(tok.tools) }),
      },
      {
        key: "output",
        label: t("settings:usage.bar.output"),
        cls: "bg-blue-700",
        value: out,
        note: t("settings:usage.bar.output_note", { value: usageFmt(tok.response) }),
        title: t("settings:usage.bar.output_title", {
          output: nb(out),
          thinking: nb(tok.thinking),
          response: nb(tok.response),
        }),
      },
      {
        key: "thinking",
        label: t("settings:usage.bar.thinking"),
        cls: "bg-amber-500",
        value: tok.thinking,
        sub: true,
        note: t("settings:usage.bar.thinking_note", { pct: pc(tok.thinking, out) }),
        title: t("settings:usage.bar.thinking_title", { value: nb(tok.thinking) }),
      },
    ];
  });

  const usageBarMax = computed(() => {
    const tok = usageData.value?.tokens ?? {};
    return Math.max(Number(tok.input) || 0, Number(tok.output) || 0);
  });

  const usageSourceMax = computed(() =>
    (usageData.value?.tokens?.by_source ?? []).reduce((m, s) => Math.max(m, Number(s.tokens) || 0), 0),
  );

  return {
    usageData,
    usageLoading,
    usageError,
    usageDays,
    loadUsageData,
    setUsageDays,
    usageSourceLabel,
    usageThinkingPct,
    usageFmt,
    usageWidth,
    usageBars,
    usageBarMax,
    usageSourceMax,
    usageSourceTitle,
  };
}
