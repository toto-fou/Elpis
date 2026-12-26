// SPDX-License-Identifier: MIT
/** apps/frontend/build-ssr.mts — self-contained CommonJS bundle that draws a chart without a browser (apps/frontend/dist/echarts-ssr.cjs), loaded by the Office threads of the tool host. */
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

await build({
  entryPoints: [here("./src/features/chat/render/echarts-ssr.ts")],
  outfile: here("./dist/echarts-ssr.cjs"),
  bundle: true,
  minify: true,
  platform: "node",
  format: "cjs",
  target: "node24",
  legalComments: "none",
  logLevel: "warning",
});
