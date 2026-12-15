// SPDX-License-Identifier: MIT
/** apps/frontend/test/i18n/pseudo-chat-render.test.ts — chat messages, tools and images in the en-XA pseudo-language: every visible text, title and label of the main components comes from a catalogue. */
import { PSEUDO_OPEN } from "@elpis/i18n";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp, h, nextTick } from "vue";
import type { App, Component, InjectionKey } from "vue";

import ImageGrid from "../../src/components/images/ImageGrid.vue";
import ImageTile from "../../src/components/images/ImageTile.vue";
import ChangedFiles from "../../src/components/chat/message/ChangedFiles.vue";
import InterruptionLine from "../../src/components/chat/message/InterruptionLine.vue";
import JobWaitLine from "../../src/components/chat/message/JobWaitLine.vue";
import MemoryEffect from "../../src/components/chat/message/MemoryEffect.vue";
import ShellConsole from "../../src/components/chat/tools/ShellConsole.vue";
import StepsLine from "../../src/components/chat/tools/StepsLine.vue";
import SubAgentDetails from "../../src/components/chat/tools/SubAgentDetails.vue";
import ThinkingLine from "../../src/components/chat/message/ThinkingLine.vue";
import ToolCard from "../../src/components/chat/tools/ToolCard.vue";
import ToolGroup from "../../src/components/chat/tools/ToolGroup.vue";
import { THREAD_DOMAIN_KEY } from "../../src/features/chat/page/domains";
import { imageErrorText, imageProgressText } from "../../src/features/images/formats";
import { fmtDuration, formatToolResult } from "../../src/features/chat/tools/format";
import { turnCaptures } from "../../src/features/chat/message/turn-captures";
import { interruption } from "../../src/features/chat/message/interruption";
import { stepLabel } from "../../src/features/chat/tools/verbs";
import { changeLanguage } from "../../src/platform/i18n";
import { unmarked } from "./pseudo";

let app: App | null = null;

beforeEach(async () => {
  await changeLanguage("en-XA");
});
afterEach(async () => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  await changeLanguage("fr");
});

function mount(component: Component, props: Record<string, unknown>, fil?: object): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  app = createApp({ render: () => h(component, props) });
  app.config.warnHandler = () => {};
  if (fil) app.provide(THREAD_DOMAIN_KEY as InjectionKey<object>, fil);
  app.mount(host);
  return host;
}
const unmount = (): void => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
};

