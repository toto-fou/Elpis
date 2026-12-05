// SPDX-License-Identifier: MIT
/** apps/core/test/charts/moteur-cache.test.ts — cache `<tmp>/elpis_charts` écrit au format exact que relisent `incrustation.ts` et `office` (chart_tools.py rejoué). */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { lireCacheGraphique } from "../../src/charts/incrustation";
import { ChartDataError } from "../../src/charts/moteur/errors";
import { chartResource, chartsDir, pruneCharts, saveChartConfig } from "../../src/charts/moteur/cache";
/* eslint-disable @typescript-eslint/no-explicit-any */
import { decodeJson, V } from "./vecteurs-moteur";

let racine: string;

beforeEach(() => {
  racine = mkdtempSync(path.join(tmpdir(), "elpis-cache-graphiques-"));
  vi.stubEnv("CHART_CACHE_DIR", racine);
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(racine, { recursive: true, force: true });
});

/** JSON text written again from its parsed value: `-0.0` and `5.0` are read as the numbers JSON gives. */
const values = (text: string): string => JSON.stringify(JSON.parse(text));

/** An option holding an integer beyond the double range (Python wrote it exactly): JSON reads it as Infinity and the engine refuses that chart now. */
function beyondDoubles(text: string): boolean {
  let found = false;
  JSON.parse(text, (_k, v: unknown) => {
    if (typeof v === "number" && !Number.isFinite(v)) found = true;
    return v;
  });
  return found;
}

/** Une option dont on connaît l'identifiant écrit par `_save_chart_config`. */
const exemples = (V.graphiques as any[]).filter(
  (e) => typeof e.id === "string" && !String(e.args.type).toLowerCase().startsWith("gantt"),
);

