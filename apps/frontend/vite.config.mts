// SPDX-License-Identifier: MIT
/** apps/frontend/vite.config.mts — builds the entries (chat, console, startup diagnosis) into apps/frontend/dist; apps/core/src/web/pages.ts reads its manifest. */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import vue from "@vitejs/plugin-vue";
import { defineConfig, type Plugin } from "vite";

import { adminFieldsPlugin } from "./admin-fields.mts";
import { precompression } from "./precompression.mts";
import { vendorElpis } from "./vendor.config.mts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const MONACO_DOMPURIFY_COPY =
  /[\\/]monaco-editor[\\/]esm[\\/]vs[\\/]base[\\/]browser[\\/]dompurify[\\/]dompurify\.js$/;

/** Monaco gets dompurify-monaco.ts instead of its own copy of DOMPurify (3.4.17, npm audit advisory); to remove once Monaco ships 3.4.19 or later. */
function dompurifyMonaco(): Plugin {
  const instance = fileURLToPath(new URL("src/features/editor/dompurify-monaco.ts", import.meta.url));
  return {
    name: "elpis-dompurify-monaco",
    enforce: "pre",
    async resolveId(source, importer, options) {
      if (!source.endsWith("dompurify/dompurify.js")) return null;
      const target = await this.resolve(source, importer, { ...options, skipSelf: true });
      return target && MONACO_DOMPURIFY_COPY.test(target.id) ? instance : null;
    },
  };
}

const VERSION = (
  JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string }
).version;

export default defineConfig({
  root: HERE,
  base: "./",
  publicDir: false,
  plugins: [vue(), dompurifyMonaco(), vendorElpis(), adminFieldsPlugin(), precompression()],
  resolve: {
    // Runtime build: every template is an SFC compiled at build time (apps/frontend/test/build/no-compiler.test.ts).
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
        webview: fileURLToPath(new URL("src/entries/webview.ts", import.meta.url)),
        // Written by the core inside the pages of the web preview: alone in its file, without any import.
        "webview-page": fileURLToPath(new URL("src/entries/webview-page.ts", import.meta.url)),
        // Each page's code apart from its entry: the page announces it with the other files instead of asking for it last.
        chat: fileURLToPath(new URL("src/components/root/App.vue", import.meta.url)),
        console: fileURLToPath(new URL("src/components/root/AppConsole.vue", import.meta.url)),
      },
      output: {
        codeSplitting: {
          groups: [
            { name: "socle", test: /node_modules[\\/](?:vue|@vue|marked|dompurify)[\\/]/ },
            // Zod with its no-evaluation setting: in place before any schema, whatever the order of the other files.
            { name: "zod", test: /node_modules[\\/]zod[\\/]|[\\/]platform[\\/]zod-no-eval\.ts$/ },
          ],
        },
      },
    },
  },
});
