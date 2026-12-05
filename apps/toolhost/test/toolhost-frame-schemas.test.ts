// SPDX-License-Identifier: MIT
/** apps/toolhost/test/toolhost-frame-schemas.test.ts — the readers of the terminal page's control frames and of the Office worker's frames and callbacks: the forms their producers write, what is refused, keys the consumers use kept, relayed values passed as decoded, and arbitrary content that never throws nor changes. */
import { describe, expect, it } from "vitest";

import { CALLBACKS, parseCallback, parseWorkerFrame } from "../src/mcp/office/worker-frame-schema";
import { lireTaille, parseControlFrame } from "../src/terminal/control-frame-schema";
import { arbitraryValue, seeded } from "./seeded";

describe("terminal control frames", () => {
  it("the frames the page sends, and `type` for `op` when `op` is absent, null or empty", () => {
    expect(parseControlFrame({ op: "resize", rows: 24, cols: 80 })).toEqual({
      op: "resize",
      rows: 24,
      cols: 80,
    });
    expect(parseControlFrame({ op: "ping" })).toEqual({ op: "ping" });
    expect(parseControlFrame({ type: "ping" })).toEqual({ op: "ping" });
    expect(parseControlFrame({ op: null, type: "resize", rows: 4 })).toEqual({ op: "resize", rows: 4 });
    expect(parseControlFrame({ op: "", type: "ping" })).toEqual({ op: "ping" });
    expect(parseControlFrame({ op: "ping", type: "resize" })).toEqual({ op: "ping" });
  });

  it("a verb that is not text, an unknown verb or a size that is not an integer: no frame", () => {
    for (const frame of [
      { op: 0, type: "ping" },
      { op: [], type: "ping" },
      { op: false, type: "ping" },
      { op: "PING" },
      {},
      { op: "resize", rows: "12", cols: 3 },
      { op: "resize", rows: 1.9, cols: 3 },
      { op: "resize", rows: true, cols: 3 },
      { op: "resize", rows: null, cols: 3 },
      { op: "resize", rows: 1e300, cols: 3 },
    ])
      expect(parseControlFrame(frame), JSON.stringify(frame)).toBeNull();
  });

  it("the size asked for: at least 1 each, 24 × 80 when absent", () => {
    expect(lireTaille({})).toEqual([24, 80]);
    expect(lireTaille({ rows: 0, cols: -3 })).toEqual([1, 1]);
    expect(lireTaille({ rows: 30 })).toEqual([30, 80]);
  });
});

describe("Office worker frames", () => {
  it("the four kinds the worker writes; the result and the callback arguments are relayed as decoded", () => {
    const valeur = { ok: true, ratio: { decoded: 1 } };
    const args = { chemin: "a.docx", max_octets: 5 };
    expect(parseWorkerFrame({ type: "pret", version: 1, outils: ["docx_read"] })).toEqual({
      type: "pret",
      version: 1,
    });
    const resultat = parseWorkerFrame({ type: "resultat", id: 3, valeur });
    expect(resultat?.type === "resultat" && resultat.valeur).toBe(valeur);
    expect(parseWorkerFrame({ type: "echec", id: 3, message: "KeyError: 'x'" })).toEqual({
      type: "echec",
      id: 3,
      message: "KeyError: 'x'",
    });
    const rappel = parseWorkerFrame({ type: "rappel", id: 3, rid: 1, op: "lire", args });
    expect(rappel).toEqual({ type: "rappel", id: 3, rid: 1, op: "lire", args });
    expect(rappel?.type === "rappel" && rappel.args).toBe(args);
  });

  it("a frame of another kind, without its number or with a message that is not text: none", () => {
    for (const frame of [
      { type: "autre", id: 1 },
      { type: "resultat", valeur: {} },
      { type: "resultat", id: "1", valeur: {} },
      { type: "echec", id: 1, message: 5 },
      { type: "rappel", id: 1, op: "lire", args: {} },
    ])
      expect(parseWorkerFrame(frame), JSON.stringify(frame)).toBeNull();
  });

  it("the arguments of each callback as the worker writes them (services/office/elpis_office/canal.py)", () => {
    const options = [{ series: [{ data: [{ decoded: 1 }] }] }];
    const rows: [string, Record<string, unknown>][] = [
      ["lire", { chemin: "a.docx", max_octets: 52428800 }],
      ["lister", { chemin: "images" }],
      ["ecrire", { chemin: "a.docx", attendu: null }],
      ["ecrire", { chemin: "a.docx", attendu: "ab12" }],
      ["graphique", { id: "abc" }],
      ["convertir", { ext: ".docx", fmt: "pdf" }],
      ["svg_png", { svgs: ["<svg/>"] }],
      ["echarts_svg", { options }],
    ];
    for (const [op, args] of rows) expect(parseCallback(op, args), op).toEqual({ op, args });
    const charts = parseCallback("echarts_svg", { options });
    expect(charts?.op === "echarts_svg" && charts.args.options[0]).toBe(options[0]);
    expect([...CALLBACKS].sort()).toEqual([...new Set(rows.map(([op]) => op))].sort());
  });

  it("arguments that do not read: none", () => {
    for (const [op, args] of [
      ["lire", { chemin: "a.docx" }],
      ["lire", { chemin: "a.docx", max_octets: 10.5 }],
      ["lire", { chemin: "a.docx", max_octets: "10" }],
      ["lire", { chemin: null, max_octets: 10 }],
      ["ecrire", { chemin: "a.docx" }],
      ["graphique", { id: 5 }],
      ["convertir", { ext: ".txt" }],
      ["svg_png", { svgs: "<svg/>" }],
      ["svg_png", { svgs: [5] }],
      ["echarts_svg", { options: "x" }],
      ["lister", null],
      ["inconnu", {}],
    ] as const)
      expect(parseCallback(op, args), `${op} ${JSON.stringify(args)}`).toBeNull();
  });
});

describe("proof", () => {
  it("arbitrary content never throws and is never modified", () => {
    const random = seeded(3021);
    const ops = [...CALLBACKS, "x"];
    for (let i = 0; i < 10_000; i++) {
      const value = arbitraryValue(random);
      const before = JSON.stringify(value);
      const objet = typeof value === "object" && value !== null && !Array.isArray(value);
      if (objet) {
        parseControlFrame(value as Record<string, unknown>);
        parseWorkerFrame(value as Record<string, unknown>);
      }
      parseCallback(ops[i % ops.length] as string, value);
      expect(JSON.stringify(value)).toBe(before);
    }
  });
});
