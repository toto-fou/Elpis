// SPDX-License-Identifier: MIT
/** apps/core/test/loop/dispatch-outils.test.ts — appels d'outils : préparation des lots et enrichissements (enregistrement), exécution série/parallèle, annulation, post-traitement. */
import "../moteur-environnement";

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { parseJsonLongInts, stringifyExactInts } from "@elpis/common";
import { extractPwScreenshotUrl, extractPwVisionCapture, pwVerbOf } from "@elpis/browser";
import type { SousAgent } from "@elpis/security";
import type { Dict } from "@elpis/common";

import {
  CycleGuard,
  GRACE_ECHEANCE_S,
  NATIF,
  TEXTE,
  TruncationGuard,
  actionCycleSignature,
  buildCallMeta,
  changedFilesOf,
  classifyTextReply,
  detectActionCycle,
  executeSingleToolCall,
  isLocalTool,
  lengthCutIsCtxFull,
  openNativeRound,
  openTextRound,
  relaunchUnparsedCall,
  runToolBatch,
  writeEventExtra,
} from "../../src/loop/dispatch-outils";
import { extractToolCalls } from "../../src/loop/analyse-appels";
import { callStatus, executeToolBatch, exitCode, NON_DEMARRE } from "../../src/loop/execution-outils";
import { answerApproval } from "../../src/loop/approvals";
import { destinationApproved } from "../../src/loop/network-approvals";
import {
  installApprovals,
  installerJobsBoucle,
  installerTokenHex,
  installerVisionBureau,
} from "../../src/loop/ports";
import type { PortVisionBureau } from "../../src/loop/ports";
import { CTX } from "../../src/context/config-contexte";
import { QUEUE_MAX_S } from "../../src/images/base";
import { getImageConfig } from "../../src/images/config";
import { ATTENTE_MAX_S, LLAMA_TOOL_PARALLELISM, TASK_CHILD_TIMEOUT_S } from "../../src/llm/constantes";
import type { AppelIntegre } from "../../src/tools/catalogue";
import { toolTimeoutS } from "../../src/tools/delais";
import { DEFINITION_TASK_WAIT } from "../../src/tools/builtin/task/definition";
import { readReportedUsage } from "../../src/llm/usage";
import { RunContext, RunRecord } from "../../src/loop/run";
import type { ChampsRun, LoopDeps } from "../../src/loop/run";
import { LiveText } from "../../src/loop/texte-direct";
import { approvalState, installDefaultApprovals } from "./approval-state";

interface Recording {
  files: { result: unknown; changed: Dict[] }[];
  writes: { tool: string; args: Dict; result: unknown; extra: Dict }[];
  signatures: { tool: string; args: Dict; suffix: string; signature: string }[];
  cycles: { sequence: string[]; detections: boolean[]; rest: string[] }[];
  cuts: { usage: unknown; window: number | null; ctx_full: boolean | null }[];
  statuses: { parsed: Dict; result: string; state: string; status: string; exit_code: number | null }[];
  metas: {
    is_local: boolean;
    user_id: number | null;
    chat_id: string | null;
    live_shell: boolean;
    call_id: string;
    meta: Dict | null;
  }[];
  local_tools: { config: Dict; local: boolean }[];
  rounds: { raw: unknown; native?: unknown; text: unknown }[];
}

/** The recording is read with `parseJsonLongInts`: an integer beyond 2^53 comes back as a `bigint`, as the loop holds it. */
const V = parseJsonLongInts(
  readFileSync(new URL("../vecteurs/boucle-dispatch.json", import.meta.url), "utf-8"),
) as Recording;

function compteurHex(): (n: number) => string {
  let i = 0;
  return (n) =>
    (++i)
      .toString(16)
      .padStart(2 * n, "0")
      .slice(-2 * n);
}

const isObject = (v: unknown): boolean => typeof v === "object" && v !== null && !Array.isArray(v);

function contexte(champs: Partial<ChampsRun> = {}): RunContext {
  return new RunContext({
    onEvent: null,
    username: "alice",
    model: "m",
    chatId: "c1",
    userId: 7,
    samplingOverride: null,
    thinkingMode: false,
    isCancelled: null,
    signal: undefined,
    compressionEnabled: false,
    compactionMaxRounds: null,
    priority: "high",
    liveShell: true,
    startTime: 0,
    modelHasVision: false,
    chatKeySuffix: "c1",
    runLogTok: "tok",
    toolsPayload: [],
    toolCfgMap: new Map(),
    builtinHandlers: new Map(),
    toolsPayloadChars: 0,
    maxIter: 10,
    effectiveIterBudget: 10,
    hardIterCap: 20,
    ...champs,
  });
}

afterEach(() => {
  installerTokenHex(null);
  installerVisionBureau(null);
  installerJobsBoucle(null);
  vi.unstubAllEnvs();
});

describe("pure functions of the dispatch (recording)", () => {
  it("changed files and write fields of the tool_result", () => {
    for (const c of V.files) expect(changedFilesOf(c.result)).toStrictEqual(c.changed);
    // A dry run written with surrounding spaces is no dry run: the tool reads the flag as `boolean()` does.
    for (const c of V.writes)
      expect(
        writeEventExtra(c.tool, c.args, c.result === null ? null : JSON.stringify(c.result)),
        `${c.tool} ${JSON.stringify(c.args)}`,
      ).toStrictEqual(c.extra);
  });

  it("signatures and action cycles", () => {
    for (const c of V.signatures) expect(actionCycleSignature(c.tool, c.args, c.suffix)).toBe(c.signature);
    for (const c of V.cycles) {
      const buf: string[] = [];
      expect(c.sequence.map((s) => detectActionCycle(buf, s))).toEqual(c.detections);
      expect(buf).toEqual(c.rest);
    }
  });

  it("length cut: full window or cap; call status and exit code", () => {
    for (const c of V.cuts) expect(lengthCutIsCtxFull(readReportedUsage(c.usage), c.window)).toBe(c.ctx_full);
    for (const c of V.statuses) {
      expect(callStatus(c.parsed, c.result, c.state)).toBe(c.status);
      expect(exitCode(c.result)).toBe(c.exit_code);
    }
  });

  it("call meta and local tool", () => {
    for (const c of V.metas)
      expect(
        buildCallMeta({
          isLocal: c.is_local,
          username: "alice",
          chatId: c.chat_id,
          liveShell: c.live_shell,
          callId: c.call_id,
          runLogTok: "tok",
          userId: c.user_id,
        }),
      ).toStrictEqual(c.meta);
    for (const c of V.local_tools) expect(isLocalTool(new Map([["t", c.config]]), "t")).toBe(c.local);
  });

  it("native batch preparation (arguments, exact errors) and text one (legacy ids, synthetic calls)", async () => {
    for (const r of V.rounds) {
      installerTokenHex(compteurHex());
      const ctx = contexte({ toolCfgMap: new Map([["t", { command: "DEFAULT_LOCAL_PYTHON" }]]) });
      const appels = [
        { id: "", function: { name: "t", arguments: r.raw } },
        "brut",
        { id: "c9", function: "x" },
        { function: { name: null, arguments: "{}" } },
      ];
      const prep = await openNativeRound(ctx, new RunRecord(), [], {
        live: new LiveText(null),
        msg: {},
        toolCalls: appels,
        iterClean: "",
        iteration: 4,
      });
      // The engines' replies cannot carry arguments that are neither text nor an object: no native row for them.
      if ("native" in r)
        expect(parseJsonLongInts(stringifyExactInts(prep)), JSON.stringify(r.raw)).toStrictEqual(r.native);
      const wm: Dict[] = [{ role: "assistant", tool_calls: [{ id: "legacy_4_0" }, { id: null }, "x"] }];
      const prep2 = openTextRound(contexte(), new RunRecord(), wm, {
        rawText: "<tool_call>x</tool_call> texte",
        calls: [
          ["t", r.raw],
          ["u", { _chat_id: 1 }],
        ],
        finish: "stop",
        iteration: 4,
      });
      expect(
        parseJsonLongInts(stringifyExactInts({ prepared: prep2, message: wm[wm.length - 1] })),
        JSON.stringify(r.raw),
      ).toStrictEqual(r.text);
    }
  });
});

