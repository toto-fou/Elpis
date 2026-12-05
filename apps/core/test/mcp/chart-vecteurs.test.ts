// SPDX-License-Identifier: MIT
/** apps/core/test/mcp/chart-vecteurs.test.ts — outils chart_<type> et ressource chart:// rejoués contre les vecteurs du Python (résultat, exceptions, fichiers de cache écrits). */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { ErreurPython, pyJsonDumps, pyJsonLoads } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { parseToolArguments } from "@elpis/mcp-tools";
import type { ContexteAppel } from "@elpis/mcp-tools";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { ChartDataError } from "../../src/charts/moteur/errors";
import { reinitialiserRefus } from "../../src/charts/moteur/index";
import { outilsChart, ressourcesChart } from "../../src/tools/mcp/famille-chart";
import { integerKeysFirst } from "../charts/retired-rows";

interface Cas {
  nom: string;
  type: "outil" | "ressource";
  outil?: string;
  args?: string;
  meta?: Dict | null;
  limites?: { rows: number; cells: number };
  dossier?: string;
  username?: string;
  chart_id?: string;
  resultat: string;
  fichiers?: Record<string, string>;
}

const V = pyJsonLoads(readFileSync(new URL("../vecteurs/outils-chart.json", import.meta.url), "utf-8")) as {
  cas: Cas[];
};

let racine = "";

beforeAll(() => {
  racine = mkdtempSync(join(tmpdir(), "elpis-chart-vecteurs-"));
  mkdirSync(join(racine, "cache"));
  writeFileSync(join(racine, "fichier"), "x");
  reinitialiserRefus();
});

afterAll(() => {
  rmSync(racine, { recursive: true, force: true });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

function fichiers(dossier: string): Record<string, string> {
  const sortie: Record<string, string> = {};
  const parcourir = (rel: string): void => {
    for (const e of readdirSync(join(dossier, rel), { withFileTypes: true })) {
      const chemin = join(rel, e.name);
      if (e.isDirectory()) parcourir(chemin);
      else if (e.name.endsWith(".json")) sortie[chemin] = readFileSync(join(dossier, chemin), "utf-8");
    }
  };
  parcourir("");
  return sortie;
}

function rejouer(c: Cas): { resultat: string; fichiers: Record<string, string> } {
  const cache = join(racine, "cache");
  vi.stubEnv("CHART_CACHE_DIR", c.dossier ? join(racine, c.dossier) : cache);
  vi.stubEnv("TOOL_CHART_MAX_ROWS", c.limites ? String(c.limites.rows) : "");
  vi.stubEnv("TOOL_CHART_MAX_CELLS", c.limites ? String(c.limites.cells) : "");
  const avant = fichiers(cache);
  let obtenu: unknown;
  const outil = outilsChart().find((o) => o.nom === c.outil);
  if (outil === undefined) throw new Error(`outil absent : ${c.outil}`);
  const args = pyJsonLoads(c.args ?? "{}") as Dict;
  if (!("arguments" in outil)) throw new Error(`outil sans schéma : ${c.outil}`);
  const r = parseToolArguments(outil.nom, outil.arguments, args);
  if (!r.ok) throw new Error(JSON.stringify(r.refusal));
  try {
    obtenu = outil.traiter(r.value, (c.meta ? { meta: c.meta } : null) as unknown as ContexteAppel, args);
  } catch (e) {
    if (e instanceof ChartDataError) obtenu = { exception: e.name, message: e.message };
    else
      obtenu =
        e instanceof ErreurPython ? { exception: e.type, message: e.message } : { exception: String(e) };
  }
  const apres = fichiers(cache);
  return {
    resultat: pyJsonDumps(obtenu, { ensureAscii: false }),
    fichiers: Object.fromEntries(Object.entries(apres).filter(([k, v]) => avant[k] !== v)),
  };
}

/** A JSON text as `JSON.stringify` writes it (Python wrote `1.0`, `1e+16`, `-0.0` and kept integer-like keys in place), or the text itself when it is not JSON. */
function asJson(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text));
  } catch (e) {
    if (e instanceof SyntaxError) return text;
    throw e;
  }
}

/** Recorded chart id (SHA-1 of Python's sorted spelling) -> id written now (SHA-1 of the JSON text): the same option, matched by its values. */
const ids = new Map<string, string>();
const CHART_FILE = /([0-9a-f]{12})\.json$/u;

function learnIds(recorded: Record<string, string>, written: Record<string, string>): void {
  for (const [file, text] of Object.entries(recorded)) {
    const twin = Object.keys(written).find(
      (w) => dirname(w) === dirname(file) && asJson(written[w] ?? "") === asJson(text),
    );
    const before = CHART_FILE.exec(file)?.[1];
    const now = twin === undefined ? undefined : CHART_FILE.exec(twin)?.[1];
    if (before !== undefined && now !== undefined) ids.set(before, now);
  }
}

const withIds = (text: string): string => text.replace(/\b[0-9a-f]{12}\b/gu, (id) => ids.get(id) ?? id);

function filesAsJson(
  files: Record<string, string>,
  rename: (file: string) => string,
): Record<string, string> {
  return Object.fromEntries(Object.entries(files).map(([file, text]) => [rename(file), asJson(text)]));
}

describe("outils chart_<type> et ressource chart:// rejoués contre le Python", () => {
  it("le fichier de vecteurs couvre les 30 types, les échecs et la ressource", () => {
    const noms = V.cas.filter((c) => c.type === "outil").map((c) => c.outil);
    expect(new Set(noms).size).toBeGreaterThanOrEqual(30);
    expect(V.cas.filter((c) => c.type === "ressource").length).toBeGreaterThanOrEqual(8);
    expect(V.cas.length).toBeGreaterThan(80);
  });

  // Changed (F4.3): the cache file of this case holds its columns in the engine's key order (rule `integer-keys-first`, charts/retired-rows.ts).
  it("one recorded case is read with integer-like keys first", () => {
    const moved = V.cas.filter((c) => Object.values(c.fichiers ?? {}).some((t) => integerKeysFirst(t) !== t));
    expect(moved.map((c) => c.nom)).toEqual(["bar-cles-entieres"]);
  });

  for (const c of V.cas)
    it(`${c.type} ${c.nom}`, () => {
      if (c.type === "ressource") {
        vi.stubEnv("CHART_CACHE_DIR", join(racine, "cache"));
        const lu = ressourcesChart()[0]?.lire({
          username: c.username ?? "",
          chart_id: withIds(c.chart_id ?? ""),
        });
        expect(typeof lu === "string" ? asJson(lu) : lu, c.nom).toBe(asJson(withIds(c.resultat)));
        return;
      }
      const o = rejouer(c);
      const recordedFiles = Object.fromEntries(
        Object.entries(c.fichiers ?? {}).map(([file, text]) => [file, integerKeysFirst(text)]),
      );
      learnIds(recordedFiles, o.fichiers);
      // The engine's data errors carry the text of the recorded exception, not its Python class name.
      const recorded = c.resultat.replace(/^\{"exception": "\w+Error"/, '{"exception": "ChartDataError"');
      expect(o.resultat).toBe(withIds(recorded.replaceAll("<RACINE>", racine)));
      // The option is written as JSON text (`120`, no blank after `,` and `:`): files compared by their values.
      expect(filesAsJson(o.fichiers, (file) => file)).toEqual(filesAsJson(recordedFiles, withIds));
    });
});
