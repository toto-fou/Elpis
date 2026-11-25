// SPDX-License-Identifier: MIT
/** apps/core/src/evenements/source-redemarrage.ts — settings read at boot and current view of config.json: the "restart needed" source of main. */
import { bootRaw, config, configView, HOT_RELOAD_PATHS, HOT_RELOAD_PREFIXES } from "@elpis/config";

import type { SourceRedemarrage } from "./redemarrage";

export const SOURCE_REDEMARRAGE: SourceRedemarrage = {
  get lectures() {
    return config.BOOT_READ_PATHS;
  },
  prefixesChauds: HOT_RELOAD_PREFIXES,
  cheminsChauds: HOT_RELOAD_PATHS,
  brutDemarrage: bootRaw,
  vueCourante: configView,
};
