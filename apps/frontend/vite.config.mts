// SPDX-License-Identifier: MIT
/** apps/frontend/vite.config.mts — build des entrées (chat, console, diagnostic de démarrage) dans apps/frontend/dist, manifeste lu par apps/core/src/web/pages.ts. */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import vue from "@vitejs/plugin-vue";
import { defineConfig, type Plugin } from "vite";

import { adminFieldsPlugin } from "./champs-admin.mts";
import { precompression } from "./precompression.mts";
import { vendorElpis } from "./vendor.config.mts";

const ICI = fileURLToPath(new URL(".", import.meta.url));
const COPIE_DOMPURIFY_MONACO =
  /[\\/]monaco-editor[\\/]esm[\\/]vs[\\/]base[\\/]browser[\\/]dompurify[\\/]dompurify\.js$/;

/** Monaco reçoit dompurify-monaco.ts au lieu de sa copie de DOMPurify (3.4.17, avis npm audit) ; retrait quand Monaco embarque 3.4.19 ou plus. */
function dompurifyMonaco(): Plugin {
  const instance = fileURLToPath(new URL("src/features/editor/dompurify-monaco.ts", import.meta.url));
  return {
    name: "elpis-dompurify-monaco",
    enforce: "pre",
    async resolveId(source, importer, options) {
      if (!source.endsWith("dompurify/dompurify.js")) return null;
      const cible = await this.resolve(source, importer, { ...options, skipSelf: true });
      return cible && COPIE_DOMPURIFY_MONACO.test(cible.id) ? instance : null;
    },
  };
}

const VERSION = (
  JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string }
).version;

export default defineConfig({
  root: ICI,
  base: "./",
  publicDir: false,
  plugins: [vue(), dompurifyMonaco(), vendorElpis(), adminFieldsPlugin(), precompression()],
  resolve: {
    // Build runtime : tous les gabarits sont des SFC compilés au build (apps/frontend/test/build/sans-compilateur.test.ts).
    alias: [{ find: /^vue$/, replacement: "vue/dist/vue.runtime.esm-bundler.js" }],
  },
  define: {
    __PRODUCT_VERSION__: JSON.stringify(VERSION),
    __VUE_OPTIONS_API__: "true",
    __VUE_PROD_DEVTOOLS__: "false",
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: "false",
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    manifest: true,
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    target: "es2022",
    rolldownOptions: {
      input: {
        diagnostic: fileURLToPath(new URL("src/entries/diagnostic.ts", import.meta.url)),
        main: fileURLToPath(new URL("src/entries/main.ts", import.meta.url)),
        admin: fileURLToPath(new URL("src/entries/admin.ts", import.meta.url)),
      },
      output: {
        codeSplitting: {
          groups: [
            { name: "socle", test: /node_modules[\\/](?:vue|@vue|marked|dompurify)[\\/]/ },
            // Zod avec son réglage sans évaluation : posé avant tout schéma, quel que soit l'ordre des autres fichiers.
            { name: "zod", test: /node_modules[\\/]zod[\\/]|[\\/]platform[\\/]zod-sans-eval\.ts$/ },
          ],
        },
      },
    },
  },
});
