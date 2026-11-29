// SPDX-License-Identifier: MIT
/** apps/frontend/vite.config.mts — build des entrées (chat, console, diagnostic de démarrage) dans apps/frontend/dist, manifeste lu par apps/core/src/web/pages.ts. */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";

import { adminFieldsPlugin } from "./champs-admin.mts";
import { precompression } from "./precompression.mts";
import { vendorElpis } from "./vendor.config.mts";

const ICI = fileURLToPath(new URL(".", import.meta.url));
const VERSION = (
  JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string }
).version;

export default defineConfig({
  root: ICI,
  base: "./",
  publicDir: false,
  plugins: [vue(), vendorElpis(), adminFieldsPlugin(), precompression()],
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
