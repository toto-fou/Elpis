// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/render/charts.test.ts — graphiques : jetons résolus et indications « _… » retirées, formateurs posés côté client, tableau échappé et triable, KPI échappés, hôtes libérés hors du document, redessin une fois la taille posée. */
import { afterEach, describe, expect, it, vi } from "vitest";

import { formatsFor } from "@elpis/i18n";

import { prepare, TOKENS } from "../../../src/features/chat/render/chart-option";
import type { ChartFormats, RawOption } from "../../../src/features/chat/render/chart-option";
import { disposeAll, fmt, morph, render, renderTable, sweep } from "../../../src/features/chat/render/charts";

/** French conventions, as the catalogue writes the percent. */
const FR: ChartFormats = { ...formatsFor("fr"), percent: (value) => `${value} %` };

afterEach(() => {
  disposeAll();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("graphiques", () => {
  it("a chart that changes form keeps its dashed trend, whatever the language of its name", () => {
    const trend = { type: "line", name: "Trend Sales", silent: true, lineStyle: { type: "dashed" } };
    for (const form of ["bar", "line", "area"]) {
      const host = Object.assign(document.createElement("div"), {
        __raw: { series: [{ type: "bar", name: "Sales" }, trend] } as RawOption,
      });
      morph(host, form);
      expect(host.__raw.series?.[0]?.["type"]).toBe(form === "bar" ? "bar" : "line");
      expect(host.__raw.series?.[1]).toEqual(trend);
    }
  });

  it("prepare : jetons de la surface claire, clés « _ » retirées, unité dans les formateurs, aria", () => {
    const o = prepare(
      {
        _elpis: { unit: "%" },
        color: "@up",
        yAxis: { _fmt: true },
        series: [{ type: "bar", _lbl: { v: null }, label: { show: true } }],
        tooltip: {},
      },
      {},
      TOKENS.light,
      FR,
    ) as Record<string, unknown> & {
      yAxis: { axisLabel: { formatter(v: number): string } };
      series: { label: { formatter(p: { value: unknown }): string } }[];
      tooltip: { valueFormatter(v: unknown): string; confine: boolean };
    };
    expect(o.color).toBe(TOKENS.light.up);
    expect(Object.keys(o).some((k) => k.startsWith("_"))).toBe(false);
    expect(o.yAxis.axisLabel.formatter(12500)).toMatch(/^12,5\sk %$/);
    expect(o.series[0]?.label.formatter({ value: [1, 42] })).toBe("42 %");
    expect(o.tooltip.valueFormatter(3)).toBe("3 %");
    expect(o.tooltip.confine).toBe(true);
    expect(o.aria).toEqual({ enabled: true, decal: { show: false } });
    expect(fmt(null)).toBe("—");
  });

  it("tableau : contenu échappé, colonnes numériques alignées, tri au clic", () => {
    const hote = document.createElement("div");
    renderTable(
      hote,
      {
        columns: ["<b>nom</b>", "n"],
        rows: [
          ["<img src=x onerror=1>", 2],
          ["b", 10],
        ],
      },
      "Titre <i>",
    );
    expect(hote.querySelector("img, b, i")).toBeNull();
    expect(hote.textContent).toContain("<img src=x onerror=1>");
    expect(hote.querySelectorAll("td")[1]?.className).toContain("text-right");
    hote.querySelectorAll<HTMLElement>("th")[1]?.click();
    hote.querySelectorAll<HTMLElement>("th")[1]?.click();
    expect([...hote.querySelectorAll("tbody tr")].map((r) => r.firstElementChild?.textContent)).toEqual([
      "b",
      "<img src=x onerror=1>",
    ]);
  });

  it("KPI échappés ; un hôte ECharts quitté est libéré (instance et observateur)", () => {
    const k = document.createElement("div");
    render(k, {
      _elpis: { render: "kpi", kpi: [{ label: "<script>x</script>", value: 3, delta: "+1", sign: "up" }] },
    });
    expect(k.querySelector("script")).toBeNull();
    const dispose = vi.fn();
    vi.stubGlobal("echarts", {
      registerTheme: vi.fn(),
      init: () => ({ setOption: vi.fn(), resize: vi.fn(), dispose, getDataURL: () => "" }),
    });
    const hote = document.createElement("div");
    document.body.appendChild(hote);
    render(hote, { _elpis: { kind: "bar" }, series: [] });
    expect(hote.style.height).toBe("320px");
    hote.remove();
    sweep();
    expect(dispose).toHaveBeenCalledOnce();
  });

  it("redessin : aucun tant que la taille ne change pas, un seul une fois la taille posée, hors de la vue à son entrée", async () => {
    let taille = (): void => {};
    let vue = (_e: { target: Element; isIntersecting: boolean }[]): void => {};
    class FauxRO {
      constructor(cb: () => void) {
        taille = cb;
      }
      observe(): void {}
      disconnect(): void {}
    }
    class FauxIO {
      constructor(cb: typeof vue) {
        vue = cb;
      }
      observe(): void {}
      unobserve(): void {}
    }
    let largeur = 300;
    let dessin = 300;
    const resize = vi.fn(() => {
      dessin = largeur;
    });
    vi.stubGlobal("ResizeObserver", FauxRO);
    vi.stubGlobal("IntersectionObserver", FauxIO);
    vi.stubGlobal("echarts", {
      registerTheme: vi.fn(),
      init: () => ({
        setOption: vi.fn(),
        resize,
        dispose: vi.fn(),
        getDataURL: () => "",
        getWidth: () => dessin,
        getHeight: () => 320,
      }),
    });
    vi.useFakeTimers();
    vi.resetModules();
    const g = await import("../../../src/features/chat/render/charts");
    const hote = document.createElement("div");
    Object.defineProperty(hote, "clientWidth", { get: () => largeur });
    Object.defineProperty(hote, "clientHeight", { get: () => 320 });
    document.body.appendChild(hote);
    try {
      g.render(hote, { _elpis: { kind: "bar" }, series: [] });
      expect(hote.classList.contains("elpis-graphique")).toBe(true);
      vue([{ target: hote, isIntersecting: true }]);
      taille();
      vi.advanceTimersByTime(200);
      expect(resize).not.toHaveBeenCalled();
      largeur = 420;
      for (let i = 0; i < 5; i++) {
        taille();
        vi.advanceTimersByTime(50);
      }
      expect(resize).not.toHaveBeenCalled();
      vi.advanceTimersByTime(150);
      expect(resize).toHaveBeenCalledOnce();
      vue([{ target: hote, isIntersecting: false }]);
      largeur = 360;
      taille();
      vi.advanceTimersByTime(200);
      expect(resize).toHaveBeenCalledOnce();
      vue([{ target: hote, isIntersecting: true }]);
      expect(resize).toHaveBeenCalledTimes(2);
    } finally {
      g.disposeAll();
      vi.useRealTimers();
    }
  });
});
