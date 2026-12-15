// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/core/view-segments.ts — text/tool segments of a message for display (ported from `app-chat.js`): groups per narration, shell console per segment, "Assistant work" container, sub-agents ("eye" modal, cancel). */
import { t } from "../../../platform/i18n";
import { fmtDuration } from "../tools/format.ts";
import { getToolPillsFor, mdSnippet, toolKeyArg } from "./formats.ts";
import type { ToolPills } from "./formats.ts";
import type { ChatCore, DisplayedEntry } from "./links.ts";
import type { ChatStep, TaskRun, ChatMessageData } from "./types.ts";
import { log } from "../../../platform/log";

interface MetaShell {
  n: number;
  running: boolean;
  nFail: number;
  title: string;
  chip: string;
  dot: string;
  truncated: boolean;
}

interface DisplayedGroup {
  gi: number;
  text: string;
  steps: ChatStep[];
  disp: { step: ChatStep; flat: number; shell: boolean }[];
  nTools: number;
  nComp: number;
  pills: ToolPills | null;
  running: boolean;
  shellRuns: { step: ChatStep; flat: number }[];
  shellMeta: MetaShell | null;
}

type WorkContainer =
  | { show: false }
  | { show: boolean; nTools: number; nComp: number; running: boolean; label: string; summary: string };

const NO_STEP: ChatStep[] = [];
const EXCLUDED_LABEL = new Set(["memory", "todo", "task"]);

function metaShell(runs: { step: ChatStep; flat: number }[]): MetaShell {
  const n = runs.length;
  const inProgress = runs.some((x) => x.step.status === "running");
  const failures = runs.filter(
    (x) => x.step.shellDone && typeof x.step.shellRc === "number" && x.step.shellRc !== 0,
  ).length;
  const totalMs = runs.reduce((a, x) => a + (x.step.shellMs || 0), 0);
  const last = runs[n - 1]?.step;
  const a0 = runs[0]?.step.args;
  const cmd0 = (a0 && (a0["command"] || a0["cmd"])) || "shell";
  let bullet = "";
  if (inProgress) bullet = t("chat:tools.card.running");
  else if (n === 1 && typeof last?.shellRc === "number")
    bullet = t("chat:tools.result.exit_code", { code: last.shellRc }) + " · " + fmtDuration(totalMs);
  else if (n > 1)
    bullet = failures ? t("chat:message.block.failures", { count: failures }) : fmtDuration(totalMs);
  return {
    n,
    running: inProgress,
    nFail: failures,
    title: n === 1 ? String(cmd0).slice(0, 96) : t("chat:core.shell.commands", { count: n }),
    chip: bullet,
    dot: inProgress ? "is-running" : failures ? "is-err" : "is-ok",
    truncated: runs.some((x) => x.step.shellLiveTruncated),
  };
}

