// SPDX-License-Identifier: MIT
/** tools/lint.mts — ESLint in three runs, as the whole repository no longer fits in 4 GB of memory at once; its options are passed on (`npm run lint -- --fix`). */
import { spawnSync } from "node:child_process";

const RUNS = [
  ["apps/frontend"],
  ["apps/core"],
  [
    ...["apps", "packages", "services/browser/src", "services/browser/test", "services/browser/scripts"],
    ...["tools/*.mts", "--ignore-pattern", "apps/{core,frontend}/**"],
  ],
];
const ESLINT = [
  "--max-old-space-size=4096",
  "node_modules/eslint/bin/eslint.js",
  "--no-error-on-unmatched-pattern",
];

const failures = RUNS.filter(
  (run) =>
    spawnSync(process.execPath, [...ESLINT, ...process.argv.slice(2), ...run], { stdio: "inherit" })
      .status !== 0,
);
process.exitCode = failures.length > 0 ? 1 : 0;
