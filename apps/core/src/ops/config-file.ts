// SPDX-License-Identifier: MIT
/** apps/core/src/ops/config-file.ts — config.json read back before a page or a task rewrites it. */
import { HttpError } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { CONFIG_ILLISIBLE, lireConfigDisque } from "@elpis/config";

/** config.json to rewrite: unreadable = 500, never overwritten by an empty config. */
export function readConfigToRewrite(): Dict {
  const cfg = lireConfigDisque();
  if (cfg === null) throw new HttpError(500, CONFIG_ILLISIBLE);
  return cfg;
}
