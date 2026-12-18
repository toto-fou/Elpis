// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/studio/editor/ai.ts — one AI edit at a time: instruction rewritten by the main model, queue and progress, stop, variants to choose from, keep one (the others deleted) or run again. */
import type { StoredImage } from "@elpis/contracts";
import { computed, ref, shallowRef } from "vue";

import type { HttpClient } from "../../../platform/http/client";
import { failureMessage } from "../../../platform/http/result";
import { t } from "../../../platform/i18n";
import { discardVariants, keepVariant, streamImageEdit } from "./api";
import type { EditBody, EditProgress } from "./api";

export type AiTool = "instruction" | "zone";

type AiRun =
  | { readonly phase: "idle" }
  | { readonly phase: "queued"; readonly tool: AiTool; readonly position: number | null }
  | { readonly phase: "enhancing"; readonly tool: AiTool }
  | { readonly phase: "running"; readonly tool: AiTool; readonly percent: number | null }
  | {
      readonly phase: "done";
      readonly tool: AiTool;
      readonly variants: readonly StoredImage[];
      readonly selected: number;
      /** The main model was asked to rewrite the instruction and did not: it was sent as typed. */
      readonly sentAsTyped: boolean;
    }
  | { readonly phase: "failed"; readonly tool: AiTool; readonly message: string };

interface AiDeps {
  readonly http: HttpClient;
  /** The image an edit starts from: the editor's current one. */
  readonly image: () => StoredImage;
  /** Makes the kept variant the editor's image, and tells the page. */
  readonly adopt: (kept: StoredImage) => Promise<void>;
}

const IDLE: AiRun = { phase: "idle" };

function progressRun(tool: AiTool, e: EditProgress): AiRun {
  if (e.event === "queued") return { phase: "queued", tool, position: e.position };
  if (e.status === "enhancing") return { phase: "enhancing", tool };
  return { phase: "running", tool, percent: e.pct };
}

export function createAiEdits(deps: AiDeps) {
  const run = shallowRef<AiRun>(IDLE);
  const keeping = ref(false);
  /** A refused keep, shown under the variants. */
  const keepError = ref("");
  let aborter: AbortController | null = null;
  let disposed = false;

  const running = computed(() => ["queued", "enhancing", "running"].includes(run.value.phase));
  const hasVariants = computed(() => run.value.phase === "done");

  /** Runs an edit of the current image; the variants of the previous run, not kept, are deleted. */
  async function start(tool: AiTool, body: EditBody): Promise<void> {
    const previous = run.value;
    if (running.value || keeping.value || disposed) return;
    keepError.value = "";
    const controller = new AbortController();
    aborter = controller;
    run.value = { phase: "queued", tool, position: null };
    const [, outcome] = await Promise.all([
      discardVariants(deps.http, previous.phase === "done" ? previous.variants : []),
      streamImageEdit(deps.http, deps.image().id, body, controller.signal, (e) => {
        if (!controller.signal.aborted) run.value = progressRun(tool, e);
      }),
    ]);
    if (aborter === controller) aborter = null;
    if (disposed) {
      if (outcome.type === "done") await discardVariants(deps.http, outcome.variants);
      return;
    }
    if (outcome.type === "done")
      run.value = outcome.variants.length
        ? {
            phase: "done",
            tool,
            variants: outcome.variants,
            selected: 0,
            sentAsTyped: body.enhance !== undefined && !outcome.variants[0]?.revised_prompt,
          }
        : { phase: "failed", tool, message: t("studio:editor.ai.no_variant") };
    else if (outcome.type === "failed") run.value = { phase: "failed", tool, message: outcome.message };
    else run.value = IDLE;
  }

  /** Aborts the request; the server cancels the job when the connection drops. */
  function stop(): void {
    aborter?.abort();
  }

  function pick(index: number): void {
    const r = run.value;
    if (r.phase === "done" && index >= 0 && index < r.variants.length) run.value = { ...r, selected: index };
  }

  async function keep(): Promise<void> {
    const r = run.value;
    const chosen = r.phase === "done" ? r.variants[r.selected] : undefined;
    if (r.phase !== "done" || !chosen || keeping.value) return;
    keeping.value = true;
    keepError.value = "";
    try {
      const kept = await keepVariant(deps.http, chosen);
      if (kept.type !== "ok") {
        keepError.value = failureMessage(kept, t("studio:editor.ai.keep_failed"), { detail: true }) ?? "";
        return;
      }
      run.value = IDLE;
      const others = r.variants.filter((v) => v.id !== chosen.id);
      await Promise.all([discardVariants(deps.http, others), deps.adopt(kept.value)]);
    } finally {
      keeping.value = false;
    }
  }

  /** The editor closes: a running edit stops, variants not kept are deleted. */
  async function dispose(): Promise<void> {
    if (disposed) return;
    disposed = true;
    stop();
    const r = run.value;
    if (r.phase === "done") await discardVariants(deps.http, r.variants);
  }

  return { run, running, hasVariants, keeping, keepError, start, stop, pick, keep, dispose };
}
