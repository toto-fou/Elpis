// SPDX-License-Identifier: MIT
/** apps/frontend/src/platform/vendor.ts — UMD libraries loaded on demand (Mermaid, highlight.js, Chart.js, ECharts) from the build's hashed files. */
import { LANGUAGES } from "@elpis/i18n";

type VendorGroup = "mermaid" | "highlight" | "chart" | "echarts";

interface VendorGlobals {
  mermaid?: unknown;
  hljs?: unknown;
  echarts?: unknown;
  Chart?: unknown;
}

interface Group {
  readonly urls: readonly string[];
  ready(): boolean;
}

const globals = (): VendorGlobals => window as unknown as VendorGlobals;

const GROUPS: Readonly<Record<VendorGroup, Group>> = {
  mermaid: { urls: ["vendor/mermaid.min.js"], ready: () => !!globals().mermaid },
  highlight: { urls: ["vendor/highlight.min.js"], ready: () => !!globals().hljs },
  chart: { urls: ["vendor/chart.js"], ready: () => globals().Chart !== undefined },
  // ECharts carries English; the month names of the other languages come beside it.
  echarts: {
    urls: [
      "vendor/echarts.min.js",
      ...LANGUAGES.filter((l) => l.echarts !== "EN").map((l) => `vendor/echarts-lang${l.echarts}.js`),
    ],
    ready: () => !!globals().echarts,
  },
};

const pending = new Map<VendorGroup, Promise<void>>();
let vendorMap: Readonly<Record<string, string>> = {};

/** Map from the historical key to the hashed URL (`virtual:elpis-vendor`), set by the entry: this module stays loadable outside the build. */
export function setVendorMap(map: Readonly<Record<string, string>>): void {
  vendorMap = Object.freeze({ ...map });
}

/** Built (hashed) URL of a vendor file; the historical key as is when the build does not know it. */
export function vendorUrl(key: string): string {
  const clean = key.replace(/^static\//, "");
  return vendorMap[clean] ?? key;
}

function loadScript(url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const el = document.createElement("script");
    el.src = url;
    el.async = false;
    el.onload = () => resolve();
    el.onerror = () => reject(new Error("Cannot load " + url));
    document.head.appendChild(el);
  });
}

/** Loads a group once (scripts requested together, run in order; concurrent calls share it); a failure clears the memo. */
export function ensureVendor(name: string): Promise<void> {
  const group = (GROUPS as Readonly<Record<string, Group | undefined>>)[name];
  if (!group) return Promise.reject(new Error("Unknown vendor group: " + name));
  if (group.ready()) return Promise.resolve();
  const key = name as VendorGroup;
  const already = pending.get(key);
  if (already) return already;
  const p = Promise.all(group.urls.map((u) => loadScript(vendorUrl(u))))
    .then(() => {
      if (!group.ready()) throw new Error("Library not available after loading: " + name);
    })
    .catch((err: unknown) => {
      pending.delete(key);
      throw err;
    });
  pending.set(key, p);
  return p;
}
