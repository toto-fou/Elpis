// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/goldens.test.ts — rejoue les goldens backend `flux_*`, `boucle_*` et `rattachement_*` : chaque événement lu est remis à la vue. */
import { describe, expect, it, vi } from "vitest";

import { decodeEvent } from "../../src/features/chat/events";
import { StreamTracker } from "../../src/features/chat/stream-tracker";
import { log } from "../../src/platform/log";
import { readNdjson } from "../../src/platform/streams/ndjson";
import type { EvenementFlux } from "@elpis/contracts";

type Ev = Record<string, unknown>;

const fichiers = import.meta.glob<Record<string, unknown>>(
  [
    "../../../../tests/goldens/flux_*.json",
    "../../../../tests/goldens/boucle_*.json",
    "../../../../tests/goldens/rattachement_*.json",
  ],
  { eager: true, import: "default" },
);

function evenements(g: Record<string, unknown>): Ev[] {
  const brut = g["evenements"] ?? g["evenements_avant_depart"] ?? g["flux"];
  return Array.isArray(brut) ? (brut as Ev[]) : [];
}

/** Wire form: the goldens summarise `final` (`cles`) and keep the fields of the simulated engine (`id`, `ok`). */
function versFil(e: Ev): Ev {
  const { cles: _c, ok: _o, id, mode: _m, ...reste } = e;
  const t = e["type"];
  const out: Ev = { ...reste };
  if ((t === "tool_call" || t === "tool_result") && out["call_id"] === undefined) out["call_id"] = id ?? "";
  if (t === "tool_result" && out["duration_ms"] === undefined) out["duration_ms"] = null;
  if (t === "tool_done") out["duration_ms"] ??= 0;
  if (t === "final") {
    const n = out["run_ids"];
    if (typeof n === "number") out["run_ids"] = Array.from({ length: n }, (_v, i) => `run-${i + 1}`);
    const m = out["metrics"];
    if (Array.isArray(m)) out["metrics"] = Object.fromEntries(m.map((k) => [String(k), 0]));
  }
  if (t === "run_started")
    Object.assign(out, {
      engine_key: "",
      model: "",
      is_continue: false,
      base_count: 0,
      user_message: "",
      ...reste,
    });
  return out;
}

const newTracker = () => new StreamTracker({ chatId: null, generation: 1, currentGeneration: () => 1 });

/** Events the view receives. */
function rejouer(evs: readonly Ev[]): EvenementFlux[] {
  const tracker = newTracker();
  return evs.flatMap((e) => tracker.receive(e) ?? []);
}

const conclusion = (evs: readonly EvenementFlux[]) =>
  evs.findLast((e) => e.type === "final" || e.type === "error");

const noms = Object.keys(fichiers).sort();

describe("goldens du flux rejoués", () => {
  it("les trois familles sont présentes", () => {
    const n = (p: string) => noms.filter((f) => f.includes(`/${p}_`)).length;
    expect([n("flux"), n("boucle"), n("rattachement")]).toEqual([9, 22, 10]);
  });

  for (const f of noms) {
    const nom = f.replace(/^.*\//, "").replace(/\.json$/, "");
    const g = fichiers[f] ?? {};
    it(nom, async () => {
      const fil = evenements(g).map(versFil);
      for (const e of fil) expect(decodeEvent(e).status, JSON.stringify(e)).toBe("valide");
      const remis = rejouer(fil);
      expect(remis).toHaveLength(fil.length);
      const ndjson = new TextEncoder().encode(fil.map((e) => JSON.stringify(e)).join("\n"));
      const morceaux: Uint8Array[] = [];
      for (let i = 0; i < ndjson.length; i += 7) morceaux.push(ndjson.slice(i, i + 7));
      let i = 0;
      const flux = new ReadableStream<Uint8Array>({
        pull(c) {
          const m = morceaux[i++];
          if (m) c.enqueue(m);
          else c.close();
        },
      });
      const tracker = newTracker();
      const parFlux: unknown[] = [];
      for await (const v of readNdjson(flux)) parFlux.push(tracker.receive(v));
      expect(parFlux).toEqual(remis);
      const final = g["final"];
      const fin = conclusion(remis);
      if (typeof final === "string" && fin?.type === "final") expect(fin.assistant).toBe(final);
    });
  }

  it("runs détachés : sans conclusion (rattachement attendu)", () => {
    const fin = (n: string) =>
      conclusion(
        rejouer(evenements(fichiers[noms.find((f) => f.endsWith(`/${n}.json`)) ?? ""] ?? {}).map(versFil)),
      )?.type;
    expect([fin("flux_route_outils_detache"), fin("flux_route_outils_detache_outil")]).toEqual([
      undefined,
      undefined,
    ]);
    expect(fin("flux_route_outils_conflit")).toBe("final");
  });

  it("goldens bruts (forme résumée) : le `final` hors contrat n'est pas remis, le texte est intact", () => {
    const avertir = vi.spyOn(log, "warn").mockImplementation(() => undefined);
    const g = fichiers[noms.find((f) => f.endsWith("flux_route_outils.json")) ?? ""] ?? {};
    const remis = rejouer(evenements(g));
    expect(conclusion(remis)).toBeUndefined();
    expect(avertir).toHaveBeenCalled();
    expect(remis.map((e) => (e.type === "content_token" ? e.text : "")).join("")).toBe("Terminé.");
    avertir.mockRestore();
  });
});
