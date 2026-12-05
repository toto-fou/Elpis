// SPDX-License-Identifier: MIT
/** apps/core/test/loop/reprise-raisonnement.test.ts — reprise d'un raisonnement ou d'une rédaction coupés : bornes, queues, décisions sous plusieurs plafonds (enregistrement). */
import "../moteur-environnement";

import { readFileSync } from "node:fs";

import { describe, expect, it, vi } from "vitest";

import type { Reglages } from "@elpis/config";

import { compareSummary } from "./aides";
import type { Summary } from "./aides";
import {
  MAX_RESUME_CONTENT_CHARS,
  MAX_RESUME_THINKING_CHARS,
  RESUME_AFTER_THINK_INSTRUCTION,
  RESUME_HEADROOM_TOKENS,
  RESUME_TRUNC_MARKER,
  THINK_PREFILL_OPEN,
  buildContentResumeTail,
  buildResumeTail,
  clipResumeThinking,
  shouldAutoResume,
  shouldAutoResumeContent,
} from "../../src/loop/reprise-raisonnement";

type Recipe = [string, number][] | null;

interface Recording {
  constants: Record<string, unknown>;
  clips: { recipe: Recipe; output: Summary }[];
  tails: { recipe: Recipe; native: boolean; output: Summary }[];
  prose_tails: { recipe: Recipe; output: Summary }[];
  axes: Record<string, unknown[]>;
  decisions: { limits: Record<string, number>; cases: [number[], unknown, unknown][] }[];
  long_prose: { recipe: Recipe; decision: [boolean, string] }[];
}

const V = JSON.parse(
  readFileSync(new URL("../vecteurs/boucle-raisonnement.json", import.meta.url), "utf-8"),
) as Recording;

function texte(r: Recipe): string | null {
  return r === null ? null : r.map(([motif, n]) => motif.repeat(n)).join("");
}

/** Module rechargé avec les plafonds du groupe (les constantes de reprise sont lues au chargement). */
async function avecPlafonds(limites: Record<string, number>) {
  vi.resetModules();
  const config = await import("@elpis/config");
  config.surchargerConfig(limites as Partial<Reglages>);
  return import("../../src/loop/reprise-raisonnement");
}

describe("constantes", () => {
  it("the constants and the default settings", async () => {
    const c = V.constants;
    expect(THINK_PREFILL_OPEN).toBe(c["THINK_PREFILL_OPEN"]);
    expect(RESUME_AFTER_THINK_INSTRUCTION).toBe(c["RESUME_AFTER_THINK_INSTRUCTION"]);
    expect(MAX_RESUME_THINKING_CHARS).toBe(c["MAX_RESUME_THINKING_CHARS"]);
    expect(RESUME_TRUNC_MARKER).toBe(c["RESUME_TRUNC_MARKER"]);
    expect(RESUME_HEADROOM_TOKENS).toBe(c["RESUME_HEADROOM_TOKENS"]);
    expect(MAX_RESUME_CONTENT_CHARS).toBe(c["MAX_RESUME_CONTENT_CHARS"]);
    const k = await import("../../src/llm/constantes");
    expect([k.LLAMA_THINK_RESUME_MAX, k.LLAMA_THINK_RESUME_TOTAL_TOKENS, k.LLAMA_CONTENT_RESUME_MAX]).toEqual(
      [c["LLAMA_THINK_RESUME_MAX"], c["LLAMA_THINK_RESUME_TOTAL_TOKENS"], c["LLAMA_CONTENT_RESUME_MAX"]],
    );
  });
});

