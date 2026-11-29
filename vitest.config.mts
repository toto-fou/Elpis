// SPDX-License-Identifier: MIT
/** vitest.config.mts — TypeScript tests of the workspace: one project per workspace (apps/*, packages/*), the tools project and the web project (apps/frontend/). */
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
    // A missing snapshot file fails the test; only `-u` writes one (vitest 5 would otherwise write it silently outside CI).
    update: "none",
    globalSetup: ["./vitest.mise-en-place.mts"],
    setupFiles: ["./vitest.garde-travail.mts"],
    // Skill tests see only the skills they write: no shipped library unless a test points APP_SHIPPED_SKILLS_DIR at one.
    env: { APP_SHIPPED_SKILLS_DIR: path.join(import.meta.dirname, "apps/core/test/no-shipped-skills") },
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
      "./apps/frontend/vitest.config.mts",
    ],
  },
});