describe("pseudo-language, chat messages, tools and images", () => {
  it("tool card: parameters, result and compaction", async () => {
    const step = { name: "read_file", status: "done", args: { path: "a.txt" }, result: '{"error":"absent"}' };
    const card = mount(ToolCard, { step, number: 1, compactOpen: false });
    await nextTick();
    expect(unmarked(card, ["read_file", "path", "a.txt", "absent"])).toEqual([]);
    unmount();
    const compaction = mount(ToolCard, {
      step: {
        name: "compression",
        _kind: "compression",
        status: "done",
        reason: "threshold",
        threshold: 1000,
        stats: {
          tokens_before: 900,
          tokens_after: 300,
          tokens_saved: 600,
          messages_before: 9,
          messages_after: 4,
          ratio: 0.33,
          turns_compressed: 3,
          duration_ms: 2400,
          model_used: "m1",
          path: "endpoint",
        },
      },
      number: 0,
      compactOpen: false,
    });
    await nextTick();
    expect(unmarked(compaction, ["m1"])).toEqual([]);
  });

  it("tool group, steps line and launch", async () => {
    const steps = [
      { name: "read_file", status: "done", args: { path: "a.txt" }, result: "{}" },
      { name: "execute_shell", status: "running", args: { command: "ls" }, shellOut: "x" },
    ];
    const disp = steps.map((step, flat) => ({ step, flat, shell: step.name === "execute_shell" }));
    const group = mount(ToolGroup, {
      msg: {},
      idx: 1,
      grp: {
        gi: 0,
        text: "",
        steps,
        disp,
        nTools: 2,
        nComp: 1,
        pills: { pills: [], extraCount: 0 },
        running: false,
        shellRuns: [],
        shellMeta: null,
      },
      consoleShell: false,
      hideThinking: false,
    });
    await nextTick();
    expect(unmarked(group, ["read_file", "execute_shell", "a.txt", "ls", "Elpis"])).toEqual([]);
    unmount();
    const line = mount(StepsLine, {
      steps: [
        { step: steps[0], flat: 0, number: 1 },
        { step: { ...steps[1], status: "stopped", durationMs: 2000 }, flat: 1, number: 2 },
      ],
      open: true,
      detail: null,
      now: 0,
      compactOpen: false,
      captures: new Map([[0, 0]]),
    });
    await nextTick();
    expect(unmarked(line, ["a.txt", "ls", "read_file", "execute_shell"])).toEqual([]);
  });

  it("shell console and sub-agent details", async () => {
    const grp = {
      gi: 0,
      text: "",
      steps: [],
      disp: [],
      nTools: 0,
      nComp: 0,
      pills: { pills: [], extraCount: 0 },
      running: false,
      shellRuns: [],
      shellMeta: null,
    };
    const meta = { n: 1, running: false, nFail: 0, title: "ls", chip: "0 s", dot: "is-ok", truncated: true };
    const consoleHost = mount(ShellConsole, { grp, meta, cle: "1-0" });
    await nextTick();
    expect(unmarked(consoleHost, ["ls", "0 s"])).toEqual([]);
    unmount();
    const bilan = {
      status: "done",
      tool_calls: 4,
      tool_calls_total: 6,
      files_changed: [{ path: "src/a.ts", change: "modified", added: 2, removed: 1 }],
      concurrent: true,
      git: { branch: "main", commits: ["abc123"], index_changed: true, staged: ["."] },
      read_only: true,
      remaining_work: "x",
      stop_reason: "steps",
      budget_warnings: [{ at: 3, text: "w" }],
      resumed: true,
      errors: 2,
      report_saved_to: "/work/r.md",
      secrets_masked: 1,
    };
    const details = mount(SubAgentDetails, { summary: bilan });
    await nextTick();
    expect(unmarked(details, ["src/a.ts", "main", "abc123", "w", "x", "/work/r.md"])).toEqual([]);
  });

  it("memory effect, interruption, thinking and job wait lines", async () => {
    const fil = {
      effectDetail: () => ({
        state: "ok",
        data: { undone: true, can_undo: true, action: "rewrite", n_before: 3, n_after: 2 },
        error: "",
      }),
      effectIsOpen: () => true,
      isStreaming: false,
    };
    const effect = mount(
      MemoryEffect,
      {
        line: {
          kind: "memory",
          key: "k",
          label: "Memory updated",
          storeLabel: "",
          title: "",
          running: false,
          error: false,
          full: true,
          op: "o1",
          content: "",
          target: "",
        },
      },
      fil,
    );
    await nextTick();
    expect(unmarked(effect, ["Memory updated"])).toEqual([]);
    unmount();
    const interruptionHost = mount(
      InterruptionLine,
      {
        entry: { idx: 1, msg: { isError: true, errorKind: "network", errorMessage: "m", errorDetail: "d" } },
      },
      fil,
    );
    await nextTick();
    expect(unmarked(interruptionHost, ["m", "d"])).toEqual([]);
    unmount();
    const thinking = mount(ThinkingLine, {
      text: "t",
      ms: 3000,
      live: true,
      open: false,
      locked: true,
      answer: true,
    });
    await nextTick();
    expect(unmarked(thinking, [])).toEqual([]);
    unmount();
    const wait = mount(JobWaitLine, {
      jobs: [
        { id: "j1", label: "build", command: "make", state: "running", wake_on: ["done"], started_at: null },
      ],
    });
    await nextTick();
    expect(unmarked(wait, ["build"])).toEqual([]);
  });

  it("changed files", async () => {
    const files = [
      {
        path: "src/a.ts",
        name: "a.ts",
        dir: "src",
        change: "created",
        computed: true,
        additions: 2,
        deletions: 0,
      },
      {
        path: "b.sh",
        name: "b.sh",
        dir: "",
        change: "moved",
        from: "old/b.sh",
        computed: true,
        noStats: true,
      },
      {
        path: "c.sh",
        name: "c.sh",
        dir: "",
        change: "modified",
        computed: true,
        additions: 0,
        deletions: 0,
        open: true,
        lines: [],
        truncated: true,
      },
    ];
    const host = mount(
      ChangedFiles,
      { entry: { idx: 1, msg: { role: "assistant" } } },
      { isDiffEditorEnabled: () => false, hasDiffFiles: () => true, diffFilesFor: () => files },
    );
    await nextTick();
    expect(unmarked(host, ["a.ts", "b.sh", "c.sh", "src", "old/b.sh"])).toEqual([]);
  });

  it("images: grid and tile", async () => {
    const grid = mount(ImageGrid, {
      items: [{ id: "i1", url: "/api/images/i1", width: 512, height: 512, seed: 42 }],
      prompt: "chat",
      revised: "un chat",
      meta: { model: "m1", duration_s: 12 },
      variants: true,
    });
    await nextTick();
    expect(unmarked(grid, ["m1", "42", "chat", "un chat", "512×512"])).toEqual([]);
    unmount();
    const tile = mount(ImageTile, { progress: { state: "queued", queue_position: 2 }, stoppable: true });
    await nextTick();
    expect(unmarked(tile, [])).toEqual([]);
    unmount();
    const failed = mount(ImageTile, { error: { code: "busy", retryable: true } });
    await nextTick();
    expect(unmarked(failed, [])).toEqual([]);
  });

  it("texts built by functions", async () => {
    const texts = [
      fmtDuration(2400),
      fmtDuration(95_000),
      formatToolResult('{"ok":true}'),
      formatToolResult("[]"),
      imageProgressText({ state: "waiting" }),
      imageProgressText({ state: "generating", elapsed_s: 5, eta_s: 20 }),
      imageErrorText({ code: "timeout" }),
      interruption({ errorKind: "busy" }).cause,
      stepLabel({ name: "read_file" }).verb ?? "",
      turnCaptures({ webScreenshots: [{ pending: false }], toolSteps: [] } as never)[0]?.title ?? "",
    ];
    for (const text of texts) expect(text.startsWith(PSEUDO_OPEN), text).toBe(true);
  });
});