describe("resume clips and tails (recording, UTF-16 units)", () => {
  it("clip_resume_thinking: suffix, marker, astral and combining characters", () => {
    expect(V.clips.length).toBeGreaterThanOrEqual(12);
    for (const b of V.clips)
      compareSummary(clipResumeThinking(texte(b.recipe)), b.output, JSON.stringify(b.recipe));
  });

  it("astral text: the kept suffix counts UTF-16 units and never starts inside a pair", () => {
    const t = "a" + "😀".repeat(MAX_RESUME_THINKING_CHARS / 2);
    expect(clipResumeThinking(t)).toBe(RESUME_TRUNC_MARKER + t.slice(1));
    const decale = "ab" + "😀".repeat(MAX_RESUME_THINKING_CHARS / 2);
    expect(clipResumeThinking(decale)).toBe(RESUME_TRUNC_MARKER + decale.slice(2));
  });

  it("build_resume_tail (native and fallback) and build_content_resume_tail", () => {
    for (const q of V.tails)
      compareSummary(
        buildResumeTail(texte(q.recipe), { native: q.native }),
        q.output,
        `${JSON.stringify(q.recipe)} native=${q.native}`,
      );
    for (const q of V.prose_tails)
      compareSummary(buildContentResumeTail(texte(q.recipe) ?? ""), q.output, JSON.stringify(q.recipe));
  });
});

describe("décisions de reprise sous chaque jeu de plafonds", () => {
  for (const g of V.decisions) {
    it(`limits ${JSON.stringify(g.limits)}: ${g.cases.length} cases`, async () => {
      const M = await avecPlafonds(g.limits);
      const axes = Object.values(V.axes);
      for (const [idx, thinkingDecision, proseDecision] of g.cases) {
        const [
          finish,
          content,
          thinking,
          hadToolCalls,
          partial,
          resumesDone,
          thinkTokensDone,
          ctxSize,
          windowTokens,
          nativeOk,
        ] = idx.map((i, a) => axes[a]?.[i]) as [
          string | null,
          string | null,
          string | null,
          boolean,
          boolean,
          number,
          number,
          number | null,
          number | null,
          boolean,
        ];
        const contexte = JSON.stringify(idx);
        expect(
          M.shouldAutoResume({
            finish,
            content,
            thinking,
            hadToolCalls,
            partial,
            resumesDone,
            thinkTokensDone,
            ctxSize,
            windowTokens: windowTokens ?? undefined,
          }),
          contexte,
        ).toEqual(thinkingDecision);
        expect(
          M.shouldAutoResumeContent({
            finish,
            content,
            hadToolCalls,
            nativeOk,
            resumesDone,
            ctxSize,
            windowTokens: windowTokens ?? undefined,
          }),
          contexte,
        ).toEqual(proseDecision);
      }
    });
  }

  it("prose de plus de 200 000 unités UTF-16 : refusée", () => {
    for (const p of V.long_prose) {
      const prose = texte(p.recipe) ?? "";
      expect(shouldAutoResumeContent({ finish: "length", content: prose, nativeOk: true })).toEqual(
        p.decision,
      );
    }
  });
});

