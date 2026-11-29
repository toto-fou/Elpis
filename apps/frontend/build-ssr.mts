// SPDX-License-Identifier: MIT
// apps/frontend/build-ssr.mts — bundle CommonJS autonome du rendu ECharts serveur (apps/frontend/dist/echarts-ssr.cjs), chargé par services/office/elpis_office/echarts_ssr.mts.
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

const ici = (chemin: string): string => fileURLToPath(new URL(chemin, import.meta.url));

await build({
  entryPoints: [ici("./src/features/chat/render/echarts-ssr.ts")],
  outfile: ici("./dist/echarts-ssr.cjs"),
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20",
  legalComments: "none",
  logLevel: "warning",
});
