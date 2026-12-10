// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/metriques.test.ts — Métriques : Chart.js demandé avec les données, premier graphe sans minuterie, mises à jour réparties par image et sautées sans changement, données brutes, mouvement réduit. */
import * as Vue from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { BaseAdmin } from "../../src/features/admin/etat";
import { creerMetriques } from "../../src/features/admin/metriques";
import { clientSurFetch, json } from "../aides";

type Donnees = { labels: string[]; datasets: { data: number[] }[]; meta?: { granularity: string } };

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
const serie = (n: number): Donnees => ({ labels: ["x"], datasets: [{ data: [n] }] });

function monter(donnees: () => Record<string, Donnees>) {
  const urls: string[] = [];
  const fetchAuth = (url: string): Promise<Response> => {
    urls.push(url);
    if (url.includes("layout=1")) return Promise.resolve(json({ layout: LAYOUT }));
    return Promise.resolve(json({ data: donnees() }));
  };
  const b = {
    http: clientSurFetch(fetchAuth),
    vue: Vue,
    ctx: {
      showToast: () => undefined,
      openConfirm: () => Promise.resolve(true),
      nextTick: Vue.nextTick,
    },
    lien: {},
  } as unknown as BaseAdmin;
  const M = creerMetriques(b);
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
    const { M, urls } = monter(() => ({}));
    void M.loadAdminStats();
    expect(urls).toEqual(["/api/admin/stats-dynamic?layout=1"]);
    expect(scripts).toHaveLength(1);
    expect(scripts[0]).toContain("chart");
    M.liberer();
  });

  it("premier graphe à l'image qui suit les données, sans minuterie", async () => {
    w.Chart = FauxChart;
    const { M } = monter(() => ({ a: serie(1), b: serie(2) }));
    const t0 = performance.now();
    await M.loadAdminStats();
    await vi.waitFor(() => expect(FauxChart.instances).toHaveLength(2), { interval: 5 });
    expect(performance.now() - t0).toBeLessThan(140);
    M.liberer();
  });

  it("actualisation : données brutes, une mise à jour par image, rien de redessiné pour une série inchangée", async () => {
    w.Chart = FauxChart;
    let donnees = { a: serie(1), b: serie(2) };
    const { M } = monter(() => donnees);
    await M.loadAdminStats();
    await vi.waitFor(() => expect(FauxChart.instances).toHaveLength(2), { interval: 5 });
    expect(FauxChart.instances.some((c) => Vue.isProxy(c.data))).toBe(false);

    await M.loadAdminStats();
    await uneImage();
    expect(mises()).toEqual([0, 0]);

    donnees = { a: serie(3), b: serie(4) };
    await M.loadAdminStats();
    await Vue.nextTick();
    expect(mises()).toEqual([0, 0]);
    await uneImage();
    expect(mises().reduce((x, y) => x + y)).toBe(1);
    await uneImage();
    expect(mises()).toEqual([1, 1]);
    expect(FauxChart.instances[0]?.data).toEqual(serie(3));

    donnees = { a: serie(3), b: serie(5) };
    await M.loadAdminStats();
    await uneImage();
    await uneImage();
    expect(mises()).toEqual([1, 2]);
    M.liberer();
  });

  it("axe daté : libellés courts (jour : MM-JJ ; heure : MM-JJ HH:MM puis HH:MM)", async () => {
    w.Chart = FauxChart;
    const jours = {
      labels: ["2027-01-14", "2027-01-15"],
      datasets: [{ data: [1, 2] }],
      meta: { granularity: "day" },
    };
    const heures = {
      labels: ["2027-01-14 23:00", "2027-01-14 23:30", "2027-01-15 00:00"],
      datasets: [{ data: [1, 2, 3] }],
      meta: { granularity: "hour" },
    };
    const { M } = monter(() => ({ a: jours, b: heures }));
    await M.loadAdminStats();
    await vi.waitFor(() => expect(FauxChart.instances).toHaveLength(2), { interval: 5 });
    const etiquettes = (i: number): string[] => {
      const x = (
        FauxChart.instances[i]?.options as {
          scales: { x: { ticks: { callback: (v: unknown, n: number) => string } } };
        }
      ).scales.x;
      return [0, 1, 2].map((n) => x.ticks.callback(null, n));
    };
    expect(etiquettes(0).slice(0, 2)).toEqual(["01-14", "01-15"]);
    expect(etiquettes(1)).toEqual(["01-14 23:00", "23:30", "01-15 00:00"]);
    M.liberer();
  });

  it("animation des graphes : retirée en mouvement réduit, à la durée du jeton sinon", async () => {
    w.Chart = FauxChart;
    document.documentElement.style.setProperty("--duree-longue", "0.3s");
    const reduit = { matches: true };
    vi.spyOn(window, "matchMedia").mockImplementation(() => reduit as MediaQueryList);
    const { M } = monter(() => ({ a: serie(1), b: serie(2) }));
    await M.loadAdminStats();
    await vi.waitFor(() => expect(FauxChart.instances).toHaveLength(2), { interval: 5 });
    expect(FauxChart.instances[0]?.options["animation"]).toBe(false);
    M.destroyAllCharts();
    FauxChart.instances = [];
    reduit.matches = false;
    M.renderDynamicDashboard();
    await vi.waitFor(() => expect(FauxChart.instances).toHaveLength(2), { interval: 5 });
    expect(FauxChart.instances[0]?.options["animation"]).toEqual({ duration: 300 });
    document.documentElement.style.removeProperty("--duree-longue");
    M.liberer();
  });
});
