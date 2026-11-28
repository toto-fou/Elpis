// SPDX-License-Identifier: MIT
/** apps/core/test/llm/engine-replies-schema.test.ts — the schemas of the engine replies: every field the consumers read survives the parse, a field that does not parse reads as absent, and a seeded proof over arbitrary values. */
import "./environnement-fournisseurs";

import { describe, expect, it } from "vitest";

import {
  firstPositive,
  parseDownloadParts,
  parseEngineInfo,
  parseLlamaProps,
  parseLoadProgress,
  parseModelEvent,
  parseModelList,
  parseSlotEntry,
  reportsCachedTokens,
  usageHasTokenDetails,
} from "../../src/llm/engine-replies-schema";

describe("fields the consumers read", () => {
  it("/props: every field is in the schema", () => {
    const props = parseLlamaProps({
      default_generation_settings: { n_ctx: 4096, params: { n_ctx: 2048 }, model: "g" },
      n_ctx: 1024,
      total_slots: 4,
      max_instances: 2,
      role: "router",
      model_alias: "a",
      model: "m",
      model_path: "/x/y.gguf",
      build_info: "b10545-abc",
      unknown_key: 1,
    });
    expect(props).toEqual({
      default_generation_settings: { n_ctx: 4096, params: { n_ctx: 2048 }, model: "g" },
      n_ctx: 1024,
      total_slots: 4,
      max_instances: 2,
      role: "router",
      model_alias: "a",
      model: "m",
      model_path: "/x/y.gguf",
      build_info: "b10545-abc",
      generationMalformed: false,
    });
  });

  it("/slots entry, engine info, model list, download parts, load progress and events", () => {
    expect(parseSlotEntry({ id: 3, is_processing: true, state: 0 })).toEqual({ id: 3, busy: true });
    expect(
      parseEngineInfo({
        version: "0.5",
        context_length: 8,
        max_total_num_tokens: 9,
        max_running_requests: 2,
        enable_metrics: true,
        enable_cache_report: false,
        reasoning_parser: "qwen3",
        tool_call_parser: "glm",
        other: 1,
      }),
    ).toEqual({
      version: "0.5",
      context_length: 8,
      max_total_num_tokens: 9,
      max_running_requests: 2,
      enable_metrics: true,
      enable_cache_report: false,
      reasoning_parser: "qwen3",
      tool_call_parser: "glm",
    });
    expect(
      parseModelList({
        data: [
          {
            id: "a",
            root: "r",
            max_model_len: 10,
            status: { value: "unloaded", failed: true },
            object: "model",
          },
        ],
      }),
    ).toMatchObject([
      { id: "a", root: "r", max_model_len: 10, object: "model", status: { value: "unloaded", failed: true } },
    ]);
    expect(parseDownloadParts({ u: { done: 1, total: 2 } })).toEqual([{ done: 1, total: 2 }]);
    expect(parseLoadProgress({ value: 0.5, stages: ["a"], current: "a" })).toEqual({
      value: 0.5,
      stages: ["a"],
      step: "a",
    });
    expect(
      parseModelEvent({
        model: "q",
        event: "status_change",
        data: { status: "loading", progress: { value: 1 } },
      }),
    ).toEqual({
      model: "q",
      event: "status_change",
      status: "loading",
      progress: { value: 1 },
      dataMalformed: false,
    });
    expect(reportsCachedTokens({ usage: { prompt_tokens_details: {} } })).toBe(true);
    expect(usageHasTokenDetails({ prompt_tokens_details: { cached_tokens: 0 } })).toBe(true);
  });
});

