// SPDX-License-Identifier: MIT
/** apps/core/test/loop/error-outcomes.test.ts — what the loop shows and stores for errors that are not an LLM failure, and what its JSON-read predicates accept. */
import "../moteur-environnement";

import { ErreurPython, JSONDecodeError, jsonLoads } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { describe, expect, it, vi } from "vitest";

import { llamaChatWithToolsStream } from "../../src/loop/flux-llm";
import { isJsonReadError } from "../../src/loop/json-errors";
import { parseGlmToolBlock, recoverToolCallsFromReasoning } from "../../src/loop/analyse-appels";
import type { FluxFn } from "../../src/loop/run";
import type * as Tokens from "../../src/context/tokens";
import type * as Categories from "../../src/tools/categories";
import type * as Config from "@elpis/config";
import type * as Constantes from "../../src/llm/constantes";
import type * as Capacites from "../../src/llm/providers/llama-capacites";
import type * as OpenaiCompat from "../../src/llm/providers/openai-compat";
import type * as Modeles from "../../src/llm/modeles";
import type * as Parametres from "../../src/llm/parametres";
import type * as Sante from "../../src/llm/sante";
import type * as LlamaHttp from "../../src/llm/llama-http";
import { lireGolden, normaliser, rejouer } from "./harnais-boucle";
import type { EtatHarnais } from "./harnais-boucle";

const etat = vi.hoisted(() => ({
  client: null as unknown,
  ctx: 0,
  ratioGele: false,
  comptageFactice: false,
  categories: null as Record<string, string> | null,
}));

vi.mock("../../src/llm/sante", async (orig) => ({
  ...(await orig<typeof Sante>()),
  verifyLlmAvailability: async () => undefined,
}));
vi.mock("../../src/llm/modeles", async (orig) => ({
  ...(await orig<typeof Modeles>()),
  getModelContextSize: async () => etat.ctx,
}));
vi.mock("../../src/llm/parametres", async (orig) => ({
  ...(await orig<typeof Parametres>()),
  resolveSampling: async () => ({}),
}));
vi.mock("../../src/llm/constantes", async (orig) => ({
  ...(await orig<typeof Constantes>()),
  resolveSlotIdAsync: async () => -1,
}));
vi.mock("../../src/llm/providers/llama-capacites", async (orig) => {
  const reel = await orig<typeof Capacites>();
  return { ...reel, engineCaps: async () => reel.UNKNOWN };
});
vi.mock("../../src/llm/llama-http", async (orig) => ({
  ...(await orig<typeof LlamaHttp>()),
  llamaPost: async () => ({ _status: 0, error: "unavailable (test)", error_type: "ConnectError" }),
}));
vi.mock("../../src/llm/providers/openai-compat", async (orig) => {
  const reel = await orig<typeof OpenaiCompat>();
  return {
    ...reel,
    endpoint: (t: Parameters<typeof reel.endpoint>[0]) => [
      etat.client,
      reel.chatCompletionsUrl(t),
      reel.headers(t),
    ],
  };
});
vi.mock("../../src/context/tokens", async (orig) => {
  const reel = await orig<typeof Tokens>();
  return {
    ...reel,
    noteRealUsage: (...a: Parameters<typeof reel.noteRealUsage>) =>
      etat.ratioGele ? undefined : reel.noteRealUsage(...a),
  };
});
vi.mock("../../src/tools/categories", async (orig) => {
  const reel = await orig<typeof Categories>();
  return {
    ...reel,
    categorize: (n: string | null | undefined) =>
      etat.categories ? (etat.categories[n ?? ""] ?? "other") : reel.categorize(n),
  };
});
vi.mock("@elpis/config", async (orig) => ({
  ...(await orig<typeof Config>()),
  reloadCompressionConfigFromDisk: () => false,
}));

/** The recorded fatal-error scenario with its engine failure replaced by `stream`. */
async function replayWith(stream: FluxFn): Promise<Dict> {
  const { entrees } = lireGolden("boucle_erreur_fatale");
  const sansPanne = { ...(structuredClone(entrees) as Dict), pannes: [] };
  return normaliser(await rejouer(sansPanne, etat as EtatHarnais, stream)) as Dict;
}

const errorEvent = (out: Dict): Dict =>
  (out["evenements"] as Dict[]).find((e) => e["type"] === "error") ?? {};

