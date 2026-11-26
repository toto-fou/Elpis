// SPDX-License-Identifier: MIT
/** apps/toolhost/test/shell-unites.test.ts — shell limits count UTF-16 units and never split a surrogate pair at a cut. */
import type { Dict } from "@elpis/common";
import type { ContexteAppel } from "@elpis/mcp-tools";
import { describe, expect, it } from "vitest";

import { environnementJob } from "../src/mcp/shell/jobs/outil";
import { clipMarked, encoderStdin } from "../src/mcp/shell/outil";
import { FluxShell, formatResult, reglagesPont } from "../src/mcp/shell/pont";

function ctx(appels: unknown[]): ContexteAppel {
  const rien = async (): Promise<void> => undefined;
  return {
    nomOutil: "execute_shell",
    meta: {},
    famille: "shell",
    signal: new AbortController().signal,
    log: async (message: string, o: { extra?: unknown } = {}) => void appels.push([message, o.extra]),
    debug: rien,
    info: rien,
    warning: rien,
    error: rien,
    reportProgress: rien,
  } as unknown as ContexteAppel;
}

async function diffuse(plafond: number, morceaux: string[]): Promise<{ texte: string; coupe: unknown }> {
  const avant = reglagesPont.fluxPlafond;
  reglagesPont.fluxPlafond = plafond;
  try {
    const appels: unknown[] = [];
    const f = new FluxShell(ctx(appels));
    for (const m of morceaux) f.ajouter("stdout", Buffer.from(m));
    await f.fermer({ returncode: 0, durationMs: 1, timedOut: false });
    const charges = appels.map((a) => (a as [string, Dict])[1]);
    return {
      texte: charges.map((c) => (typeof c["chunk"] === "string" ? c["chunk"] : "")).join(""),
      coupe: charges.find((c) => c["done"] === true)?.["live_truncated"],
    };
  } finally {
    reglagesPont.fluxPlafond = avant;
  }
}

describe("shell : coupes en unités UTF-16", () => {
  it("clipMarked ne coupe pas une paire et compte les unités retirées", () => {
    expect(clipMarked("ab😀cd", 3)).toBe("ab… [+4 chars omitted]");
  });

  it("formatResult garde une queue sans demi-paire", () => {
    const r = {
      stdout: Buffer.from("ab😀cd"),
      stderr: Buffer.alloc(0),
      returncode: 0,
      timed_out: false,
      duration_s: 1,
      executor_tag: "x",
    };
    const sortie = formatResult(r, "c", 3, "/work");
    expect(sortie["stdout"]).toBe("...[TRUNCATED — 4 chars omitted, showing the tail]\ncd");
    expect(sortie["truncated"]).toBe(true);
  });

  it("flux en direct : la paire à la coupe est retirée et plus rien n'est collé derrière", async () => {
    const r = await diffuse(5, ["abcd😀", "xyz"]);
    expect(r).toEqual({ texte: "abcd", coupe: true });
  });

  it("flux en direct : un morceau réduit à rien par la coupe n'émet rien", async () => {
    expect(await diffuse(1, ["😀", "x"])).toEqual({ texte: "", coupe: true });
  });

  it("env d'un job : 4000 unités passent, 4001 sont refusées (une émoji vaut deux)", () => {
    expect(() => environnementJob({ A: "😀".repeat(2000) })).not.toThrow();
    expect(() => environnementJob({ A: "x".repeat(4000) })).not.toThrow();
    expect(() => environnementJob({ A: "x".repeat(4001) })).toThrow();
    expect(() => environnementJob({ A: "😀".repeat(2001) })).toThrow();
  });

  it("encoderStdin refuse une demi-paire isolée avec son indice", () => {
    expect(() => encoderStdin("ab\ud800c")).toThrow("lone surrogate at index 2");
    expect(encoderStdin("a😀").length).toBe(5);
  });
});
