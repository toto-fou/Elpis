// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/effort-levels.test.ts — effort levels of the selected model: read once it is loaded, known again while it is not. */
import * as Vue from "vue";
import { describe, expect, it } from "vitest";

import { setupSampling } from "../../src/features/settings/sampling";
import type { EngineMeta } from "../../src/features/settings/sampling";
import { clientSurFetch, json, vider } from "../aides";

/** Settings of a local engine that only gives the levels of the models it has loaded. */
function mount(
  answer: (id: string, isLoaded: boolean) => Record<string, unknown>,
  hold: (id: string) => Promise<void> = () => Promise.resolve(),
) {
  const selectedModel = Vue.ref("muse");
  const activeModelIds = Vue.ref<string[]>(["qwen"]);
  const reads: string[] = [];
  const s = setupSampling(
    Vue,
    {
      selectedModel,
      activeModelIds,
      selectedConnector: Vue.ref(""),
      selectedEngineMeta: Vue.ref<EngineMeta | null>(null),
      settings: Vue.ref({}),
      ctxUsage: Vue.ref(null),
    },
    {
      http: clientSurFetch(async (url) => {
        const id = /models\/([^/]+)\//.exec(url)?.[1] ?? "";
        const isLoaded = !url.includes("degraded=1");
        reads.push(`${id} ${isLoaded ? "loaded" : "not loaded"}`);
        await hold(id);
        return json({ model_id: id, ...answer(id, isLoaded) });
      }),
      storage: { getItem: () => null, removeItem: () => undefined },
    },
  );
  const levels = async (): Promise<string[]> => {
    await vider();
    return s.reasoningEffortValues.value;
  };
  return { s, selectedModel, activeModelIds, reads, levels };
}

const LEVELS: Record<string, string[]> = { muse: ["low", "high"], qwen: [] };
const byModel = (id: string, isLoaded: boolean): Record<string, unknown> =>
  isLoaded
    ? { supports_reasoning_effort: !!LEVELS[id]?.length, reasoning_effort_values: LEVELS[id] }
    : { supports_reasoning_effort: null, reasoning_effort_values: [] };

describe("effort levels", () => {
  it("come with the loading of the model, and stay known while another one takes its place", async () => {
    const b = mount(byModel);
    expect(await b.levels()).toEqual([]);
    expect(b.s.effectiveParamsData.value?.supports_reasoning_effort).toBeNull();
    b.activeModelIds.value = ["muse"];
    expect(await b.levels()).toEqual(["low", "high"]);
    b.s.pickReasoningEffort("high");
    b.activeModelIds.value = ["qwen"];
    expect(await b.levels()).toEqual(["low", "high"]);
    expect(b.s.samplingOverride.value.reasoning_effort).toBe("high");
    b.selectedModel.value = "qwen";
    expect(await b.levels()).toEqual([]);
    expect(b.s.effectiveParamsData.value?.supports_reasoning_effort).toBe(false);
    expect(b.reads).toEqual(["muse not loaded", "muse loaded", "muse not loaded", "qwen loaded"]);
  });

  it("are asked again when the properties of a loaded model could not be read; the chosen effort stays", async () => {
    let isReadable = false;
    const b = mount((id, isLoaded) =>
      isReadable
        ? byModel(id, isLoaded)
        : { supports_reasoning_effort: false, reasoning_effort_values: [], props_unavailable: true },
    );
    b.s.pickReasoningEffort("high");
    b.activeModelIds.value = ["muse"];
    expect(await b.levels()).toEqual([]);
    expect(b.s.effectiveParamsData.value?.supports_reasoning_effort).toBeNull();
    expect(b.s.samplingOverride.value.reasoning_effort).toBe("high");
    isReadable = true;
    b.activeModelIds.value = ["muse"];
    expect(await b.levels()).toEqual(["low", "high"]);
  });

  it("are asked again after a failed read, five times at most", async () => {
    let isUp = false;
    const b = mount(byModel, () => (isUp ? Promise.resolve() : Promise.reject(new TypeError("network"))));
    b.activeModelIds.value = ["muse"];
    await vider();
    isUp = true;
    b.activeModelIds.value = ["muse"];
    expect(await b.levels()).toEqual(["low", "high"]);
    const silent = mount(() => ({ supports_reasoning_effort: null }));
    for (let i = 0; i < 20; i++) {
      silent.activeModelIds.value = ["muse"];
      await vider();
    }
    expect(silent.reads.filter((r) => r === "muse loaded")).toHaveLength(6);
  });

  it("keep those of the chosen model when the answer about the previous one comes late", async () => {
    let release = (): void => undefined;
    const late = new Promise<void>((done) => (release = done));
    const b = mount(byModel, (id) => (id === "qwen" ? late : Promise.resolve()));
    b.activeModelIds.value = ["muse", "qwen"];
    b.selectedModel.value = "qwen";
    await vider();
    expect(b.s.effectiveParamsLoading.value).toBe(true);
    b.selectedModel.value = "muse";
    expect(await b.levels()).toEqual(["low", "high"]);
    release();
    expect(await b.levels()).toEqual(["low", "high"]);
    expect(b.s.effectiveParamsData.value?.model_id).toBe("muse");
    expect(b.s.effectiveParamsLoading.value).toBe(false);
  });
});