function deps(): LoopDeps {
  return { stream: async () => ({}), recordMetric: () => undefined, llamaChat: async () => ["", {}] };
}

describe("exécution d'un lot", () => {
  it("octets d'arguments et de résultat : UTF-8, demi-paire comptée comme U+FFFD", async () => {
    const vus: Dict[] = [];
    await executeToolBatch(
      ["é", "a\ud800"].map((_t, i) => ({
        call_id: `c${i}`,
        tool_name: `read_${i}`,
        final_args: {},
        meta: null,
      })),
      {
        executeSingle: async (name) => (name === "read_0" ? "é" : "a\ud800"),
        recordMetric: (...a: unknown[]) => void vus.push(a[5] as Dict),
        isToolFailure: () => false,
        onEvent: null,
        username: "u",
        chatId: null,
        onCancelSnapshot: async () => undefined,
        iteration: 0,
      },
    );
    // A lone surrogate counts the three bytes Node writes for it (U+FFFD).
    expect(vus.map((v) => [v["argsBytes"], v["resultBytes"]]).sort()).toEqual([
      [2, 2],
      [2, 4],
    ]);
  });

  it("série pour les mutants, parallèle borné sinon, résultats dans l'ordre du modèle", async () => {
    const ordre: string[] = [];
    let actifs = 0;
    let max = 0;
    const executeSingle = async (nom: string): Promise<unknown> => {
      ordre.push(`début ${nom}`);
      actifs++;
      max = Math.max(max, actifs);
      await new Promise((r) => setTimeout(r, nom === "read_a" ? 20 : 5));
      actifs--;
      ordre.push(`fin ${nom}`);
      return { ok: true, nom };
    };
    const prepared = ["read_a", "read_b", "write_file", "read_c"].map((n, i) => ({
      call_id: `c${i}`,
      tool_name: n,
      final_args: {},
      meta: null,
    }));
    const r = await executeToolBatch(prepared, {
      executeSingle,
      recordMetric: () => undefined,
      isToolFailure: () => false,
      onEvent: null,
      username: "u",
      chatId: null,
      onCancelSnapshot: async () => undefined,
      iteration: 0,
    });
    expect([...r.entries()].sort(([a], [b]) => a - b)).toEqual(
      [0, 1, 2, 3].map((i) => [i, JSON.stringify({ ok: true, nom: prepared[i]!.tool_name })]),
    );
    expect(ordre.slice(0, 2)).toEqual(["début read_a", "début read_b"]);
    expect(ordre.indexOf("début write_file")).toBeGreaterThan(ordre.indexOf("fin read_a"));
    expect(max).toBe(2);
    expect(prepared.every((p) => typeof (p as Dict)["duration_ms"] === "number")).toBe(true);
  });

  it("panne d'outil et arguments illisibles : erreurs JSON, jamais levées ; todowrite allégé pour le modèle", async () => {
    const evenements: Dict[] = [];
    const r = await executeToolBatch(
      [
        { call_id: "a", tool_name: "x", final_args: {}, meta: null },
        { call_id: "b", tool_name: "y", final_args: {}, meta: null, args_error: "arguments é" },
        { call_id: "c", tool_name: "todowrite", final_args: {}, meta: null },
      ],
      {
        executeSingle: async (nom) => {
          if (nom === "x")
            throw new AggregateError([new Error("champ manquant"), new Error("champ manquant")]);
          return JSON.stringify({ ok: true, todos: [{ t: 1 }], remaining: 1, checklist: "[ ] 1" });
        },
        recordMetric: () => undefined,
        isToolFailure: () => false,
        onEvent: (e) => void evenements.push(e),
        username: "u",
        chatId: null,
        onCancelSnapshot: async () => undefined,
        iteration: 0,
      },
    );
    expect(r.get(0)).toBe('{"error":"champ manquant"}');
    expect(r.get(1)).toBe('{"ok":false,"error":"arguments é"}');
    expect(r.get(2)).toBe('{"ok":true,"remaining":1,"checklist":"[ ] 1"}');
    expect(evenements.filter((e) => e["type"] !== "tool_done")).toEqual([
      { type: "todo_updated", todos: [{ t: 1 }], remaining: 1 },
    ]);
  });

  it("tool_progress et tool_log portent le call_id de leur appel (lot parallèle d'un même outil)", async () => {
    const evenements: Dict[] = [];
    await executeToolBatch(
      ["a", "b"].map((id) => ({ call_id: id, tool_name: "read_file", final_args: { path: id }, meta: null })),
      {
        executeSingle: async (_nom, args, o) => {
          await o.onProgress?.({ progress: 1, total: 2, message: String(args["path"]) });
          await o.onLog?.({ level: "info", logger: "l", data: String(args["path"]) });
          return "{}";
        },
        recordMetric: () => undefined,
        isToolFailure: () => false,
        onEvent: (e) => void evenements.push(e),
        username: "u",
        chatId: null,
        onCancelSnapshot: async () => undefined,
        iteration: 0,
      },
    );
    const vus = evenements.map((e) => [e["type"], e["call_id"], e["message"]]).sort();
    expect(vus.filter(([type]) => type !== "tool_done")).toEqual([
      ["tool_log", "a", "a"],
      ["tool_log", "b", "b"],
      ["tool_progress", "a", "a"],
      ["tool_progress", "b", "b"],
    ]);
  });

  it("each call of a batch tells its end as it comes, a refused one too; a call alone has its result", async () => {
    const run = async (ids: string[]): Promise<Dict[]> => {
      const events: Dict[] = [];
      const waiting = Promise.withResolvers<void>();
      await executeToolBatch(
        ids.map((id) => ({ call_id: id, tool_name: "read_file", final_args: { id }, meta: null })),
        {
          executeSingle: async (_name, { id }) => {
            if (id === "waits") await waiting.promise;
            return id === "fails" ? { ok: false, returncode: 1 } : { ok: true };
          },
          refuseBefore: async (i) => (ids[i] === "refused" ? '{"error":"denied_by_user"}' : null),
          recordMetric: () => undefined,
          // A command that ends badly is no failure of the tool, its step shows one.
          isToolFailure: () => false,
          onEvent: (e) => {
            events.push(e);
            if (events.length === ids.length - 1) waiting.resolve();
          },
          username: "u",
          chatId: null,
          onCancelSnapshot: async () => undefined,
          iteration: 0,
        },
      );
      return events;
    };
    const events = await run(["waits", "fails", "refused", "reads"]);
    expect(events.at(-1)).toEqual({
      type: "tool_done",
      call_id: "waits",
      state: "done",
      duration_ms: expect.any(Number),
    });
    expect(Object.fromEntries(events.map((e) => [e["call_id"], e["state"]]))).toEqual({
      waits: "done",
      fails: "failed",
      refused: "denied",
      reads: "done",
    });
    expect(await run(["reads"])).toEqual([]);
  });

  it("a refused call says so at once, even when every place is taken", async () => {
    const events: Dict[] = [];
    const others = Promise.withResolvers<void>();
    const ids = [...Array.from({ length: 12 }, (_, i) => `c${i}`), "refused"];
    const over = executeToolBatch(
      ids.map((id) => ({ call_id: id, tool_name: "read_file", final_args: { id }, meta: null })),
      {
        executeSingle: () => others.promise.then(() => ({ ok: true })),
        refuseBefore: async (i) => (ids[i] === "refused" ? '{"error":"denied_by_user"}' : null),
        recordMetric: () => undefined,
        isToolFailure: () => false,
        onEvent: (e) => void events.push(e),
        username: "u",
        chatId: null,
        onCancelSnapshot: async () => undefined,
        iteration: 0,
      },
    );
    await vi.waitFor(() => expect(events).toMatchObject([{ call_id: "refused", state: "denied" }]));
    others.resolve();
    await over;
    expect(events).toHaveLength(ids.length);
  });

  it("annulation en plein lot parallèle : frères arrêtés et attendus, un seul instantané, annulation propagée", async () => {
    const ctrl = new AbortController();
    const instantanes: number[] = [];
    const finis: string[] = [];
    const executeSingle = async (nom: string, _a: Dict, o: { signal?: AbortSignal }): Promise<unknown> => {
      if (nom === "read_a") {
        setTimeout(() => ctrl.abort(new DOMException("stop", "AbortError")), 5);
        return "fait";
      }
      await new Promise((ok, ko) => {
        o.signal?.addEventListener("abort", () => ko(o.signal?.reason), { once: true });
      });
      finis.push(nom);
      return "jamais";
    };
    const resultats = new Map<number, string>();
    await expect(
      executeToolBatch(
        ["read_a", "read_b", "read_c"].map((n) => ({ call_id: n, tool_name: n, final_args: {}, meta: null })),
        {
          executeSingle,
          recordMetric: () => undefined,
          isToolFailure: () => false,
          onEvent: null,
          username: "u",
          chatId: null,
          onCancelSnapshot: async () => void instantanes.push(1),
          iteration: 0,
          signal: ctrl.signal,
          resultsOut: resultats,
        },
      ),
    ).rejects.toThrow("User canceled");
    expect(instantanes).toEqual([1]);
    expect([...resultats.keys()]).toEqual([0]);
    expect(finis).toEqual([]);
  });

  it("Stop pendant un lot parallèle : l'appel en attente du sémaphore ne démarre jamais", async () => {
    const ctrl = new AbortController();
    const debuts: string[] = [];
    const executeSingle = async (nom: string, _a: Dict, o: { signal?: AbortSignal }): Promise<unknown> => {
      debuts.push(nom);
      if (debuts.length === LLAMA_TOOL_PARALLELISM)
        setTimeout(() => ctrl.abort(new DOMException("stop", "AbortError")), 5);
      return new Promise((_ok, ko) => {
        o.signal?.addEventListener("abort", () => ko(o.signal?.reason), { once: true });
      });
    };
    const instantanes: number[] = [];
    const noms = Array.from({ length: LLAMA_TOOL_PARALLELISM + 1 }, (_, k) => `read_${k}`);
    await expect(
      executeToolBatch(
        noms.map((n) => ({ call_id: n, tool_name: n, final_args: {}, meta: null })),
        {
          executeSingle,
          recordMetric: () => undefined,
          isToolFailure: () => false,
          onEvent: null,
          username: "u",
          chatId: null,
          onCancelSnapshot: async () => void instantanes.push(1),
          iteration: 0,
          signal: ctrl.signal,
        },
      ),
    ).rejects.toThrow("User canceled");
    expect(debuts).toEqual(noms.slice(0, LLAMA_TOOL_PARALLELISM));
    expect(instantanes).toEqual([1]);
  });

  it("Stop : le sous-agent qui attend sa place et l'appel suivant d'un lot en série rendent not_started, pas la sentinelle", async () => {
    const lancer = async (noms: string[], options: Partial<Parameters<typeof executeToolBatch>[1]>) => {
      const ctrl = new AbortController();
      const debuts: string[] = [];
      const resultats = new Map<number, string>();
      await expect(
        executeToolBatch(
          noms.map((n, k) => ({ call_id: `c${k}`, tool_name: n, final_args: {}, meta: null })),
          {
            executeSingle: async (nom, _a, o) => {
              debuts.push(nom);
              setTimeout(() => ctrl.abort(new DOMException("stop", "AbortError")), 5);
              return new Promise((_ok, ko) => {
                o.signal?.addEventListener("abort", () => ko(o.signal?.reason), { once: true });
              });
            },
            recordMetric: () => undefined,
            isToolFailure: () => false,
            onEvent: null,
            username: "u",
            chatId: null,
            onCancelSnapshot: async () => undefined,
            iteration: 0,
            signal: ctrl.signal,
            resultsOut: resultats,
            ...options,
          },
        ),
      ).rejects.toThrow();
      return { debuts, resultats };
    };
    const taches = await lancer(["task", "task"], { bornes: new Map([["task", 1]]) });
    expect(taches.debuts).toEqual(["task"]);
    expect([...taches.resultats]).toEqual([[1, NON_DEMARRE]]);
    expect(JSON.parse(NON_DEMARRE)).toMatchObject({ error: "not_started" });
    const serie = await lancer(["write_file", "edit_file"], {});
    expect(serie.debuts).toEqual(["write_file"]);
    expect([...serie.resultats]).toEqual([[1, NON_DEMARRE]]);
  });

  it("outil intégré : jamais lancé sur un signal déjà abandonné", async () => {
    let appele = false;
    const stop = new AbortController();
    stop.abort(new DOMException("stop", "AbortError"));
    const integres = new Map<string, (a: Dict) => unknown>([["web_search", () => (appele = true)]]);
    await expect(
      executeSingleToolCall("web_search", {}, new Map(), integres, { signal: stop.signal }),
    ).rejects.toThrow("stop");
    expect(appele).toBe(false);
  });

  it("task_wait borné au-delà de son attente maximale, pas au défaut global de 300 s", () => {
    const fn = DEFINITION_TASK_WAIT["function"] as Dict;
    const schema = (fn["parameters"] as Dict)["properties"] as Record<string, Dict>;
    expect(schema["timeout_s"]?.["maximum"]).toBe(ATTENTE_MAX_S);
    expect(toolTimeoutS("task_wait")).toBe(ATTENTE_MAX_S + 60);
  });

  it("délais : un seul calcul pour la boucle et la façade OpenAPI (sous-agent, image)", async () => {
    expect("toolTimeoutS" in (await import("../../src/loop/dispatch-outils"))).toBe(false);
    expect(toolTimeoutS("task")).toBe(TASK_CHILD_TIMEOUT_S + 60);
    expect(toolTimeoutS("generate_image")).toBe(QUEUE_MAX_S + getImageConfig().timeout_sec + 60);
    expect(QUEUE_MAX_S).toBe(3600);
  });

  it("outil intégré abandonné par la boucle (délai de l'outil, Stop) : son signal d'appel est levé", async () => {
    const espion = vi.spyOn(CTX, "toolTimeoutS").mockImplementation((n) => (n === "lent" ? 0.05 : 0));
    try {
      const recus: AbortSignal[] = [];
      const integres = new Map<string, (a: Dict, appel?: AppelIntegre) => unknown>([
        ["lent", (_a, appel) => (recus.push(appel!.signal!), new Promise(() => undefined))],
        ["vite", (_a, appel) => (recus.push(appel!.signal!), Promise.resolve('{"ok": true}'))],
      ]);
      const delai = JSON.parse(String(await executeSingleToolCall("lent", {}, new Map(), integres)));
      expect(delai["error"]).toBe("timeout");
      expect(recus[0]?.aborted).toBe(true);
      const stop = new AbortController();
      const arrete = executeSingleToolCall("vite", {}, new Map(), integres, { signal: stop.signal });
      expect(await arrete).toBe('{"ok": true}');
      expect(recus[1]?.aborted).toBe(false);
      const enCours = executeSingleToolCall("lent", {}, new Map(), integres, { signal: stop.signal });
      stop.abort(new DOMException("stop", "AbortError"));
      await expect(enCours).rejects.toThrow("stop");
      expect(recus[2]?.aborted).toBe(true);
    } finally {
      espion.mockRestore();
    }
  });

  it("appel d'un sous-agent borné par son échéance souple (horloge monotone) : exécuté avant, refusé après, coupé à l'échéance", async () => {
    const sa = (resteMs: number): SousAgent => ({
      type: "web",
      read_only: true,
      deadline_ms: performance.now() + resteMs,
    });
    const integres = new Map<string, (a: Dict) => unknown>([
      ["web_search", () => '{"ok": true}'],
      ["web_fetch", () => new Promise(() => undefined)],
    ]);
    const appel = (nom: string, resteMs: number): Promise<unknown> =>
      executeSingleToolCall(nom, {}, new Map(), integres, { sousAgent: sa(resteMs) });
    expect(await appel("web_search", 60_000)).toBe('{"ok": true}');
    expect(JSON.parse(String(await appel("web_search", -1)))["error"]).toBe("time_limit");
    const t0 = performance.now();
    expect(JSON.parse(String(await appel("web_fetch", 20)))["error"]).toBe("timeout");
    expect(performance.now() - t0).toBeGreaterThanOrEqual(GRACE_ECHEANCE_S * 1000);
  });

  it("interruption d'un outil sans annulation de l'appelant : erreur d'outil ordinaire", async () => {
    const r = await executeToolBatch([{ call_id: "a", tool_name: "x", final_args: {}, meta: null }], {
      executeSingle: async () => {
        throw new DOMException("scope", "AbortError");
      },
      recordMetric: () => undefined,
      isToolFailure: () => false,
      onEvent: null,
      username: "u",
      chatId: null,
      onCancelSnapshot: async () => undefined,
      iteration: 0,
    });
    expect(JSON.parse(r.get(0)!)).toEqual({
      error: "tool 'x': MCP transport interrupted (cancel-scope) — retry the call",
    });
  });
});

