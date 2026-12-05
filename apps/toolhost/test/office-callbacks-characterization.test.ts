// SPDX-License-Identifier: MIT
/** apps/toolhost/test/office-callbacks-characterization.test.ts — the arguments of the Office worker's callbacks, form by form: what `lire`, `graphique`, `convertir`, `svg_png` and `echarts_svg` do with each value the worker could send. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import type { Dict } from "@elpis/common";
import { Journal } from "@elpis/http";
import { afterAll, describe, expect, it } from "vitest";

import type { Espace } from "../src/mcp/espace";
import { creerRappels } from "../src/mcp/office/rappels";
import type { DepsRappels } from "../src/mcp/office/rappels";
import { RefusRappel } from "../src/mcp/office/worker";

const charts = mkdtempSync(path.join(tmpdir(), "elpis-office-callbacks-"));
mkdirSync(path.join(charts, "alice"));
writeFileSync(path.join(charts, "alice", "abc.json"), '{"title": {"text": "t"}, "x": 1.0}');
writeFileSync(path.join(charts, "alice", "5.json"), '{"n": 5}');

afterAll(() => rmSync(charts, { recursive: true, force: true }));

/** The callbacks of alice over a sandbox holding `a.txt` (`size` as the agent reports it) and a folder `d`. */
function callbacks(size: unknown = 5) {
  const converted: Dict[] = [];
  const rendered: unknown[] = [];
  const espace = {
    racine: "/sandbox/alice",
    stat: (rel: string) =>
      Promise.resolve(
        rel === "a.txt"
          ? { kind: "file", size }
          : rel === "d" || rel === ""
            ? { kind: "dir" }
            : { kind: "missing" },
      ),
    lire: (_rel: string, o: { maxBytes: number }) =>
      Promise.resolve({ data: Buffer.from("hello").subarray(0, o.maxBytes) }),
  } as unknown as Espace;
  const deps = {
    espace: () => Promise.resolve(espace),
    userId: () => Promise.resolve(3),
    convertir: (o: Dict) => {
      converted.push(o);
      return Promise.resolve({ "source.docx": Buffer.from("pdf"), "g0.svg": Buffer.from("png") });
    },
    rendreEcharts: (options: unknown[]) => {
      rendered.push(options);
      return Promise.resolve([]);
    },
    dossierGraphiques: (u: string) => path.join(charts, u),
    journal: new Journal(),
  } as unknown as DepsRappels;
  return {
    run: creerRappels({ username: "alice", signal: new AbortController().signal }, deps),
    converted,
    rendered,
  };
}

