// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/metrics.test.ts — Métriques : Chart.js demandé avec les données, premier graphe sans minuterie, mises à jour réparties par image et sautées sans changement, données brutes, mouvement réduit. */
import * as Vue from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { BaseAdmin } from "../../src/features/admin/state";
import { createMetrics } from "../../src/features/admin/metrics";
import { clientSurFetch, json } from "../aides";

type Data = { labels: string[]; datasets: { data: number[] }[]; meta?: { granularity: string } };

/** Faux Chart.js : garde chaque instance, ses données reçues et ses mises à jour. */
class FauxChart {
  static instances: FauxChart[] = [];
  updates = 0;
  canvas: HTMLCanvasElement;
  data: unknown;
  options: Record<string, unknown>;
  constructor(canvas: HTMLCanvasElement, cfg: { data: unknown; options: Record<string, unknown> }) {
    this.canvas = canvas;
    this.data = cfg.data;
    this.options = cfg.options;
    FauxChart.instances.push(this);
  }
  update(): void {
    this.updates++;
  }
  destroy(): void {}
}

const LAYOUT = [
  { id: "a", type: "line", category: "activity" },
  { id: "b", type: "bar", category: "activity" },
];
const series = (n: number): Data => ({ labels: ["x"], datasets: [{ data: [n] }] });

function mount(data: () => Record<string, Data>) {
  const urls: string[] = [];
  const fetchAuth = (url: string): Promise<Response> => {
    urls.push(url);
    if (url.includes("layout=1")) return Promise.resolve(json({ layout: LAYOUT }));
    return Promise.resolve(json({ data: data() }));
  };
  const b = {
    http: clientSurFetch(fetchAuth),
    vue: Vue,
    ctx: {
      showToast: () => undefined,
      openConfirm: () => Promise.resolve(true),
      nextTick: Vue.nextTick,
    },
    links: {},
  } as unknown as BaseAdmin;
  const M = createMetrics(b);
  return { M, urls };
}

const w = window as unknown as { Chart?: unknown };
const uneImage = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => r()));
const mises = (): number[] => FauxChart.instances.map((c) => c.updates);

beforeEach(() => {
  FauxChart.instances = [];
  for (const id of ["a", "b"]) {
    const c = document.createElement("canvas");
    c.id = "chart_" + id;
    document.body.appendChild(c);
  }
});
afterEach(() => {
  document.body.innerHTML = "";
  delete w.Chart;
  vi.restoreAllMocks();
});

describe("Métriques", () => {
  it("Chart.js est demandé dès l'entrée, avant la réponse des données", () => {
    const scripts: string[] = [];
    vi.spyOn(document.head, "appendChild").mockImplementation(<T extends Node>(el: T): T => {
      scripts.push((el as unknown as HTMLScriptElement).src);
      return el;
    });
    const { M, urls } = mount(() => ({}));
    void M.loadAdminStats();
    expect(urls).toEqual(["/api/admin/stats-dynamic?layout=1"]);
    expect(scripts).toHaveLength(1);
    expect(scripts[0]).toContain("chart");
    M.release();
  });

  it("premier graphe à l'image qui suit les données, sans minuterie", async () => {
    w.Chart = FauxChart;
    const { M } = mount(() => ({ a: series(1), b: series(2) }));
    const t0 = performance.now();
    await M.loadAdminStats();
    await vi.waitFor(() => expect(FauxChart.instances).toHaveLength(2), { interval: 5 });
    expect(performance.now() - t0).toBeLessThan(140);
    M.release();
  });

  it("actualisation : données brutes, une mise à jour par image, rien de redessiné pour une série inchangée", async () => {
    w.Chart = FauxChart;
    let data = { a: series(1), b: series(2) };
    const { M } = mount(() => data);
    await M.loadAdminStats();
    await vi.waitFor(() => expect(FauxChart.instances).toHaveLength(2), { interval: 5 });
    expect(FauxChart.instances.some((c) => Vue.isProxy(c.data))).toBe(false);

    await M.loadAdminStats();
    await uneImage();
    expect(mises()).toEqual([0, 0]);

    data = { a: series(3), b: series(4) };
    await M.loadAdminStats();
    await Vue.nextTick();
    expect(mises()).toEqual([0, 0]);
    await uneImage();
    expect(mises().reduce((x, y) => x + y)).toBe(1);
    await uneImage();
    expect(mises()).toEqual([1, 1]);
    expect(FauxChart.instances[0]?.data).toEqual(series(3));

    data = { a: series(3), b: series(5) };
    await M.loadAdminStats();
    await uneImage();
    await uneImage();
    expect(mises()).toEqual([1, 2]);
    M.release();
  });

  it("axe daté : libellés courts (jour : MM-JJ ; heure : MM-JJ HH:MM puis HH:MM)", async () => {
    w.Chart = FauxChart;
    const days = {
      labels: ["2027-01-14", "2027-01-15"],
      datasets: [{ data: [1, 2] }],
      meta: { granularity: "day" },
    };
    const hours = {
      labels: ["2027-01-14 23:00", "2027-01-14 23:30", "2027-01-15 00:00"],
      datasets: [{ data: [1, 2, 3] }],
      meta: { granularity: "hour" },
    };
    const { M } = mount(() => ({ a: days, b: hours }));
    await M.loadAdminStats();
    await vi.waitFor(() => expect(FauxChart.instances).toHaveLength(2), { interval: 5 });
    const labels = (i: number): string[] => {
      const x = (
        FauxChart.instances[i]?.options as {
          scales: { x: { ticks: { callback: (v: unknown, n: number) => string } } };
        }
      ).scales.x;
      return [0, 1, 2].map((n) => x.ticks.callback(null, n));
    };
    expect(labels(0).slice(0, 2)).toEqual(["01-14", "01-15"]);
    expect(labels(1)).toEqual(["01-14 23:00", "23:30", "01-15 00:00"]);
    M.release();
  });

  it("animation des graphes : retirée en mouvement réduit, à la durée du jeton sinon", async () => {
    w.Chart = FauxChart;
    document.documentElement.style.setProperty("--duree-longue", "0.3s");
    const reduced = { matches: true };
    vi.spyOn(window, "matchMedia").mockImplementation(() => reduced as MediaQueryList);
    const { M } = mount(() => ({ a: series(1), b: series(2) }));
    await M.loadAdminStats();
    await vi.waitFor(() => expect(FauxChart.instances).toHaveLength(2), { interval: 5 });
    expect(FauxChart.instances[0]?.options["animation"]).toBe(false);
    M.destroyAllCharts();
    FauxChart.instances = [];
    reduced.matches = false;
    M.renderDynamicDashboard();
    await vi.waitFor(() => expect(FauxChart.instances).toHaveLength(2), { interval: 5 });
    expect(FauxChart.instances[0]?.options["animation"]).toEqual({ duration: 300 });
    document.documentElement.style.removeProperty("--duree-longue");
    M.release();
  });
});
