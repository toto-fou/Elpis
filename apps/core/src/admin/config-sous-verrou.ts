// SPDX-License-Identifier: MIT
/** apps/core/src/admin/config-sous-verrou.ts — read-modify-write of config.json by the console, under `config.json.lock`. */
import type { Dict } from "@elpis/common";
import { sousVerrouConfigJson, writeConfigJson } from "@elpis/config";

import { readConfigToRewrite } from "../ops/config-file";
import { diffConfig } from "./config-diff";
import type { DiffConfig } from "./config-diff";

/** config.json read again under the lock, changed by `muter`, then written, unless it throws; gives what changed, for the security log. */
export async function modifierConfigJson(muter: (cfg: Dict) => void): Promise<DiffConfig> {
  return sousVerrouConfigJson(() => {
    const cfg = readConfigToRewrite();
    const before = structuredClone(cfg);
    muter(cfg);
    writeConfigJson(cfg);
    return diffConfig(before, cfg);
  });
}