/** The outcome of one callback: its value and body, or the refusal (kind and message), or the error's message. */
async function outcome(op: string, args: Dict, size?: unknown): Promise<unknown> {
  const c = callbacks(size);
  try {
    const r = await c.run(op, args, Buffer.from("x"));
    return {
      ...(r.valeur
        ? { value: JSON.parse(JSON.stringify(r.valeur)) as unknown, json: JSON.stringify(r.valeur) }
        : {}),
      ...(r.corps ? { body: Buffer.from(r.corps).toString() } : {}),
    };
  } catch (e) {
    if (e instanceof RefusRappel) return { refused: e.genre, message: e.message };
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

const TOO_LARGE = (limit: string) => ({
  refused: "valeur",
  message: `'/work/a.txt' is too large (0 MB, limit ${limit} MB)`,
});

/** Behaviour change: arguments the worker never writes are refused as they come (they were read by Python's int() and str()). */
const UNREADABLE = (op: string) => ({
  refused: "execution",
  message: `the arguments of the ${op} callback do not read`,
});

// prettier-ignore
const READS: [args: Dict, outcome: unknown][] = [
  [{ chemin: "a.txt", max_octets: 10 }, { body: "hello" }],
  [{ chemin: "a.txt", max_octets: 3 }, TOO_LARGE("0")],
  [{ chemin: "d", max_octets: 10 }, { refused: "dossier", message: "d" }],
  [{ chemin: "b.txt", max_octets: 10 }, { refused: "introuvable", message: "b.txt" }],
  [{ chemin: "../x", max_octets: 10 }, { refused: "office", message: "'../x' is outside the sandbox" }],
  [{ chemin: "a.txt" }, UNREADABLE("lire")],
  [{ chemin: "a.txt", max_octets: null }, UNREADABLE("lire")],
  [{ chemin: "a.txt", max_octets: 10.7 }, UNREADABLE("lire")],
  [{ chemin: "a.txt", max_octets: "10" }, UNREADABLE("lire")],
  [{ chemin: "a.txt", max_octets: true }, UNREADABLE("lire")],
  [{ chemin: "a.txt", max_octets: "abc" }, UNREADABLE("lire")],
  [{ max_octets: 10 }, UNREADABLE("lire")],
  [{ chemin: null, max_octets: 10 }, UNREADABLE("lire")],
  [{ chemin: 5, max_octets: 10 }, UNREADABLE("lire")],
];

// prettier-ignore
const SIZES: [size: unknown, outcome: unknown][] = [
  [5, { body: "hello" }], [5n, { body: "hello" }], [0, { body: "hello" }], [11, TOO_LARGE("0")],
];

// prettier-ignore
const OTHERS: [op: string, args: Dict, outcome: unknown][] = [
  ["graphique", { id: "abc" }, { json: '{"option":{"title":{"text":"t"},"x":1.0}}' }],
  ["graphique", { id: "a/b c" }, { json: '{"option":{"title":{"text":"t"},"x":1.0}}' }],
  ["graphique", { id: 5 }, UNREADABLE("graphique")],
  ["graphique", {}, UNREADABLE("graphique")],
  ["convertir", { ext: ".DOCX", fmt: "pdf" }, { body: "pdf" }],
  ["convertir", { ext: ".txt", fmt: "pdf" }, { refused: "execution", message: "unsupported extension: .txt" }],
  ["convertir", { ext: ".txt" }, UNREADABLE("convertir")],
  ["convertir", {}, UNREADABLE("convertir")],
  ["svg_png", { svgs: ["<svg/>"] }, { value: { tailles: [3] }, body: "png" }],
  ["svg_png", { svgs: "<svg/>" }, UNREADABLE("svg_png")],
  ["svg_png", { svgs: [5] }, UNREADABLE("svg_png")],
  ["echarts_svg", { options: [{ a: 1 }] }, { value: { sorties: [] } }],
  ["echarts_svg", { options: "x" }, UNREADABLE("echarts_svg")],
  ["inconnu", {}, { refused: "execution", message: "rappel inconnu : inconnu" }],
];

describe("Office worker callbacks: arguments", () => {
  it.each(READS)("lire %j", async (args, expected) => {
    expect(await outcome("lire", args)).toEqual(expected);
  });

  it.each(SIZES)("lire, the agent reports the size %s", async (size, expected) => {
    expect(await outcome("lire", { chemin: "a.txt", max_octets: 10 }, size)).toEqual(expected);
  });

  it.each(OTHERS)("%s %j", async (op, args, expected) => {
    expect(await outcome(op, args)).toMatchObject(expected as Dict);
  });

  it("the chart options and the svg texts reach the converters as sent", async () => {
    const c = callbacks();
    await c.run("echarts_svg", { options: [{ a: 1 }, 2] }, Buffer.alloc(0));
    await c.run("svg_png", { svgs: ["<svg/>", "<svg id='b'/>"] }, Buffer.alloc(0));
    expect(c.rendered).toEqual([[{ a: 1 }, 2]]);
    expect(Object.keys((c.converted[0] as { files: Dict }).files)).toEqual(["g0.svg", "g1.svg"]);
    expect(String((c.converted[0] as { files: Dict }).files["g1.svg"])).toBe("<svg id='b'/>");
  });
});
