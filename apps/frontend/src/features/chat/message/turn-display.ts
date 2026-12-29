// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/message/turn-display.ts — display state of a turn shared by the layouts (timeline, block, log): clock, blocks, collapses, tool detail, live text, captures, agent and background task launches. */
import { computed, inject, onUnmounted, ref, watch } from "vue";

import type { ResumeJob } from "@elpis/contracts";

import { t } from "../../../platform/i18n.ts";
import { useChatPreferences } from "../../settings/chat-display.ts";
import { fmtCompaction, fmtDuration } from "../tools/format.ts";
import type { ToolStep } from "../tools/types.ts";
import { THREAD_DOMAIN_KEY, PAGE_DOMAIN_KEY, useDomain } from "../page/domains.ts";
import { turnCaptures, viewerCaptures } from "./turn-captures.ts";
import { turnTimeline } from "./timeline.ts";
import type { ThreadBlock } from "./timeline.ts";
import { jobOfStep } from "./background-tasks.ts";
import type { MessageEntry } from "./types.ts";

type BlockJob = Extract<ThreadBlock, { k: "job" }>;
type BlockAgents = Extract<ThreadBlock, { k: "agents" }>;

/** State of a compaction step, as its marker shows it. */
export function compactionState(s: ToolStep): "running" | "done" | "skipped" {
  return s.status === "running" ? "running" : s.status === "skipped" ? "skipped" : "done";
}

/** Figures of a compaction step: gain and duration once done, the reason when not applied. */
export function compactionFigures(s: ToolStep): string[] {
  if (s.status === "running") return [];
  if (s.status === "skipped") return s.reasonLabel ? [s.reasonLabel] : [];
  const ms = s.stats?.duration_ms;
  return [fmtCompaction(s.stats), typeof ms === "number" && ms > 0 ? fmtDuration(ms) : ""].filter(Boolean);
}

/** Summary of a context compaction on one line: gain and duration, or its state. */
export function compactionSummary(s: ToolStep): string {
  if (s.status === "running") return t("chat:message.compaction.running");
  if (s.status === "skipped") return s.reasonLabel || t("chat:message.compaction.skipped");
  return compactionFigures(s).join(" · ");
}

/** Display state of a turn (in a layout's `setup`); reasoning follows the account preference. */
export function useTurn(entry: () => MessageEntry) {
  const thread = useDomain(THREAD_DOMAIN_KEY);
  const pref = useChatPreferences();
  // Background tasks of the conversation (chat page); absent when the fil is mounted alone.
  const page = inject(PAGE_DOMAIN_KEY, null);
  const msg = () => entry().msg;

  // Clock for live durations (step, reasoning in progress): one second, only while there is one.
  const now = ref(Date.now());
  let timer: ReturnType<typeof globalThis.setInterval> | null = null;
  watch(
    () => {
      const m = msg();
      if (!m.isStreaming) return false;
      if (m._thinkingStartedAt && !m._thinkingEndedAt && typeof m._thinkingMs !== "number") return true;
      return (m.toolSteps ?? []).some((s) => s.status === "running");
    },
    (live) => {
      if (timer) globalThis.clearInterval(timer);
      timer = live ? globalThis.setInterval(() => (now.value = Date.now()), 1000) : null;
      now.value = Date.now();
    },
    { immediate: true },
  );
  onUnmounted(() => {
    if (timer) globalThis.clearInterval(timer);
  });

  const blocks = computed(() => {
    const b = turnTimeline(msg(), now.value);
    return pref.thinking === "hidden" ? b.filter((x) => x.k !== "reflexion") : b;
  });
  const openMap = computed(() => msg()._threadOpen ?? {});
  const detail = computed(() => msg()._activeToolStep ?? null);
  const memoryLines = computed(() => thread.effectLinesFor(msg(), entry().idx));
  const memoryLinesOf = (b: Extract<ThreadBlock, { k: "memoire" }>) =>
    b.indexes.flatMap((i) => memoryLines.value[i] ?? []);
  const last = computed(() => entry().idx === thread.lastAssistantIdx);

  const live = computed(() => {
    const m = msg();
    const text = m._pendingPreContent || "";
    if (!text.trim() || !last.value) return null;
    // The narration carrier serves as body: the live text follows the stream without recomputing this block.
    return m._ppBlocks || m._ppActiveHtml || m._stream
      ? {
          isStreaming: true,
          content: text,
          _mdBlocks: m._ppBlocks ?? null,
          _mdActiveHtml: m._ppActiveHtml ?? "",
          _stream: m._stream ? { body: m._stream.narration } : null,
        }
      : { content: text };
  });

  const captures = computed(() => turnCaptures(msg()));
  const viewer = computed(() => viewerCaptures(captures.value));

  function viewCapture(index: number): void {
    thread.openImageViewer(viewer.value.items, index, { captures: true });
  }

  // While browsing: the last capture under the last step group, as long as nothing else follows it.
  const preview = computed(() => {
    const c = captures.value[captures.value.length - 1];
    if (!c || !msg().isStreaming || !last.value || live.value) return null;
    const i = blocks.value.findLastIndex((b) => b.k !== "reflexion" && b.k !== "taches");
    const b = blocks.value[i];
    if (b?.k !== "etapes") return null;
    const linked = b.steps.some(
      (e) => e.flat === c.flat || (e.step.status === "running" && (e.step.name ?? "").startsWith("pw_")),
    );
    return linked ? { key: b.key, url: c.url, pending: c.pending } : null;
  });

  /** Time of a step: since its start while it runs, then its own. */
  function duration(s: ToolStep): string {
    if (s.status === "running")
      return typeof s.startedAt === "number" ? fmtDuration(now.value - s.startedAt) : "";
    return typeof s.durationMs === "number" ? fmtDuration(s.durationMs) : "";
  }

  function toggle(key: string): void {
    thread.setMsgUi(entry(), { _threadOpen: { ...openMap.value, [key]: !openMap.value[key] } });
  }
  // A reasoning block opens by default when the account wants them expanded; a click reverses it.
  function thinkingOpen(key: string): boolean {
    const o = openMap.value[key];
    return o === undefined ? pref.thinking === "expanded" : !!o;
  }
  function toggleThinking(key: string): void {
    thread.setMsgUi(entry(), { _threadOpen: { ...openMap.value, [key]: !thinkingOpen(key) } });
  }
  function toggleDetail(flat: number): void {
    thread.setMsgUi(entry(), { _activeToolStep: detail.value === flat ? null : flat });
  }

  function agentsOf(b: BlockAgents) {
    const runs = msg().taskRuns ?? [];
    return b.agents.flatMap((a) => {
      const run = runs[a.ri];
      return run ? [{ run, ri: a.ri, callId: a.step.callId ?? null }] : [];
    });
  }
  function jobOf(b: BlockJob): ResumeJob | null {
    return page ? jobOfStep(b.step, page.jobsChat) : null;
  }
  // Log in the editor; without an editor or an unknown job: call detail.
  function openJob(b: BlockJob): void {
    const job = jobOf(b);
    if (page && job && thread.settings.enable_editor) page.jobsOpenLog(job);
    else toggleDetail(b.flat);
  }

  return {
    thread,
    pref,
    now,
    blocks,
    openMap,
    detail,
    memoryLinesOf,
    last,
    live,
    captures,
    viewer,
    preview,
    viewCapture,
    duration,
    toggle,
    thinkingOpen,
    toggleThinking,
    toggleDetail,
    agentsOf,
    jobOf,
    openJob,
  };
}