describe("écriture du cache des graphiques", () => {
  it("the file holds the recorded option values as JSON text, named by an id of 12 hexadecimal digits", () => {
    expect(exemples.length).toBeGreaterThan(500);
    const finite = exemples.filter((e) => !beyondDoubles(e.option));
    expect(exemples.length - finite.length).toBe(1);
    const ids = new Set<string>();
    for (const e of finite) {
      const id = saveChartConfig(JSON.parse(e.option), "bob");
      expect(id, e.nom).toMatch(/^[0-9a-f]{12}$/u);
      expect(values(readFileSync(path.join(racine, "bob", `${id}.json`), "utf-8")), e.nom).toBe(
        values(e.option),
      );
      ids.add(id);
    }
    expect(ids.size).toBe(new Set(finite.map((e) => e.id)).size);
  });

  it("id: the first 12 hexadecimal digits of the SHA-1 of the JSON text with sorted keys and spaced separators; the file keeps the keys in the order written", () => {
    expect(saveChartConfig({ b: [1.5, "é"], a: 1 }, "bob")).toBe("752bb436b680");
    expect(readFileSync(path.join(racine, "bob", "752bb436b680.json"), "utf-8")).toBe(
      '{"b":[1.5,"é"],"a":1}',
    );
  });

  it("id: each recorded option decoded as tool input (a float written with a point keeps it) gets its recorded id", () => {
    for (const e of exemples) expect(saveChartConfig(decodeJson(e.option), "bob"), e.nom).toBe(e.id);
  });

  it("id: nested values, text beyond ASCII, numbers of each form and another key order give the ids of the recorded writer", () => {
    const rows: [string, unknown, string][] = [
      ["key order", { a: 1, b: [1.5, "é"] }, "752bb436b680"],
      [
        "nested",
        {
          series: [{ type: "bar", data: [1, 2.5, null], itemStyle: { borderRadius: [4, 4, 0, 0] } }],
          xAxis: { data: ["a", "b"] },
        },
        "4b25d1efaecc",
      ],
      [
        "unicode",
        { title: { text: "Ventes — été 2024 \u{1F4C8}", sub: "\u00e9\u4e2d\u0000\u2028" } },
        "d923a5097173",
      ],
      [
        "numbers",
        {
          v: [0, -0, 1e-7, 1e21, 123456789012345680000, 0.1, -2.5e-5, 1e16, 12345.678],
          big: 12345678901234567890n,
        },
        "d202077b9e57",
      ],
    ];
    for (const [label, cfg, id] of rows) expect(saveChartConfig(cfg, "bob"), label).toBe(id);
  });

  it("droits privés (0700 pour la base et le compte, 0600 pour le fichier) et relecture par le lecteur du core", () => {
    const e = exemples[0];
    const id = saveChartConfig(JSON.parse(e.option), "alice");
    expect(statSync(racine).mode & 0o777).toBe(0o700);
    expect(statSync(path.join(racine, "alice")).mode & 0o777).toBe(0o700);
    expect(statSync(path.join(racine, "alice", `${id}.json`)).mode & 0o777).toBe(0o600);
    const written = readFileSync(path.join(racine, "alice", `${id}.json`), "utf-8");
    expect(values(written)).toBe(values(e.option));
    expect(lireCacheGraphique("alice", id)?.toString("utf-8")).toBe(written);
    expect(chartResource("alice", id)).toBe(written);
  });

  it("un même contenu n'est pas réécrit", () => {
    const option = JSON.parse(exemples[1].option) as unknown;
    const id = saveChartConfig(option, "bob");
    const fichier = path.join(racine, "bob", `${id}.json`);
    utimesSync(fichier, 1_000, 1_000);
    expect(saveChartConfig(option, "bob")).toBe(id);
    expect(statSync(fichier).mtimeMs).toBe(1_000_000);
  });

  it("nom de compte assaini comme _safe_username", () => {
    const option = { a: 1 };
    saveChartConfig(option, "../x/é y");
    saveChartConfig(option, "");
    saveChartConfig(option, null);
    expect(readdirSync(racine).sort()).toEqual(["guest", "xéy"]);
  });

  it("nombre non fini ou texte non encodable : ChartDataError (le rattrapeur de la famille en dépend), rien d'écrit", () => {
    expect(() => saveChartConfig({ a: Number.NaN }, "bob")).toThrow(ChartDataError);
    expect(() => saveChartConfig({ a: "\ud800" }, "bob")).toThrow(ChartDataError);
    expect(() => saveChartConfig({ a: Number.POSITIVE_INFINITY }, "bob")).toThrow(ChartDataError);
    expect(existsSync(path.join(racine, "bob"))).toBe(false);
  });

  it("ressource chart:// absente : enveloppe chart_not_found en JSON compact", () => {
    expect(chartResource("bob", "zz")).toBe('{"ok":false,"error":"chart_not_found","chart_id":"zz"}');
    expect(chartResource("bob", "../../etc/passwd")).toBe(
      JSON.stringify({ ok: false, error: "chart_not_found", chart_id: "../../etc/passwd" }),
    );
  });

  it("élagage : les plus anciennes configs partent au-delà de TOOL_CHART_CACHE_MAX (50 au minimum)", () => {
    const d = chartsDir("bob");
    for (let i = 0; i < 60; i++) {
      const f = path.join(d, `${String(i).padStart(12, "0")}.json`);
      writeFileSync(f, "{}");
      utimesSync(f, 1_000 + i, 1_000 + i);
    }
    writeFileSync(path.join(d, "autre.txt"), "x");
    pruneCharts(d, 50);
    const restants = readdirSync(d).filter((n) => n.endsWith(".json"));
    expect(restants).toHaveLength(50);
    expect(restants).not.toContain("000000000000.json");
    expect(restants).toContain("000000000059.json");
    expect(existsSync(path.join(d, "autre.txt"))).toBe(true);
    vi.stubEnv("TOOL_CHART_CACHE_MAX", "10");
    saveChartConfig({ nouveau: true }, "bob");
    expect(readdirSync(d).filter((n) => n.endsWith(".json"))).toHaveLength(50);
  });

  it("TOOL_CHART_CACHE_MAX : 0 vaut 50 comme max(50, 0), illisible ou vide vaut 1000, sans lever", () => {
    const d = chartsDir("bob");
    for (let i = 0; i < 60; i++) {
      const f = path.join(d, `${String(i).padStart(12, "0")}.json`);
      writeFileSync(f, "{}");
      utimesSync(f, 1_000 + i, 1_000 + i);
    }
    vi.stubEnv("TOOL_CHART_CACHE_MAX", "0");
    saveChartConfig({ zero: true }, "bob");
    expect(readdirSync(d).filter((n) => n.endsWith(".json"))).toHaveLength(50);
    vi.stubEnv("TOOL_CHART_CACHE_MAX", "abc");
    expect(() => saveChartConfig({ illisible: true }, "bob")).not.toThrow();
    expect(readdirSync(d).filter((n) => n.endsWith(".json"))).toHaveLength(51);
  });

  it("pruneCharts(d, 0) ne supprime rien, comme files[:-0] en Python", () => {
    const d = chartsDir("bob");
    writeFileSync(path.join(d, "a.json"), "{}");
    pruneCharts(d, 0);
    expect(readdirSync(d)).toEqual(["a.json"]);
  });

  it("échec d'écriture : l'erreur du système remonte (le .tmp n'est pas laissé en lecture seule)", () => {
    const id = saveChartConfig({ a: 1 }, "bob");
    rmSync(path.join(racine, "bob", `${id}.json`));
    mkdirSync(path.join(racine, "bob", `${id}.json.tmp`));
    expect(() => saveChartConfig({ a: 1 }, "bob")).toThrow(/EISDIR/);
    expect(existsSync(path.join(racine, "bob", `${id}.json`))).toBe(false);
    writeFileSync(path.join(racine, "pas-un-dossier"), "x");
    vi.stubEnv("CHART_CACHE_DIR", path.join(racine, "pas-un-dossier"));
    expect(() => saveChartConfig({ a: 1 }, "bob")).toThrow(/ENOTDIR|EEXIST/);
  });

  it("chmod ignoré sur un lien symbolique (base du cache)", () => {
    const cible = path.join(racine, "cible");
    mkdirSync(cible, { mode: 0o755 });
    const lien = mkdtempSync(path.join(tmpdir(), "elpis-lien-"));
    try {
      rmSync(lien, { recursive: true });
      symlinkSync(cible, lien);
      vi.stubEnv("CHART_CACHE_DIR", lien);
      saveChartConfig({ a: 1 }, "bob");
      expect(statSync(cible).mode & 0o777).toBe(0o755);
    } finally {
      rmSync(lien, { force: true });
    }
  });
});
