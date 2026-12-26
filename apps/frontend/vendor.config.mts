// SPDX-License-Identifier: MIT
/** apps/frontend/vendor.config.mts — UMD bundles loaded on demand (`ensureVendor`): files of the npm packages, emitted with a hash by Vite. */
import { existsSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import type { Plugin } from "vite";

import languages from "../../packages/i18n/languages.json" with { type: "json" };

/** Key `vendor/…` (the one of apps/frontend/src/platform/vendor.ts) → npm package and distributed file, copied as is. */
export const VENDOR_NPM: Readonly<Record<string, readonly [name: string, file: string]>> = {
  "vendor/mermaid.min.js": ["mermaid", "dist/mermaid.min.js"],
  "vendor/highlight.min.js": ["@highlightjs/cdn-assets", "highlight.min.js"],
  "vendor/chart.js": ["chart.js", "dist/chart.umd.js"],
  "vendor/echarts.min.js": ["echarts", "dist/echarts.min.js"],
  ...Object.fromEntries(
    languages
      .filter((l) => l.echarts !== "EN")
      .map((l) => [`vendor/echarts-lang${l.echarts}.js`, ["echarts", `i18n/lang${l.echarts}.js`] as const]),
  ),
};

const HERE = dirname(fileURLToPath(import.meta.url));
const MODULE = "virtual:elpis-vendor";

/** Folder of an installed package, looked up like Node (node_modules of the parents) without going through its `exports` field. */
export function packageFolder(name: string, from = HERE): string {
  for (let d = from; ; d = dirname(d)) {
    const candidate = join(d, "node_modules", name);
    if (existsSync(join(candidate, "package.json"))) return candidate;
    if (dirname(d) === d) throw new Error(`npm package not found: ${name}`);
  }
}

/** `virtual:elpis-vendor`: map from key to the URL of the hashed asset, the code itself left out of the entry. */
export function vendorElpis(): Plugin {
  const resolved = join(HERE, "virtual-elpis-vendor.js");
  return {
    name: "elpis-vendor",
    resolveId: (id) => (id === MODULE ? resolved : null),
    load(id) {
      if (id !== resolved) return null;
      const keys = Object.keys(VENDOR_NPM);
      const imports = keys.map((key, i) => {
        const [name, file] = VENDOR_NPM[key] ?? ["", ""];
        const target = relative(HERE, join(packageFolder(name), file))
          .split("\\")
          .join("/");
        return `import u${i} from ${JSON.stringify("./" + target + "?url")};`;
      });
      const entries = keys.map((key, i) => `  ${JSON.stringify(key)}: u${i},`);
      return `${imports.join("\n")}\nexport default {\n${entries.join("\n")}\n};\n`;
    },
  };
}
