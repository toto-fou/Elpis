// SPDX-License-Identifier: MIT
/** apps/core/test/loop/dispatch-outils.test.ts — appels d'outils : préparation des lots et enrichissements (vecteurs Python), exécution série/parallèle, annulation, post-traitement. */
import "../moteur-environnement";

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { estDict, parseStoredJson, pyJsonDumps, stringifyExactInts } from "@elpis/common";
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
  desktopEventExtra,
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
import { installerJobsBoucle, installerTokenHex, installerVisionBureau } from "../../src/loop/ports";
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
import { lireVecteurs, nativeJsonSpelling } from "../vecteurs-moteur";

const V = lireVecteurs<{
  fichiers: [unknown, Dict[]][];
  ecritures: [string, unknown, unknown, Dict][];
  desktop: [string, string, boolean, Dict | null][];
  signatures: [string, unknown, string, string][];
  cycles: [string[], boolean[], string[]][];
  coupes: [unknown, unknown, boolean | null][];
  statuts: [Dict, string, string, string, number | null][];
  metas: [boolean, number | null, unknown, boolean, string | number, Dict | null][];
  locaux: [Dict, boolean][];
  rounds: { brut: unknown; prepared: string | null; erreur: string | null; texte: string }[];
}>("boucle-dispatch");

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
    slot: null,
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

