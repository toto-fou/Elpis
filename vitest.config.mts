// SPDX-License-Identifier: MIT
/** vitest.config.mts — tests TypeScript de l'espace de travail : un projet par espace de travail (apps/*, packages/*) et le projet web (frontend/). */
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";

import { defineConfig } from "vitest/config";

/** Un projet par espace de travail Node (apps/*, packages/*), nommé d'après son dossier. */
const ESPACES = ["apps", "packages"].flatMap((racine) =>
  readdirSync(path.join(import.meta.dirname, racine))
    .filter((nom) => existsSync(path.join(import.meta.dirname, racine, nom, "test")))
    .map((nom) => `${racine}/${nom}`),
);

export default defineConfig({
  test: {
    maxWorkers: 2,
    globalSetup: ["./vitest.mise-en-place.mts"],
    setupFiles: ["./vitest.garde-travail.mts"],
    testTimeout: 20_000,
    projects: [
      ...ESPACES.map((dossier) => ({
        extends: true as const,
        test: {
          name: path.basename(dossier),
          include: [`${dossier}/test/**/*.test.ts`],
          environment: "node" as const,
        },
      })),
      "./frontend/vitest.config.mts",
    ],
  },
});