export function createViewSegments(c: ChatCore, showSteps: (s: readonly ChatStep[]) => readonly unknown[]) {
  const { r, ctx, e, l } = c;
  // Cache by identity of (toolSteps, segTexts): the live line replaces the message ~25×/s without touching them.
  const groupCache = new WeakMap<ChatStep[], { segTexts: string[] | null; groups: DisplayedGroup[] }>();
  const containerCache = new WeakMap<DisplayedGroup[], WorkContainer>();

  /** Groups of the message per segment (narration then the segment's tools), derived and cached. */
  function segGroupsFor(msg: ChatMessageData | null | undefined): DisplayedGroup[] {
    if (!msg) return [];
    const steps = Array.isArray(msg.toolSteps) ? msg.toolSteps : NO_STEP;
    const raw = Array.isArray(msg.segTexts) && msg.segTexts.length ? msg.segTexts : null;
    const ent = groupCache.get(steps);
    if (ent && ent.segTexts === raw) return ent.groups;
    const segTexts = raw || (steps.length ? [""] : []);
    const groups: DisplayedGroup[] = segTexts.map((t, gi) => ({
      gi,
      text: t || "",
      steps: [],
      disp: [],
      nTools: 0,
      nComp: 0,
      pills: null,
      running: false,
      shellRuns: [],
      shellMeta: null,
    }));
    for (let flat = 0; flat < steps.length; flat++) {
      const s = steps[flat];
      if (!s || !groups.length) continue;
      const g = groups[Math.min(Math.max(s.seg || 0, 0), groups.length - 1)];
      if (!g) continue;
      g.steps.push(s);
      // One console per segment: foreground shell commands with console data.
      const shell =
        s.name === "execute_shell" &&
        !(s.args && s.args["background"]) &&
        (s.status === "running" || !!s.shellDone || s.shellOut != null);
      if (showSteps([s]).length) {
        g.disp.push({ step: s, flat, shell });
        if (s._kind === "compression") g.nComp++;
        else g.nTools++;
        if (s.status === "running") g.running = true;
      }
      if (shell) g.shellRuns.push({ step: s, flat });
    }
    for (const g of groups) {
      g.pills = getToolPillsFor(g.steps);
      if (g.shellRuns.length) g.shellMeta = metaShell(g.shellRuns);
    }
    groupCache.set(steps, { segTexts: raw, groups });
    return groups;
  }

  /** Aggregate of the "Assistant work" container: counters, running tool, last frozen narration. */
  function pipelineFor(msg: ChatMessageData | null | undefined): WorkContainer {
    if (!msg) return { show: false };
    const groups = segGroupsFor(msg);
    if (!groups.length) return { show: false };
    const cache = containerCache.get(groups);
    if (cache) return cache;
    let nTools = 0;
    let nComp = 0;
    let inProgress = false;
    for (const g of groups) {
      nTools += g.nTools;
      nComp += g.nComp;
      if (g.running) inProgress = true;
    }
    let label = "";
    if (inProgress) {
      const steps = msg.toolSteps || [];
      for (let i = steps.length - 1; i >= 0; i--) {
        const s = steps[i];
        if (!s || s.status !== "running" || EXCLUDED_LABEL.has(s._kind || "")) continue;
        if (s._kind === "compression") label = t("chat:core.status.compaction_label");
        else {
          const a = toolKeyArg(s);
          label = a ? s.name + " · " + a : s.name || t("chat:tools.verbs.tool");
        }
        break;
      }
    }
    let resume = "";
    const st = Array.isArray(msg.segTexts) ? msg.segTexts : [];
    for (let i = st.length - 1; i >= 0; i--)
      if ((st[i] || "").trim()) {
        resume = st[i] || "";
        break;
      }
    const out: WorkContainer = {
      show: groups.some((g) => g.text || g.disp.length),
      nTools,
      nComp,
      running: inProgress,
      label,
      summary: mdSnippet(resume, 140),
    };
    containerCache.set(groups, out);
    return out;
  }

  function toggleToolDetail(entry: DisplayedEntry | null | undefined, flat: number): void {
    const open = !entry || !entry.msg || entry.msg["_activeToolStep"] !== flat;
    l.setMsgUi(entry, { _activeToolStep: open ? flat : null });
  }

  // Run located in the stream and replaced (fallback by `task` call, then by id, if the object changed between render and click).
  function patchSubAgent(run: TaskRun, p: Partial<TaskRun>): TaskRun | null {
    const msgs = l.getStreamMsgs();
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      const runs = m?.taskRuns;
      if (!m || !runs || !runs.length) continue;
      let ri = runs.indexOf(run);
      if (ri < 0 && run.callId) ri = runs.findIndex((x) => x.callId === run.callId);
      if (ri < 0 && run.id) ri = runs.findIndex((x) => x.id === run.id);
      const src = runs[ri];
      if (ri < 0 || !src) continue;
      const suite = [...runs];
      const update = { ...src, ...p };
      suite[ri] = update;
      msgs[i] = Object.assign({}, m, { taskRuns: suite });
      return update;
    }
    return null;
  }

  function openTaskModal(entry: DisplayedEntry | null | undefined, ri: number): void {
    const run = entry?.msg?.taskRuns?.[ri];
    if (!entry || !run) return;
    e.taskModalStep.value = null;
    e.taskModal.value = { idx: Number(entry.idx), ri, cid: run.id || null, snap: run };
  }

  function closeTaskModal(): void {
    e.taskModal.value = null;
    e.taskModalStep.value = null;
  }

  /** Modal run resolved at each render (runs are replaced at each patch); opening snapshot as fallback. */
  function taskModalRun(): TaskRun | null {
    const tm = e.taskModal.value;
    if (!tm) return null;
    const run = r.messages.value[tm.idx]?.taskRuns?.[tm.ri];
    if (run && (!tm.cid || !run.id || run.id === tm.cid)) return run;
    return (tm.snap as TaskRun | null) || null;
  }

  // A child still queued has no id: the cancel goes out with its `spawned` event.
  async function cancelTaskRun(run: TaskRun | null | undefined): Promise<void> {
    if (!run || run.state !== "running" || run.cancelRequested) return;
    patchSubAgent(run, { cancelRequested: true });
    if (!run.id) return;
    const rep = await ctx.http.request(
      "/api/chat/task-cancel",
      { method: "POST" },
      { json: { child_id: run.id } },
    );
    if (rep.type !== "ok") log.warn("[chat] child run acknowledgement failed", rep.type);
  }

  return {
    segGroupsFor,
    pipelineFor,
    toggleToolDetail,
    openTaskModal,
    closeTaskModal,
    taskModalRun,
    cancelTaskRun,
  };
}