describe("a field that does not parse reads as absent, its neighbours stay", () => {
  it("/props", () => {
    const props = parseLlamaProps({ n_ctx: "abc", total_slots: 4, role: 5 });
    expect([props?.n_ctx, props?.total_slots, props?.role]).toEqual([undefined, 4, undefined]);
    expect(parseLlamaProps({ default_generation_settings: "x", total_slots: 2 })).toMatchObject({
      generationMalformed: true,
      total_slots: 2,
    });
    const generation = parseLlamaProps({
      default_generation_settings: { n_ctx: "abc", params: { n_ctx: 7 } },
    });
    expect([
      generation?.default_generation_settings?.n_ctx,
      generation?.default_generation_settings?.params?.n_ctx,
      generation?.generationMalformed,
    ]).toEqual([undefined, 7, false]);
    expect(parseLlamaProps(["not", "an", "object"])).toBeNull();
    expect(parseLlamaProps(null)).toBeNull();
  });

  it("counts: numbers cut to their integer part, never text, nothing larger than 2^31 - 1", () => {
    const count = (v: unknown): number | undefined => parseLlamaProps({ n_ctx: v })?.n_ctx;
    expect([count(8192.9), count(" 4096 "), count("5"), count(-3), count(true), count(false)]).toEqual([
      8192,
      undefined,
      undefined,
      -3,
      undefined,
      undefined,
    ]);
    expect([
      count("1_024"),
      count("١٢٣"),
      count("1e3"),
      count(Infinity),
      count(2 ** 31),
      count(2 ** 31 - 1),
      count([1]),
    ]).toEqual([undefined, undefined, undefined, undefined, undefined, 2 ** 31 - 1, undefined]);
    expect(firstPositive(undefined, 0, -1, 5, 6)).toBe(5);
    expect(firstPositive(undefined, 0)).toBe(0);
  });

  it("/slots: a flag that cannot be read counts as busy, whatever the state", () => {
    expect(parseSlotEntry({ id: 1, is_processing: [1], state: 0 })).toEqual({ id: 1, busy: true });
    expect(parseSlotEntry({ id: 1, is_processing: {} })).toEqual({ id: 1, busy: true });
    expect(parseSlotEntry({ id: 1, is_processing: Number.NaN })).toEqual({ id: 1, busy: true });
    expect(parseSlotEntry({ id: 1, is_processing: false, state: 1 })).toEqual({ id: 1, busy: false });
    expect(parseSlotEntry({ id: 2, state: 1 })).toEqual({ id: 2, busy: true });
    expect(
      [true, "processing", "PROCESSING", 2].map((state) => parseSlotEntry({ id: 2, state })?.busy),
    ).toEqual([false, false, false, false]);
    expect(parseSlotEntry({ id: "x", is_processing: true })).toBeNull();
    expect(parseSlotEntry({ is_processing: true })).toBeNull();
  });

  it("model list: an entry without a readable id is left out, a bad max_model_len or status leaves the entry", () => {
    expect(
      parseModelList({
        data: [
          { id: "a", max_model_len: "big", status: 5 },
          { id: ["b"] },
          { name: "c" },
          { id: 7 },
          null,
          "x",
        ],
      }),
    ).toMatchObject([{ id: "a" }]);
    const failed = (failedValue: unknown) =>
      parseModelList({ data: [{ id: "a", status: { value: "unloaded", failed: failedValue } }] })?.[0]?.status
        ?.failed;
    expect([true, false, 0, 1, null].map(failed)).toEqual([true, false, false, true, false]);
    expect(["yes", [1], {}, Number.NaN].map(failed)).toEqual([true, true, true, true]);
    expect(parseModelList({ data: "x" })).toBeNull();
    expect(parseModelList([])).toBeNull();
  });

  it("download parts and load progress: a part that does not parse is left out, unreadable progress is no progress", () => {
    expect(
      parseDownloadParts({
        a: { done: 1, total: 2 },
        b: { done: "x", total: 4 },
        c: "z",
        d: { done: 3, total: 4 },
        e: { done: 1.5, total: 4 },
      }),
    ).toEqual([
      { done: 1, total: 2 },
      { done: 3, total: 4 },
    ]);
    // Model files are larger than 2 GiB: bytes are any whole number up to 2^53 - 1, single file or split.
    expect(parseDownloadParts({ u: { done: 1.2e9, total: 4.7e9 } })).toEqual([{ done: 1.2e9, total: 4.7e9 }]);
    expect(parseDownloadParts({ a: { done: 3e9, total: 4e9 }, b: { done: 1e9, total: 4e9 } })).toEqual([
      { done: 3e9, total: 4e9 },
      { done: 1e9, total: 4e9 },
    ]);
    expect(parseDownloadParts({ u: { done: 2 ** 53, total: 2 ** 53 } })).toEqual([]);
    expect(parseDownloadParts({})).toBeNull();
    expect(parseLoadProgress("x")).toEqual({ value: undefined, stages: [], step: "" });
    expect(parseLoadProgress({ value: 0.2, stages: ["a", 1], current: 5, stage: "s" })).toEqual({
      value: 0.2,
      stages: [],
      step: "s",
    });
  });

  it("model event: data that is not an object is flagged, not read", () => {
    expect(parseModelEvent({ model: "q", event: "status_change", data: "x" })).toMatchObject({
      dataMalformed: true,
      status: undefined,
    });
    expect(parseModelEvent({ model: 5, event: 6 })).toMatchObject({
      model: undefined,
      event: undefined,
      dataMalformed: false,
    });
    expect(parseModelEvent("x")).toBeNull();
  });
});