describe("comportements des tests pytest", () => {
  it("clip : court inchangé, long = marqueur + suffixe de la longueur maximale", () => {
    expect(clipResumeThinking("abc")).toBe("abc");
    expect(clipResumeThinking("")).toBe("");
    const long = "x".repeat(MAX_RESUME_THINKING_CHARS + 500) + "FIN";
    const sortie = clipResumeThinking(long);
    expect(sortie.startsWith(RESUME_TRUNC_MARKER)).toBe(true);
    expect(sortie.endsWith("FIN")).toBe(true);
    expect(sortie.length).toBe(RESUME_TRUNC_MARKER.length + MAX_RESUME_THINKING_CHARS);
  });

  it("queue native : assistant terminal avec reasoning_content et drapeaux ; repli : réflexion close + consigne", () => {
    expect(buildResumeTail("raisonnement en cours", { native: true })).toEqual([
      [{ role: "assistant", content: "", reasoning_content: "raisonnement en cours" }],
      { continue_final_message: true, add_generation_prompt: false },
    ]);
    const [msgs, drapeaux] = buildResumeTail("raisonnement", { native: false });
    expect(drapeaux).toEqual({});
    expect(msgs[0]?.["content"]).toBe("<think>\nraisonnement\n</think>");
    expect(msgs[1]).toEqual({ role: "user", content: RESUME_AFTER_THINK_INSTRUCTION });
    expect(Object.keys(msgs[0] ?? {})).toEqual(["role", "content"]);
  });

  it("reprise du raisonnement : cas nominal, chaque garde, partiel de transport accepté", () => {
    const base = { finish: "length", content: "", thinking: "pensées…" };
    expect(shouldAutoResume(base)[0]).toBe(true);
    expect(shouldAutoResume({ ...base, finish: "stop" })).toEqual([false, "finish!=length"]);
    expect(shouldAutoResume({ ...base, content: "du texte visible" })[0]).toBe(false);
    expect(shouldAutoResume({ ...base, thinking: "   " })[0]).toBe(false);
    expect(shouldAutoResume({ ...base, hadToolCalls: true })[1]).toContain("tool_calls");
    const [ok, pourquoi] = shouldAutoResume({ ...base, partial: true });
    expect(ok).toBe(true);
    expect(pourquoi).toContain("coupure transport");
    expect(shouldAutoResume({ ...base, ctxSize: 10_000, windowTokens: 8_500 })[1]).toContain(
      "fenêtre d'inférence",
    );
    expect(shouldAutoResume({ ...base, ctxSize: 10_000, windowTokens: 5_500 })[0]).toBe(true);
    expect(
      shouldAutoResume({ ...base, ctxSize: 10_000, windowTokens: 6_000, thinkTokensDone: 3_500 })[0],
    ).toBe(true);
    expect(shouldAutoResume({ ...base, ctxSize: 4_096, windowTokens: 0, thinkTokensDone: 99_000 })[0]).toBe(
      true,
    );
  });

  it("plafonds : max 2, max 0 (désactivée), budget total de 1 000 tokens", async () => {
    const M = await avecPlafonds({ LLAMA_THINK_RESUME_MAX: 2, LLAMA_THINK_RESUME_TOTAL_TOKENS: 1000 });
    const base = { finish: "length", content: "", thinking: "pensées…" };
    expect(M.shouldAutoResume({ ...base, resumesDone: 2 })).toEqual([
      false,
      "plafond de reprises atteint (2/2)",
    ]);
    expect(M.shouldAutoResume({ ...base, resumesDone: 1 })[0]).toBe(true);
    expect(M.shouldAutoResume({ ...base, thinkTokensDone: 1000 })[1]).toContain("budget total");
    expect(M.shouldAutoResume({ ...base, thinkTokensDone: 999 })[0]).toBe(true);
    const Z = await avecPlafonds({ LLAMA_THINK_RESUME_MAX: 0 });
    expect(Z.shouldAutoResume(base)[1]).toContain("désactivée");
  });

  it("reprise de la prose : natif exigé, appels d'outil, fenêtre pleine, prose trop longue, plafond", () => {
    const base = { finish: "length", content: "Voici le début", nativeOk: true };
    expect(shouldAutoResumeContent({ ...base, nativeOk: false })[1]).toContain("natif");
    const [ok, pourquoi] = shouldAutoResumeContent(base);
    expect(ok).toBe(true);
    expect(pourquoi).toContain("1/");
    expect(shouldAutoResumeContent({ ...base, hadToolCalls: true })[1]).toContain("tool_calls");
    expect(shouldAutoResumeContent({ ...base, ctxSize: 8192, windowTokens: 8000 })[1]).toContain("fenêtre");
    expect(
      shouldAutoResumeContent({ ...base, content: "x".repeat(MAX_RESUME_CONTENT_CHARS + 1) })[1],
    ).toContain("trop longue");
    expect(shouldAutoResumeContent({ ...base, resumesDone: 4 })[0]).toBe(false);
    expect(buildContentResumeTail("début de réponse")).toEqual([
      [{ role: "assistant", content: "début de réponse" }],
      { continue_final_message: true, add_generation_prompt: false },
    ]);
  });
});
