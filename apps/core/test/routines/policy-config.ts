// SPDX-License-Identifier: MIT
/** apps/core/test/routines/policy-config.ts — a temporary config.json holding a `routines` section, for the tests that need a given slots or wait policy. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { invalidateConfigCache, surchargerConfig } from "@elpis/config";

/** config.json now holds `routines: section`; the returned function restores the previous file. */
export function useRoutinesPolicy(section: Record<string, unknown>): () => void {
  const root = mkdtempSync(join(tmpdir(), "elpis-routines-policy-"));
  const file = join(root, "config.json");
  writeFileSync(file, JSON.stringify({ routines: section }));
  const restore = surchargerConfig({ CONFIG_JSON_PATH: file });
  invalidateConfigCache();
  return () => {
    restore();
    invalidateConfigCache();
    rmSync(root, { recursive: true, force: true });
  };
}