describe("lot complet et relances", () => {
  it("tool_call puis tool_result dans l'ordre du modèle, résultats appariés dans l'historique", async () => {
    const evenements: Dict[] = [];
    const ctx = contexte({
      onEvent: (e) => void evenements.push(e),
      builtinHandlers: new Map<string, (a: Dict) => unknown>([
        ["echo", (a) => JSON.stringify({ ok: true, echo: a })],
        ["lent", async () => ({ ok: false, error: "x" })],
      ]),
    });
    const rec = new RunRecord();
    const wm: Dict[] = [];
    const prepared = await openNativeRound(ctx, rec, wm, {
      live: new LiveText(null),
      msg: {},
      toolCalls: [
        { id: "c1", function: { name: "echo", arguments: '{"x": 1.0}' } },
        { id: "c2", function: { name: "lent", arguments: "{}" } },
      ],
      iterClean: "je lance",
      iteration: 0,
    });
    const issue = await runToolBatch(NATIF, ctx, rec, deps(), wm, prepared, {
      iteration: 0,
      cycle: new CycleGuard(),
    });
    expect(issue).toEqual({ hadSuccess: true, cycleHardStopped: false });
    expect(evenements.map((e) => [e["type"], e["call_id"]])).toEqual([
      ["tool_call", "c1"],
      ["tool_call", "c2"],
      ["tool_done", "c1"],
      ["tool_done", "c2"],
      ["tool_result", "c1"],
      ["tool_result", "c2"],
    ]);
    expect(evenements[4]!["result"]).toBe('{"ok":true,"echo":{"x":1}}');
    expect(wm.map((m) => m["role"])).toEqual(["assistant", "tool", "tool"]);
    expect(rec.runToolHistory).toHaveLength(3);
  });

  it("a command that gave up before the user's yes is told so, it alone, and its next run opens the connection", async () => {
    installDefaultApprovals();
    const nas = { host: "nas.lan", port: 443, local: true, by: "shell", terminal: false } as const;
    const evts: Dict[] = [];
    let patient = false;
    const ctx = contexte({
      onEvent: (e) => void evts.push(e),
      askApprovals: true,
      builtinHandlers: new Map<string, (a: Dict) => unknown>([
        [
          "execute_shell",
          async ({ command }) => {
            if (command === "ls") return { exit_code: 0 };
            const joined = destinationApproved(7, nas);
            return patient ? { exit_code: (await joined) ? 0 : 1 } : { exit_code: 28 };
          },
        ],
      ]),
    });
    const rec = new RunRecord();
    const run = async (id: string): Promise<unknown[]> => {
      const prepared = [`curl -m 1 nas.lan`, "ls"].map((command, i) => ({
        call_id: `${id}${i}`,
        tool_name: "execute_shell",
        final_args: { command },
        meta: null,
      }));
      const batch = runToolBatch(NATIF, ctx, rec, deps(), [], prepared, {
        iteration: 0,
        cycle: new CycleGuard(),
      });
      if (!patient) {
        await vi.waitFor(() => expect(evts.at(-1)?.["type"]).toBe("approval_request"));
        expect(answerApproval(7, "c1", `${id}0#1`, { answer: "once" })).toBe(true);
      }
      await batch;
      return evts
        .filter((e) => e["type"] === "tool_result" && String(e["call_id"]).startsWith(id))
        .map((e) => JSON.parse(String(e["result"])));
    };
    try {
      expect(await run("a")).toEqual([
        {
          exit_code: 28,
          network: [
            "The user allowed the connection to nas.lan, but only after this command had ended: run it again unchanged.",
          ],
        },
        { exit_code: 0 },
      ]);
      patient = true;
      expect(await run("b")).toEqual([{ exit_code: 0 }, { exit_code: 0 }]);
      expect(evts.filter((e) => e["type"] === "approval_request")).toHaveLength(1);
    } finally {
      installApprovals(null);
    }
  });

  it("a call that met a closed folder is told the user's rule closes it", async () => {
    const custom = [{ kind: "path", pattern: "/work/app", action: "deny" }] as const;
    const searched = { ok: true, count: 0, hits: [], skipped_unreadable: 1 };
    const results = async (enabled: boolean): Promise<unknown[]> => {
      installApprovals({
        state: async () => approvalState({ custom, enabled }),
        keep: () => Promise.reject(new Error("unused")),
        revoke: () => Promise.reject(new Error("unused")),
        networkRules: () => Promise.reject(new Error("unused")),
      });
      const evts: Dict[] = [];
      const ctx = contexte({
        onEvent: (e) => void evts.push(e),
        builtinHandlers: new Map<string, (a: Dict) => unknown>([
          [
            "execute_shell",
            ({ command }) =>
              command === "ls"
                ? { exit_code: 0 }
                : { stderr: "./run.sh: app: Permission denied", exit_code: 1 },
          ],
          ["list_files", () => searched],
        ]),
      });
      const prepared = [{ command: "./run.sh" }, { command: "ls" }, { path: ".", search_text: "x" }].map(
        (final_args, i) => ({
          call_id: `k${i}`,
          tool_name: "command" in final_args ? "execute_shell" : "list_files",
          final_args,
          meta: {},
        }),
      );
      await runToolBatch(NATIF, ctx, new RunRecord(), deps(), [], prepared, {
        iteration: 0,
        cycle: new CycleGuard(),
      });
      return evts.filter((e) => e["type"] === "tool_result").map((e) => JSON.parse(String(e["result"])));
    };
    const denied = { stderr: "./run.sh: app: Permission denied", exit_code: 1 };
    try {
      const closed_by_user =
        "The user's rules close /work/app to you, and sudo with it. If that is what was denied or skipped, do not try to open it: go on without it or ask the user.";
      expect(await results(true)).toEqual([
        { closed_by_user, ...denied },
        { exit_code: 0 },
        { closed_by_user, ...searched },
      ]);
      expect(await results(false)).toEqual([denied, { exit_code: 0 }, searched]);
    } finally {
      installApprovals(null);
    }
  });

  it("what a command is told of its connections comes first; an instruction of the user is never cut", async () => {
    installDefaultApprovals();
    const nas = { host: "nas.lan", port: 443, local: true, by: "shell", terminal: false } as const;
    /** The result the page gets of a long command whose connection was refused with `comment`. */
    const shown = async (comment: string | undefined): Promise<string> => {
      const evts: Dict[] = [];
      const ctx = contexte({
        onEvent: (e) => void evts.push(e),
        askApprovals: true,
        builtinHandlers: new Map<string, (a: Dict) => unknown>([
          [
            "execute_shell",
            async () => ({
              stdout: "x".repeat(5000),
              exit_code: (await destinationApproved(7, nas)) ? 0 : 1,
            }),
          ],
        ]),
      });
      const prepared = [
        { call_id: "k", tool_name: "execute_shell", final_args: { command: "curl nas.lan" }, meta: null },
      ];
      const batch = runToolBatch(NATIF, ctx, new RunRecord(), deps(), [], prepared, {
        iteration: 0,
        cycle: new CycleGuard(),
      });
      await vi.waitFor(() => expect(evts.at(-1)?.["type"]).toBe("approval_request"));
      expect(answerApproval(7, "c1", "k#1", { answer: "deny", comment })).toBe(true);
      await batch;
      return String(evts.find((e) => e["type"] === "tool_result")?.["result"]);
    };
    try {
      const cut = await shown(undefined);
      expect(cut).toMatch(/^\{"network":\["Connection to nas\.lan refused/u);
      expect(cut).toHaveLength(2000);
      const comment = "Use the local copy. ".repeat(200).trim();
      expect(JSON.parse(await shown(comment))).toMatchObject({
        instruction: comment,
        exit_code: 1,
        stdout: "x".repeat(2000),
      });
    } finally {
      installApprovals(null);
    }
  });

  it("intégrés : l'id de l'appel est transmis ; task venu d'un sous-agent refusé par le core, même offert", async () => {
    const recus: unknown[] = [];
    const evenements: Dict[] = [];
    const handlers = new Map<string, (a: Dict, appel?: { callId: string | null }) => unknown>([
      ["echo", (_a, appel) => (recus.push(["echo", appel]), '{"ok": true}')],
      ["task", (_a, appel) => (recus.push(["task", appel]), '{"ok": true}')],
    ]);
    const lancer = async (subagent: ChampsRun["subagent"]): Promise<void> => {
      const ctx = contexte({ onEvent: (e) => void evenements.push(e), builtinHandlers: handlers, subagent });
      const rec = new RunRecord();
      const prepared = await openNativeRound(ctx, rec, [], {
        live: new LiveText(null),
        msg: {},
        toolCalls: [
          { id: "c1", function: { name: "echo", arguments: "{}" } },
          {
            id: "c2",
            function: { name: "task", arguments: '{"subagent_type": "implement", "prompt": "x"}' },
          },
        ],
        iterClean: "",
        iteration: 0,
      });
      await runToolBatch(NATIF, ctx, rec, deps(), [], prepared, {
        iteration: 0,
        cycle: new CycleGuard(),
      });
    };
    await lancer({ type: "implement", read_only: false });
    expect(recus).toEqual([
      ["echo", { callId: "c1", rendreSiAnnule: expect.any(Function), signal: expect.any(AbortSignal) }],
    ]);
    const refus = evenements.find((e) => e["type"] === "tool_result" && e["call_id"] === "c2")!;
    expect(JSON.parse(String(refus["result"]))).toMatchObject({ ok: false, error: "not_available_here" });
    recus.length = 0;
    await lancer(null);
    expect(recus).toEqual([
      ["echo", { callId: "c1", rendreSiAnnule: expect.any(Function), signal: expect.any(AbortSignal) }],
      [
        "task",
        {
          callId: "c2",
          parent: expect.any(Function),
          rendreSiAnnule: expect.any(Function),
          signal: expect.any(AbortSignal),
        },
      ],
    ]);
  });

  it("JB-07 : événements de jobs en attente suffixés au PROCHAIN résultat d'outil vu par le modèle, persisté tel quel, une seule fois", async () => {
    const prises: [number, string][] = [];
    let attente = true;
    installerJobsBoucle({
      enAttente: (uid, chatId) => attente && uid === 7 && chatId === "c1",
      prendrePourResultat: async (uid, chatId) => {
        prises.push([uid, chatId]);
        attente = false;
        return '<job_event id="j-00000001" label="t" trigger="exit" state="exited" exit_code="0">\n</job_event>';
      },
    });
    const evenements: Dict[] = [];
    const ctx = contexte({
      onEvent: (e) => void evenements.push(e),
      builtinHandlers: new Map<string, (a: Dict) => unknown>([["echo", () => '{"ok": true}']]),
    });
    const rec = new RunRecord();
    const wm: Dict[] = [];
    const prepared = await openNativeRound(ctx, rec, wm, {
      live: new LiveText(null),
      msg: {},
      toolCalls: [
        { id: "c1", function: { name: "echo", arguments: "{}" } },
        { id: "c2", function: { name: "echo", arguments: "{}" } },
      ],
      iterClean: "",
      iteration: 0,
    });
    await runToolBatch(NATIF, ctx, rec, deps(), wm, prepared, {
      iteration: 0,
      cycle: new CycleGuard(),
    });
    expect(prises).toEqual([[7, "c1"]]);
    expect(wm.slice(1).map((m) => m["content"])).toEqual([
      '{"ok": true}\n\n<job_event id="j-00000001" label="t" trigger="exit" state="exited" exit_code="0">\n</job_event>',
      '{"ok": true}',
    ]);
    expect(rec.runToolHistory[1]).toBe(wm[1]);
    expect(evenements.filter((e) => e["type"] === "tool_result").map((e) => e["result"])).toEqual([
      '{"ok": true}',
      '{"ok": true}',
    ]);
  });

  it("trame desktop : propriétaire enregistré (attendu) avant l'événement annotation_frame", async () => {
    const ordre: string[] = [];
    const vision = {
      extractDesktopFrame: (nom: string) =>
        nom === "desktop_shot" ? { token: "tok12345", url: "/f/tok12345", session_id: "s", sig: "g" } : null,
      desktopFramePath: (tok: string) => `/absent/${tok}.png`,
      registerDesktopFrameOwner: async (tok: string, u: string) => {
        await new Promise((ok) => setTimeout(ok, 10));
        ordre.push(`proprietaire ${tok} ${u}`);
      },
      extractPwScreenshotUrl: () => null,
      extractPwVisionCapture: () => null,
      pwVerbOf: () => "",
      trackPwSessionOwnership: async () => undefined,
      getLastScreenshotB64: () => null,
      trackLastScreenshotForVision: async () => undefined,
      clearLastScreenshotFor: () => undefined,
      modelSupportsVision: async () => false,
    } satisfies PortVisionBureau;
    installerVisionBureau(vision);
    const ctx = contexte({
      userId: null,
      onEvent: (e) => void ordre.push(String(e["type"])),
      builtinHandlers: new Map<string, (a: Dict) => unknown>([["desktop_shot", () => '{"ok": true}']]),
    });
    const rec = new RunRecord();
    const wm: Dict[] = [];
    const prepared = await openNativeRound(ctx, rec, wm, {
      live: new LiveText(null),
      msg: {},
      toolCalls: [{ id: "c1", function: { name: "desktop_shot", arguments: "{}" } }],
      iterClean: "",
      iteration: 0,
    });
    await runToolBatch(NATIF, ctx, rec, deps(), wm, prepared, {
      iteration: 0,
      cycle: new CycleGuard(),
    });
    expect(ordre).toEqual(["tool_call", "proprietaire tok12345 alice", "annotation_frame", "tool_result"]);
  });

  it("captures du navigateur : _meta web_captures et vision (canal natif, modèle à vision) ; aucune sur le canal texte", async () => {
    const cfg = new Map([["pw_act", { command: "DEFAULT_LOCAL_PYTHON" }]]);
    const appel = { id: "c1", function: { name: "pw_act", arguments: "{}" } };
    const meta = async (champs: Partial<ChampsRun>): Promise<unknown> =>
      (
        await openNativeRound(contexte({ toolCfgMap: cfg, ...champs }), new RunRecord(), [], {
          live: new LiveText(null),
          msg: {},
          toolCalls: [appel],
          iterClean: "",
          iteration: 0,
        })
      )[0]!["meta"];
    expect(await meta({ webCaptures: true, modelHasVision: true })).toMatchObject({
      web_captures: "1",
      vision: "1",
    });
    const sans = (await meta({})) as Dict;
    expect([sans["web_captures"], sans["vision"]]).toEqual([undefined, undefined]);
    const texte = openTextRound(
      contexte({ toolCfgMap: cfg, webCaptures: true, modelHasVision: true }),
      new RunRecord(),
      [],
      { rawText: "", calls: [["pw_act", {}]], finish: "stop", iteration: 0 },
    )[0]!["meta"] as Dict;
    expect([texte["web_captures"], texte["vision"]]).toEqual(["1", undefined]);
  });

  it("vision : plus aucun rapatriement après chaque action ; à pw_page inspect, la seule capture de la vision, injectée ; capture explicite montrée, sans image pour le modèle", async () => {
    const dossier = mkdtempSync(path.join(tmpdir(), "elpis-pw-screens-"));
    vi.stubEnv("PW_SCREENS_DIR", dossier);
    writeFileSync(path.join(dossier, "vision_sessAAAA1111_4.jpg"), "jpeg");
    writeFileSync(path.join(dossier, "step_sessAAAA1111_3.jpg"), "jpeg");
    const suivies: string[] = [];
    let derniere: string | null = "data:image/jpeg;base64,perimee";
    installerVisionBureau({
      extractDesktopFrame: () => null,
      desktopFramePath: (tok) => tok,
      registerDesktopFrameOwner: () => undefined,
      extractPwScreenshotUrl: (n, a, r) => {
        const ss = extractPwScreenshotUrl(n, a, r, 1);
        return ss === null
          ? null
          : { url: String(ss["url"]), step: ss["step"], session_id: ss["session_id"] };
      },
      extractPwVisionCapture,
      pwVerbOf,
      trackPwSessionOwnership: async () => undefined,
      getLastScreenshotB64: () => derniere,
      trackLastScreenshotForVision: async (_cle, chemin) => {
        suivies.push(path.basename(chemin));
        derniere = "data:image/jpeg;base64,anBlZw==";
      },
      clearLastScreenshotFor: () => {
        derniere = null;
      },
      modelSupportsVision: async () => true,
    });
    const resultats: Record<string, string> = {
      pw_act: '{"ok": true, "screenshot_step": 3}',
      pw_page: '{"ok": true, "step": 4, "vision_screenshot": "vision_sessAAAA1111_4.jpg"}',
    };
    const evenements: Dict[] = [];
    const ctx = contexte({
      modelHasVision: true,
      onEvent: (e) => void evenements.push(e),
      builtinHandlers: new Map<string, (a: Dict) => unknown>(
        Object.keys(resultats).map((n) => [n, () => resultats[n]]),
      ),
    });
    const lot = async (nom: string, args: Dict): Promise<Dict[]> => {
      const wm: Dict[] = [];
      const rec = new RunRecord();
      const prepared = await openNativeRound(ctx, rec, wm, {
        live: new LiveText(null),
        msg: {},
        toolCalls: [{ id: `c-${nom}`, function: { name: nom, arguments: JSON.stringify(args) } }],
        iterClean: "",
        iteration: 0,
      });
      await runToolBatch(NATIF, ctx, rec, deps(), wm, prepared, {
        iteration: 0,
        cycle: new CycleGuard(),
      });
      return wm;
    };
    try {
      const apresAction = await lot("pw_act", {
        session_id: "sessAAAA1111",
        action: "click",
        target: "css=#a",
      });
      expect(suivies).toEqual([]);
      expect(apresAction.map((m) => m["role"])).toEqual(["assistant", "tool"]);
      const resultat = evenements.find((e) => e["type"] === "tool_result")!;
      expect(resultat["screenshot_url"]).toBe("/api/playwright/screenshot/step_sessAAAA1111_3.jpg?t=1000");
      const apresInspect = await lot("pw_page", { session_id: "sessAAAA1111", action: "inspect" });
      expect(suivies).toEqual(["vision_sessAAAA1111_4.jpg"]);
      const image = apresInspect[apresInspect.length - 1]!;
      expect(image["role"]).toBe("user");
      expect(JSON.stringify(image["content"])).toContain("data:image/jpeg;base64,anBlZw==");
      resultats["pw_page"] = '{"ok": true, "step": 5}';
      const sansCapture = await lot("pw_page", { session_id: "sessAAAA1111", action: "inspect" });
      expect(suivies).toEqual(["vision_sessAAAA1111_4.jpg"]);
      expect(sansCapture.map((m) => m["role"])).toEqual(["assistant", "tool"]);
      resultats["pw_page"] =
        '{"ok": true, "action": "screenshot", "screenshot": "shot_sessAAAA1111_6.png", "screenshot_url": "/api/playwright/screenshot/shot_sessAAAA1111_6.png"}';
      const explicite = await lot("pw_page", { session_id: "sessAAAA1111", action: "screenshot" });
      expect(explicite.map((m) => m["role"])).toEqual(["assistant", "tool"]);
      expect(suivies).toEqual(["vision_sessAAAA1111_4.jpg"]);
      expect(evenements.filter((e) => e["type"] === "tool_result").at(-1)).toMatchObject({
        screenshot_url: "/api/playwright/screenshot/shot_sessAAAA1111_6.png?t=1000",
        screenshot_step: 6,
        screenshot_session: "sessAAAA1111",
      });
    } finally {
      rmSync(dossier, { recursive: true, force: true });
    }
  });

  it("annulation avant le lot : instantané puis annulation", async () => {
    const evenements: Dict[] = [];
    const rec = new RunRecord();
    rec.runToolHistory.push({ role: "assistant", content: "x" });
    const ctx = contexte({ onEvent: (e) => void evenements.push(e), isCancelled: () => true });
    await expect(
      runToolBatch(TEXTE, ctx, rec, deps(), [], [], { iteration: 0, cycle: new CycleGuard() }),
    ).rejects.toThrow("User canceled");
    expect(evenements.map((e) => e["type"])).toEqual(["tool_history_partial"]);
  });

  it("relances bornées : appel illisible, outil inconnu, appel perdu dans le raisonnement", async () => {
    const ctx = contexte({ builtinHandlers: new Map([["lire", () => "ok"]]) });
    const live = new LiveText(null);
    const illisible = await classifyTextReply(ctx, live, '<tool_call>{"name": "lire", oops}</tool_call>', 1);
    const wm: Dict[] = [];
    const rec = new RunRecord();
    let [relance, n] = await relaunchUnparsedCall(rec, wm, illisible, {
      live,
      iterThinking: "",
      iteration: 1,
      malformedRetry: 0,
    });
    expect([relance, n]).toEqual([true, 1]);
    expect(String(wm[wm.length - 1]!["content"])).toContain("could not be parsed");
    live.parts.push('{"name": "inconnu", "arguments": {}}');
    const inconnu = await classifyTextReply(ctx, live, '{"name": "inconnu", "arguments": {}}', 2);
    expect([inconnu.rawText, inconnu.unknownNames, live.parts]).toEqual(["", ["inconnu"], []]);
    [relance, n] = await relaunchUnparsedCall(rec, wm, inconnu, {
      live,
      iterThinking: "",
      iteration: 2,
      malformedRetry: n,
    });
    expect([relance, n]).toEqual([true, 2]);
    const perdu = await classifyTextReply(ctx, live, "", 3);
    [relance, n] = await relaunchUnparsedCall(rec, wm, perdu, {
      live,
      iterThinking: "</parameter></function>",
      iteration: 3,
      malformedRetry: n,
    });
    expect([relance, n]).toEqual([false, 2]);
    [relance] = await relaunchUnparsedCall(rec, wm, perdu, {
      live,
      iterThinking: "</tool_call>",
      iteration: 3,
      malformedRetry: 0,
    });
    expect(relance).toBe(true);
  });

  it("coupes d'appels : relance compacte, sortie à la troisième (fenêtre pleine ou plafond)", async () => {
    const evenements: Dict[] = [];
    const ctx = contexte({ onEvent: (e) => void evenements.push(e) });
    const rec = new RunRecord();
    rec.ctxSize = 1000;
    const g = new TruncationGuard();
    const wm: Dict[] = [];
    const sorties: (string | null)[] = [];
    for (const pt of [100, 990, 100])
      sorties.push(
        await g.cut("natif", ctx, rec, wm, {
          usage: readReportedUsage({ prompt_tokens: pt, completion_tokens: 0 }),
          iterClean: "texte",
          iteration: 1,
        }),
      );
    expect(sorties).toEqual([null, null, "ctx_saturated"]);
    expect(evenements.map((e) => e["text"] ?? e["message"])).toEqual([
      "L'appel d'outil a été coupé (plafond de génération atteint) — nouvelle tentative avec un appel plus compact.",
      "L'appel d'outil a été coupé (fenêtre de contexte pleine) — nouvelle tentative avec un appel plus compact.",
      "L'appel d'outil a été coupé (plafond de génération atteint) — nouvelle tentative avec un appel plus compact.",
      "contexte saturé — arrêt des appels d'outils",
    ]);
    expect(wm.filter((m) => m["role"] === "assistant")).toHaveLength(3);
    expect(rec.runToolHistory).toHaveLength(3);
  });
});

describe("identity keys of object arguments", () => {
  it("the native round strips them from arguments that arrive as an object, keeping the others", async () => {
    const prepared = await openNativeRound(contexte(), new RunRecord(), [], {
      live: new LiveText(null),
      msg: {},
      toolCalls: [
        {
          id: "c1",
          type: "function",
          function: { name: "read_file", arguments: { path: "a", _username: "evil", _chat_id: "x" } },
        },
      ],
      iterClean: "",
      iteration: 1,
    });
    expect(prepared.map((p) => p.final_args)).toEqual([{ path: "a" }]);
  });
});

describe("a call written as text: an integer beyond 2^53 keeps its digits", () => {
  /** The arguments text stored with the round, the JSON the tool transport sends, and the correction message, for calls read from `text`. */
  function round(text: string): unknown[] {
    const working: Dict[] = [];
    const prepared = openTextRound(contexte(), new RunRecord(), working, {
      rawText: text,
      calls: extractToolCalls(text) ?? [],
      finish: "stop",
      iteration: 0,
    });
    const stored = (working[0]?.["tool_calls"] as Dict[]).map((c) => (c["function"] as Dict)["arguments"]);
    return prepared.map((p, i) => ({
      stored: stored[i],
      sent: stringifyExactInts(p.final_args),
      refused: isObject(p.args_error) ? (p.args_error as Dict)["message"] : (p.args_error ?? null),
    }));
  }

  it("GLM value, <tool_call> JSON and <function=…> parameter: the stored call and the tool get the digits as written", () => {
    expect([
      round("<tool_call>t <arg_key>id</arg_key><arg_value>12345678901234567890</arg_value></tool_call>"),
      round(
        '<tool_call>{"name": "t", "arguments": {"id": 12345678901234567890, "n": [9007199254740993]}}</tool_call>',
      ),
      round('{"name": "t", "arguments": "{\\"id\\": 12345678901234567890}"}'),
      round("<function=t><parameter=id>12345678901234567890</parameter></function>"),
    ]).toEqual([
      [{ stored: '{"id":12345678901234567890}', sent: '{"id":12345678901234567890}', refused: null }],
      [
        {
          stored: '{"id":12345678901234567890,"n":[9007199254740993]}',
          sent: '{"id":12345678901234567890,"n":[9007199254740993]}',
          refused: null,
        },
      ],
      [{ stored: '{"id":12345678901234567890}', sent: '{"id":12345678901234567890}', refused: null }],
      [{ stored: '{"id":"12345678901234567890"}', sent: '{"id":"12345678901234567890"}', refused: null }],
    ]);
  });

  // Changed (F4.2b): the refusal names the digits as written (it named the nearest double).
  it("a long integer standing for the arguments is refused as a number, never read as an object", () => {
    const refusal = "t: arguments: expected an object, got 12345678901234567890";
    expect([
      round('<tool_call>{"name": "t", "arguments": 12345678901234567890}</tool_call>'),
      round('<tool_call>{"name": "t", "arguments": "12345678901234567890"}</tool_call>'),
    ]).toEqual([
      [{ stored: "{}", sent: "{}", refused: refusal }],
      [{ stored: "{}", sent: "{}", refused: refusal }],
    ]);
  });

  it("a long integer standing for the tool name is an unknown name, written with its digits", async () => {
    const reply = await classifyTextReply(
      contexte(),
      new LiveText(null),
      '{"name": 12345678901234567890, "arguments": {}}',
      1,
    );
    expect([reply.calls, reply.unknownNames]).toEqual([null, ["12345678901234567890"]]);
  });
});
