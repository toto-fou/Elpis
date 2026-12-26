// SPDX-License-Identifier: MIT
/** apps/frontend/test/vendor.test.ts — chargement à la demande des bibliothèques UMD : URL hachée du build, mémoïsation, nouvel essai après un échec, groupe inconnu refusé. */
import { LANGUAGES } from "@elpis/i18n";
import { afterEach, describe, expect, it, vi } from "vitest";

import { setVendorMap, ensureVendor, vendorUrl } from "../src/platform/vendor";
import { VENDOR_NPM } from "../vendor.config.mjs";

type Globals = Record<string, unknown>;
const w = window as unknown as Globals;

/** Les <script> ajoutés sont « chargés » au tick suivant ; `pose` simule le global posé par le bundle. */
function scriptsSimules(pose: (src: string) => void, echec = false): string[] {
  const vus: string[] = [];
  vi.spyOn(document.head, "appendChild").mockImplementation(<T extends Node>(el: T): T => {
    const s = el as unknown as HTMLScriptElement;
    vus.push(s.src);
    setTimeout(() => {
      if (echec) s.onerror?.(new Event("error"));
      else {
        pose(s.src);
        s.onload?.(new Event("load"));
      }
    }, 0);
    return el;
  });
  return vus;
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const k of ["echarts", "mermaid", "hljs"]) delete w[k];
});

/** Files of the languages ECharts does not carry. */
const LOCALES = LANGUAGES.filter((l) => l.echarts !== "EN").map((l) => `echarts-lang${l.echarts}.js`);

describe("ensureVendor", () => {
  it("charge l'URL du build, une seule fois pour des appels concurrents", async () => {
    setVendorMap({
      "vendor/echarts.min.js": "http://x/assets/echarts-h.js",
      ...Object.fromEntries(LOCALES.map((file) => [`vendor/${file}`, `http://x/assets/h-${file}`])),
    });
    const vus = scriptsSimules((src) => {
      if (src.includes("echarts-h")) w["echarts"] = {};
    });
    await Promise.all([ensureVendor("echarts"), ensureVendor("echarts")]);
    const files = ["http://x/assets/echarts-h.js", ...LOCALES.map((file) => `http://x/assets/h-${file}`)];
    expect(vus).toEqual(files);
    await ensureVendor("echarts");
    expect(vus).toEqual(files);
  });

  it("un échec purge la mémoïsation : l'appel suivant réessaie", async () => {
    setVendorMap({});
    const vus = scriptsSimules(() => undefined, true);
    await expect(ensureVendor("mermaid")).rejects.toThrow(/Cannot load/);
    await expect(ensureVendor("mermaid")).rejects.toThrow(/Cannot load/);
    expect(vus).toHaveLength(2);
  });

  it("les scripts d'un groupe sont tous demandés avant le premier chargement ; Chart.js tient en un fichier", async () => {
    vi.resetModules();
    const frais = await import("../src/platform/vendor");
    const vus = scriptsSimules((src) => {
      if (src.includes("echarts.min")) w["echarts"] = {};
      if (src.includes("chart")) w["Chart"] = {};
    });
    const p = Promise.all([frais.ensureVendor("echarts"), frais.ensureVendor("chart")]);
    expect(vus.map((u) => u.split("/").pop())).toEqual(["echarts.min.js", ...LOCALES, "chart.js"]);
    await p;
    delete w["Chart"];
  });

  it("the groups ask for exactly the files the build copies", async () => {
    vi.resetModules();
    const fresh = await import("../src/platform/vendor");
    const asked = scriptsSimules(() => {
      for (const name of ["echarts", "mermaid", "hljs", "Chart"]) w[name] = {};
    });
    for (const group of ["mermaid", "highlight", "chart", "echarts"]) {
      for (const name of ["echarts", "mermaid", "hljs", "Chart"]) delete w[name];
      await fresh.ensureVendor(group);
    }
    delete w["Chart"];
    const keys = asked.map((url) => url.slice(url.indexOf("vendor/")));
    expect(new Set(keys)).toEqual(new Set(Object.keys(VENDOR_NPM)));
  });

  it("bibliothèque absente après chargement, groupe inconnu : rejet", async () => {
    scriptsSimules(() => undefined);
    await expect(ensureVendor("highlight")).rejects.toThrow(/not available/);
    await expect(ensureVendor("monaco")).rejects.toThrow(/Unknown vendor group/);
  });

  it("clé inconnue de la carte : rendue telle quelle", () => {
    setVendorMap({ "vendor/chart.js": "assets/chart-h.js" });
    expect(vendorUrl("static/vendor/chart.js")).toBe("assets/chart-h.js");
    expect(vendorUrl("vendor/absent.js")).toBe("vendor/absent.js");
  });
});
