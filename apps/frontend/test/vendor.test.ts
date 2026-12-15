// SPDX-License-Identifier: MIT
/** apps/frontend/test/vendor.test.ts — chargement à la demande des bibliothèques UMD : URL hachée du build, mémoïsation, nouvel essai après un échec, groupe inconnu refusé. */
import { afterEach, describe, expect, it, vi } from "vitest";

import { setVendorMap, ensureVendor, vendorUrl } from "../src/platform/vendor";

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

describe("ensureVendor", () => {
  it("charge l'URL du build, une seule fois pour des appels concurrents", async () => {
    setVendorMap({
      "vendor/echarts.min.js": "http://x/assets/echarts-h.js",
      "vendor/echarts-langFR.js": "http://x/assets/fr-h.js",
    });
    const vus = scriptsSimules((src) => {
      if (src.includes("fr-h")) w["echarts"] = {};
    });
    await Promise.all([ensureVendor("echarts"), ensureVendor("echarts")]);
    expect(vus).toEqual(["http://x/assets/echarts-h.js", "http://x/assets/fr-h.js"]);
    await ensureVendor("echarts");
    expect(vus).toHaveLength(2);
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
      if (src.includes("langFR")) w["echarts"] = {};
      if (src.includes("chart")) w["Chart"] = {};
    });
    const p = Promise.all([frais.ensureVendor("echarts"), frais.ensureVendor("chart")]);
    expect(vus.map((u) => u.split("/").pop())).toEqual(["echarts.min.js", "echarts-langFR.js", "chart.js"]);
    await p;
    delete w["Chart"];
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