describe("fonctions pures du dispatch (vecteurs Python)", () => {
  it("fichiers modifiés et champs d'écriture du tool_result", () => {
    for (const [r, attendu] of V.fichiers) expect(changedFilesOf(r)).toStrictEqual(attendu);
    // Retired: arguments that are no object (the loop holds decoded objects).
    // Retired too: a dry run written with surrounding spaces, as a number other than 0 and 1, or as a list or object (the tool reads the flag as `boolean()` does: not trimmed).
    const readsAsTool = (a: unknown): boolean => {
      const d = isObject(a) ? (a as Dict)["dry_run"] : undefined;
      if (typeof d === "string") return d === d.trim();
      if (typeof d === "number") return d === 0 || d === 1;
      return d === undefined || d === null || typeof d === "boolean";
    };
    for (const [outil, args, r, attendu] of V.ecritures.filter(([, a]) => isObject(a) && readsAsTool(a)))
      expect(
        writeEventExtra(outil, args as Dict, r === null ? null : pyJsonDumps(r)),
        `${outil} ${JSON.stringify(args)}`,
      ).toStrictEqual(attendu);
  });

  it("extras desktop, signatures et cycles d'action", () => {
    // Retired: a signature that is not text (the desktop sends text).
    const sigIsText = (r: unknown): boolean => {
      try {
        const j: unknown = JSON.parse(String(r));
        return !(typeof j === "object" && j !== null && "sig" in j && j.sig && typeof j.sig !== "string");
      } catch (e) {
        if (!(e instanceof SyntaxError)) throw e;
        return true;
      }
    };
    for (const [o, r, w, attendu] of V.desktop.filter(([, r]) => sigIsText(r)))
      expect(desktopEventExtra(o, r, w)).toStrictEqual(attendu);
    // Retired: a value that is a boolean, a list or an object (the signature only compares; it no longer spells values as Python does).
    const plain = (a: unknown): boolean =>
      isObject(a) &&
      Object.values(a as Dict).every((v) => v === null || typeof v === "string" || typeof v === "number");
    for (const [o, a, f, attendu] of V.signatures.filter(([, a]) => plain(a)))
      expect(actionCycleSignature(o, a as Dict, f)).toBe(attendu);
    for (const [suite, detections, reste] of V.cycles) {
      const buf: string[] = [];
      expect(suite.map((s) => detectActionCycle(buf, s))).toEqual(detections);
      expect(buf).toEqual(reste);
    }
  });

  it("coupe length : fenêtre pleine ou plafond ; statut d'appel et code de sortie", () => {
    // Retired: a window size written as text (the loop always holds a number).
    for (const [u, c, attendu] of V.coupes.filter(([, c]) => typeof c !== "string"))
      expect(lengthCutIsCtxFull(readReportedUsage(u), c as number | null)).toBe(attendu);
    for (const [p, r, s, statut, rc] of V.statuts) {
      expect(callStatus(p, r, s)).toBe(statut);
      // Retired: a return code written `2.0` was a float for Python (no code); read natively it is the code 2.
      expect(exitCode(r)).toBe(r === '{"returncode": 2.0}' ? 2 : rc);
    }
  });

  it("meta d'appel et outil local", () => {
    for (const [isLocal, userId, chatId, liveShell, callId, attendu] of V.metas) {
      // Retired: a call id that is a number, a chat id that is not text.
      if (typeof callId !== "string" || (chatId !== null && typeof chatId !== "string")) continue;
      expect(
        buildCallMeta({ isLocal, username: "alice", chatId, liveShell, callId, runLogTok: "tok", userId }),
      ).toStrictEqual(attendu);
    }
    for (const [cfg, attendu] of V.locaux) expect(isLocalTool(new Map([["t", cfg]]), "t")).toBe(attendu);
  });

  it("préparation des lots natif (arguments, erreurs exactes) et texte (ids legacy, appels synthétiques)", async () => {
    // Retired: the recorded parse error is Python's json.loads message; the native one is checked for the refusal around it.
    // Retired: a float `1.0` in arguments that also hold 1e400 (no JSON once written: compared as text) is the number 1 natively.
    const nativeFloat = (raw: unknown, text: string | null): string | null =>
      raw === '{"f": 1.0, "g": 1e400}' && text !== null ? text.replace('"f": 1.0', '"f": 1') : text;
    const sameRefusal = (text: unknown): unknown =>
      typeof text === "string"
        ? text.replace(
            /invalid JSON arguments for 't'(?: \((?:[^()]|\([^()]*\))*\)|: not valid JSON(?: at position \d+)?) — tool NOT executed/gu,
            "invalid JSON arguments for 't' (<parse error>) — tool NOT executed",
          )
        : text;
    /** The value argument text decodes to when it is JSON that is no object (an array, a number, text or a boolean), else `undefined`. */
    const nonObjectText = (raw: unknown): unknown => {
      if (typeof raw !== "string") return undefined;
      try {
        const v: unknown = JSON.parse(raw);
        return v !== null && (typeof v !== "object" || Array.isArray(v)) ? v : undefined;
      } catch (e) {
        if (!(e instanceof SyntaxError)) throw e;
        return undefined;
      }
    };
    const correction = (v: unknown): Dict => ({
      ok: false,
      error: "invalid_argument",
      message: `t: arguments: expected an object, got ${JSON.stringify(v)}`,
      fix: "Call t again with these arguments corrected.",
    });
    for (const r of V.rounds) {
      // Changed rows: such text, and on the text channel a decoded value that is no object, get the correction instead of running with no argument.
      const native = nonObjectText(r.brut);
      const text =
        native ?? (typeof r.brut !== "string" && r.brut !== null && !estDict(r.brut) ? r.brut : undefined);
      installerTokenHex(compteurHex());
      const ctx = contexte({ toolCfgMap: new Map([["t", { command: "DEFAULT_LOCAL_PYTHON" }]]) });
      const appels = [
        { id: "", function: { name: "t", arguments: r.brut } },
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
      // Retired on the native channel: arguments that are neither text nor an object (the engines' replies cannot carry them).
      const carried = r.brut === null || typeof r.brut === "string" || estDict(r.brut);
      // Changed: arguments text holding a bare NaN or Infinity is no JSON: the call is refused, not run.
      if (typeof r.brut === "string" && /\b(?:NaN|Infinity)\b/u.test(r.brut)) {
        const first = prep[0] as Dict;
        expect([first["final_args"], sameRefusal(first["args_error"])], r.brut).toEqual([
          {},
          "invalid JSON arguments for 't' (<parse error>) — tool NOT executed; resend a valid JSON object (double quotes, no trailing comma)",
        ]);
      } else if (carried && native === undefined)
        expect(sameRefusal(nativeJsonSpelling(pyJsonDumps(prep))), JSON.stringify(r.brut)).toBe(
          sameRefusal(nativeJsonSpelling(nativeFloat(r.brut, r.prepared))),
        );
      else if (carried) {
        const want = JSON.parse(r.prepared ?? "[]") as Dict[];
        want[0]!["args_error"] = correction(native);
        expect(JSON.parse(pyJsonDumps(prep)), JSON.stringify(r.brut)).toStrictEqual(want);
      }
      const wm: Dict[] = [{ role: "assistant", tool_calls: [{ id: "legacy_4_0" }, { id: null }, "x"] }];
      const prep2 = openTextRound(contexte(), new RunRecord(), wm, {
        rawText: "<tool_call>x</tool_call> texte",
        calls: [
          ["t", r.brut],
          ["u", { _chat_id: 1 }],
        ],
        finish: "stop",
        iteration: 4,
      });
      const seen = decodedArguments(
        JSON.parse(stringifyExactInts({ prepared: prep2, message: wm[wm.length - 1] })),
      );
      // Changed (M1): the text channel reads arguments with JSON.parse (NaN and Infinity as null) and writes them with JSON.stringify, so the recorded round compares on values.
      const recorded = decodedArguments(parseStoredJson(r.texte));
      if (text === undefined) expect(seen, JSON.stringify(r.brut)).toStrictEqual(recorded);
      else if (estDict(recorded) && Array.isArray(recorded["prepared"]) && estDict(recorded["prepared"][0])) {
        recorded["prepared"][0]["args_error"] = correction(text);
        expect(seen, JSON.stringify(r.brut)).toStrictEqual(recorded);
      } else throw new Error(`recorded text round without a prepared call: ${r.texte}`);
    }
  });
});

/** A value whose `arguments` texts are read like an engine reply (a bare NaN or Infinity is null), then carried as JSON carries them. */
function decodedArguments(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(decodedArguments);
  if (!estDict(v)) return v;
  return Object.fromEntries(
    Object.entries(v).map(([k, x]) => [
      k,
      k === "arguments" && typeof x === "string"
        ? JSON.parse(JSON.stringify(parseStoredJson(x)))
        : decodedArguments(x),
    ]),
  );
}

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
    // Changed: a lone surrogate counts the three bytes Node writes for it (U+FFFD), not Python's « ? ».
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
          return pyJsonDumps({ ok: true, todos: [{ t: 1 }], remaining: 1, checklist: "[ ] 1" });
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
    expect(evenements).toEqual([{ type: "todo_updated", todos: [{ t: 1 }], remaining: 1 }]);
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
    expect(vus).toEqual([
      ["tool_log", "a", "a"],
      ["tool_log", "b", "b"],
      ["tool_progress", "a", "a"],
      ["tool_progress", "b", "b"],
    ]);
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
    ).rejects.toThrow("User cancelled");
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
    ).rejects.toThrow("User cancelled");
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
        ["echo", (a) => pyJsonDumps({ ok: true, echo: a })],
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
      ["tool_result", "c1"],
      ["tool_result", "c2"],
    ]);
    expect(evenements[2]!["result"]).toBe('{"ok": true, "echo": {"x": 1}}');
    expect(wm.map((m) => m["role"])).toEqual(["assistant", "tool", "tool"]);
    expect(rec.runToolHistory).toHaveLength(3);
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
    ).rejects.toThrow("User cancelled");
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
    const sorties: boolean[] = [];
    for (const pt of [100, 990, 100])
      sorties.push(
        await g.cut("natif", ctx, rec, wm, {
          usage: readReportedUsage({ prompt_tokens: pt, completion_tokens: 0 }),
          iterClean: "texte",
          iteration: 1,
        }),
      );
    expect(sorties).toEqual([false, false, true]);
    expect(g.stop).toBe("ctx_saturated");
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
