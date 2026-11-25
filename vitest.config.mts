// SPDX-License-Identifier: MIT
/** vitest.config.mts — tests TypeScript de l'espace de travail : un projet par espace de travail (apps/*, packages/*), le projet tools et le projet web (frontend/). */
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";

import { defineConfig } from "vitest/config";

/** One project per Node workspace that has a test folder, named after its folder. */
const WORKSPACES = ["apps", "packages"].flatMap((root) =>
  readdirSync(path.join(import.meta.dirname, root))
    .filter((name) => existsSync(path.join(import.meta.dirname, root, name, "test")))
    .map((name) => `${root}/${name}`),
);

export default defineConfig({
  test: {
    maxWorkers: 2,
    globalSetup: ["./vitest.mise-en-place.mts"],
    setupFiles: ["./vitest.garde-travail.mts"],
    testTimeout: 20_000,
    projects: [
      ...[...WORKSPACES, "tools"].map((dir) => ({
        extends: true as const,
        test: {
          name: path.basename(dir),
          include: [`${dir}/test/**/*.test.ts`],
          environment: "node" as const,
        },
      })),
      "./frontend/vitest.config.mts",
    ],
  },
});