/** Seeded generator (mulberry32). */
function generator(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const KEYS = [
  "default_generation_settings",
  "params",
  "n_ctx",
  "total_slots",
  "max_instances",
  "role",
  "model_alias",
  "model",
  "model_path",
  "build_info",
  "id",
  "is_processing",
  "state",
  "version",
  "context_length",
  "max_total_num_tokens",
  "max_running_requests",
  "enable_metrics",
  "enable_cache_report",
  "reasoning_parser",
  "tool_call_parser",
  "data",
  "root",
  "max_model_len",
  "status",
  "value",
  "failed",
  "done",
  "total",
  "stages",
  "current",
  "stage",
  "event",
  "progress",
  "usage",
  "prompt_tokens_details",
  "__proto__",
  "constructor",
];
const SCALARS: unknown[] = [
  null,
  true,
  false,
  0,
  1,
  -1,
  1.5,
  2 ** 31,
  2 ** 53 + 1,
  Number.NaN,
  Infinity,
  "",
  "x",
  "12",
  " 12 ",
  "loaded",
  "unloaded",
  "processing",
  "router",
];

function arbitrary(next: () => number, depth: number): unknown {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)] as T;
  const roll = next();
  if (depth <= 0 || roll < 0.35) return pick(SCALARS);
  if (roll < 0.5) return Array.from({ length: Math.floor(next() * 4) }, () => arbitrary(next, depth - 1));
  const entries: [string, unknown][] = [];
  for (let i = Math.floor(next() * 6); i > 0; i--) entries.push([pick(KEYS), arbitrary(next, depth - 1)]);
  return Object.fromEntries(entries);
}

function snapshot(v: unknown): string {
  return JSON.stringify(v, (_k, x: unknown) =>
    typeof x === "number" && !Number.isFinite(x) ? `number:${x}` : x,
  );
}

function isCount(n: number | undefined): boolean {
  return n === undefined || (Number.isSafeInteger(n) && Math.abs(n) <= 2 ** 31 - 1);
}

describe("proof over 10,000 arbitrary values per parse function", () => {
  it("every parse returns a value that satisfies its schema or the declared absence, and never throws or mutates", () => {
    const next = generator(0x5eed34);
    for (let i = 0; i < 10_000; i++) {
      const raw = arbitrary(next, 4);
      const before = snapshot(raw);
      const props = parseLlamaProps(raw);
      if (props !== null) {
        for (const n of [
          props.n_ctx,
          props.total_slots,
          props.max_instances,
          props.default_generation_settings?.n_ctx,
          props.default_generation_settings?.params?.n_ctx,
        ])
          expect(isCount(n), before).toBe(true);
        for (const t of [props.role, props.model_alias, props.model, props.model_path])
          expect(t === undefined || (typeof t === "string" && t !== ""), before).toBe(true);
      }
      const slot = parseSlotEntry(raw);
      if (slot !== null)
        expect(Number.isSafeInteger(slot.id) && typeof slot.busy === "boolean", before).toBe(true);
      const info = parseEngineInfo(raw);
      if (info !== null) {
        for (const n of [info.context_length, info.max_total_num_tokens, info.max_running_requests])
          expect(isCount(n), before).toBe(true);
        for (const f of [info.enable_metrics, info.enable_cache_report])
          expect(f === undefined || typeof f === "boolean", before).toBe(true);
      }
      for (const m of parseModelList(raw) ?? []) {
        expect(typeof m.id === "string" && m.id !== "", before).toBe(true);
        expect(isCount(m.max_model_len), before).toBe(true);
        if (m.status !== undefined) expect(typeof m.status.failed, before).toBe("boolean");
      }
      for (const part of parseDownloadParts(raw) ?? [])
        expect(Number.isSafeInteger(part.done) && Number.isSafeInteger(part.total), before).toBe(true);
      const progress = parseLoadProgress(raw);
      expect(progress.value === undefined || Number.isFinite(progress.value), before).toBe(true);
      expect(
        progress.stages.every((s) => typeof s === "string") && typeof progress.step === "string",
        before,
      ).toBe(true);
      const event = parseModelEvent(raw);
      if (event !== null) expect(typeof event.dataMalformed, before).toBe("boolean");
      const cached = reportsCachedTokens(raw);
      expect(cached === null || typeof cached === "boolean", before).toBe(true);
      expect(typeof usageHasTokenDetails(raw), before).toBe("boolean");
      expect(snapshot(raw), "input mutated").toBe(before);
    }
  });
});
