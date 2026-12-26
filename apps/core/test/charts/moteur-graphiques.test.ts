// SPDX-License-Identifier: MIT
/** apps/core/test/charts/moteur-graphiques.test.ts — the 30 chart types, their refusals and the loop guard replayed from the recording; tooltips escaped. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { inLanguage } from "../../src/language";
import { reinitialiserRefus, runChart } from "../../src/charts/moteur/index";
import { expectRecorded, playChart, recording } from "./replay";
import type { ChartCall, Row } from "./replay";

const V = recording();
const TZ_INITIAL = process.env["TZ"];

beforeAll(() => {
  process.env["TZ"] = "UTC";
});
afterAll(() => {
  if (TZ_INITIAL === undefined) delete process.env["TZ"];
  else process.env["TZ"] = TZ_INITIAL;
});

/** The recorded rows of a section, as the engine returns them: every recorded option is the engine's own. */
function replay(rows: Row[]): string[] {
  const types: string[] = [];
  for (const e of rows) {
    const obtained = playChart(e.input as ChartCall);
    expectRecorded(e.name ?? "?", obtained, e.output);
    const o = obtained as { type?: string | null; option?: unknown };
    if (o.type && o.option) types.push(o.type);
  }
  return types;
}

describe("the 30 chart types replayed from the recording", () => {
  it("hand-written and drawn calls, in order (loop guard included)", () => {
    reinitialiserRefus();
    const types = replay(V["graphiques"] as Row[]);
    expect([...new Set(types)].sort()).toEqual(Object.keys(V.tables["PER_TYPE"] as object).sort());
    reinitialiserRefus();
  });

  it("Gantt in other time zones (local wall time, daylight saving change)", () => {
    reinitialiserRefus();
    const rows = V["gantt_fuseaux"] as Row[];
    replay(rows);
    process.env["TZ"] = "UTC";
    expect(rows.length).toBeGreaterThan(20);
  });

  it("a wide-format heatmap of more than 125,000 cells (no multiple arguments)", () => {
    const colonnes = Array.from({ length: 20 }, (_, j) => `c${j}`);
    const data = Array.from({ length: 10_000 }, (_, i) => ({
      ligne: `l${i}`,
      ...Object.fromEntries(colonnes.map((c, j) => [c, (i * j) % 17])),
    }));
    // As in a turn, which sets its language: outside one, each text would read config.json again.
    const [res, option] = inLanguage("fr", () => runChart({ type: "heatmap", data }));
    expect(res["ok"]).toBe(true);
    expect((option?.["series"] as { data: unknown[] }[])[0]?.data).toHaveLength(200_000);
  });

  it("the memory of refusals is bounded to 4096 calls", () => {
    reinitialiserRefus();
    const a = { type: "bar", data: [] };
    const [premier] = runChart(a, "evict");
    expect(premier["repeated"] ?? null).toBe(V.eviction.premier);
    for (let i = 0; i < V.eviction.taille; i++) runChart({ type: "bar", data: [], i }, "evict");
    const [apres] = runChart(a, "evict");
    expect(apres["repeated"] ?? null).toBe(V.eviction.apres);
    const [dernier] = runChart({ type: "bar", data: [], i: V.eviction.taille - 1 }, "evict");
    expect(dernier["repeated"] ?? null).toBe(V.eviction.dernier);
    reinitialiserRefus();
  });
});

describe("Gantt tooltips escaped (XSS fix)", () => {
  const hostiles = [
    "<img src=x onerror=alert(1)>",
    "<script>alert(1)</script>",
    "a&b \"c\" 'd' {b}",
    "</div><svg onload=1>",
  ];

  it("a task name never comes out as raw HTML", () => {
    const data = hostiles.map((t, i) => ({ t, start: `2020-0${i + 1}-05`, end: `2020-0${i + 1}-16` }));
    const [res, option] = runChart({ type: "gantt", data });
    expect(res["ok"]).toBe(true);
    const formatters = ((option?.["series"] ?? []) as { data: { tooltip?: { formatter?: unknown } }[] }[])
      .flatMap((s) => s.data)
      .map((d) => d?.tooltip?.formatter)
      .filter((f): f is string => typeof f === "string");
    expect(formatters).toHaveLength(hostiles.length);
    for (const f of formatters) expect(f.replaceAll("<br/>", "")).not.toMatch(/[<>"']/);
    expect(formatters[0]).toBe("&lt;img src=x onerror=alert(1)&gt;<br/>5 janv. → 16 janv. (12 j)");
    expect(formatters[2]).toBe("a&amp;b &quot;c&quot; &#x27;d&#x27; {b}<br/>5 mars → 16 mars (12 j)");
    const recorded = (V["graphiques"] as Row[]).find((e) => e.name === "gantt balises dans le nom");
    expect(JSON.stringify(recorded?.output)).toContain("&lt;img src=x onerror=alert(1)&gt;<br/>5 janv.");
  });

  it("no other tooltip of the 30 types puts data in its HTML", () => {
    reinitialiserRefus();
    for (const e of V["graphiques"] as Row[]) {
      const obtained = playChart(e.input as ChartCall) as { option?: unknown };
      if (!obtained.option) continue;
      const seen: string[] = [];
      const walk = (n: unknown, inTooltip: boolean): void => {
        if (Array.isArray(n)) for (const x of n) walk(x, inTooltip);
        else if (n !== null && typeof n === "object")
          for (const [k, x] of Object.entries(n)) {
            if (inTooltip && k === "formatter" && typeof x === "string") seen.push(x);
            walk(x, inTooltip || k === "tooltip");
          }
      };
      walk(obtained.option, false);
      for (const f of seen)
        if (f !== "{b}") expect(f.replaceAll("<br/>", ""), `${e.name} : ${f}`).not.toMatch(/[<>"']/);
    }
    reinitialiserRefus();
  });
});