describe("the detail under a failed answer when the engine call throws something that is not an LLM failure", () => {
  it.each([
    ["a plain Error", () => new Error("boom"), "RuntimeError: boom"],
    ["a TypeError", () => new TypeError("fetch failed"), "TypeError: fetch failed"],
    ["a RangeError", () => new RangeError("bad range"), "RangeError: bad range"],
    ["a named error", () => Object.assign(new Error("slow"), { name: "TimeoutError" }), "TimeoutError: slow"],
    ["a Python-shaped error", () => new ErreurPython("ValueError", "bad value"), "ValueError: bad value"],
    ["a 400-character message", () => new Error("x".repeat(400)), `RuntimeError: ${"x".repeat(300)}`],
  ])("%s: the error event carries `<name>: <message>` and kind unknown", async (_n, make, detail) => {
    const out = await replayWith(async () => {
      throw make();
    });
    const ev = errorEvent(out);
    expect([ev["detail"], ev["kind"]]).toEqual([detail, "unknown"]);
    expect((out["metrics"] as Dict)["ended_with_error"]).toBe(true);
  });

  it("a thrown string has no name: its type is shown", async () => {
    const out = await replayWith(async () => {
      throw "plain text";
    });
    expect(errorEvent(out)["detail"]).toBe("string: plain text");
  });
});

describe("a tool call written in the reasoning with an object as name", () => {
  const BLOC = (nom: string): string => `<tool_call>{"name": ${nom}, "arguments": {}}</tool_call>`;
  const connus = new Set(["zeta_echo"]);

  it("a list or an object as name raises a TypeError of the Python-shaped class when names are known", () => {
    for (const [nom, genre] of [
      ['["zeta_echo"]', "list"],
      ['{"a": 1}', "dict"],
    ] as const) {
      let levee: unknown;
      try {
        recoverToolCallsFromReasoning(BLOC(nom), connus);
      } catch (e) {
        levee = e;
      }
      expect(levee, nom).toBeInstanceOf(ErreurPython);
      expect([(levee as ErreurPython).type, (levee as ErreurPython).message], nom).toEqual([
        "TypeError",
        `unhashable type: '${genre}'`,
      ]);
    }
  });

  it("without known names the same text is recovered as a call", () => {
    expect(recoverToolCallsFromReasoning(BLOC('["zeta_echo"]'))).toHaveLength(1);
  });

  it("a text name that is not known is dropped, a known one is kept", () => {
    expect(recoverToolCallsFromReasoning(BLOC('"autre"'), connus)).toEqual([]);
    expect(recoverToolCallsFromReasoning(BLOC('"zeta_echo"'), connus)).toHaveLength(1);
  });

  it("in a whole turn the error is taken for an engine cut: no error event, nine iterations, an empty answer", async () => {
    const { entrees } = lireGolden("boucle_erreur_fatale");
    const sse = [
      `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: BLOC('["zeta_echo"]') } }] })}`,
      `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5 } })}`,
      "data: [DONE]",
    ];
    const out = normaliser(
      await rejouer(
        { ...(structuredClone(entrees) as Dict), pannes: [], appels: [sse] },
        etat as EtatHarnais,
        llamaChatWithToolsStream,
      ),
    ) as Dict;
    const types = (out["evenements"] as Dict[]).map((e) => e["type"]);
    expect(types).not.toContain("error");
    expect(types.filter((t) => t === "iteration")).toHaveLength(9);
    expect(out["final"]).toBe("");
    expect((out["metrics"] as Dict)["truncated"]).toBe(true);
  });
});

describe("the JSON read errors the loop treats as expected", () => {
  const digits = "9".repeat(4301);

  it("isJsonReadError accepts the JSON error, the digit-limit error and nothing else of the Python-shaped family", () => {
    expect(isJsonReadError(new JSONDecodeError("Extra data"))).toBe(true);
    expect(isJsonReadError(new ErreurPython("ValueError", "x"))).toBe(true);
    for (const type of ["TypeError", "OverflowError", "AttributeError", "IndexError"] as const)
      expect(isJsonReadError(new ErreurPython(type, "x")), type).toBe(false);
    expect(isJsonReadError(new Error("x"))).toBe(false);
  });

  it("the one real thrower of the ValueError class in a JSON read is an integer of more than 4300 digits", () => {
    let levee: unknown;
    try {
      jsonLoads(digits);
    } catch (e) {
      levee = e;
    }
    expect(levee).toBeInstanceOf(ErreurPython);
    expect([(levee as ErreurPython).type, (levee as ErreurPython).message]).toEqual([
      "ValueError",
      "Exceeds the limit (4300 digits) for integer string conversion",
    ]);
    expect(jsonLoads("9".repeat(4300))).toBe(BigInt("9".repeat(4300)));
  });

  it("a GLM argument value that is such an integer stays the text it was written as", () => {
    const bloc = `lire <arg_key>n</arg_key><arg_value>${digits}</arg_value>`;
    expect(parseGlmToolBlock(bloc)).toEqual(["lire", { n: digits }]);
  });
});
