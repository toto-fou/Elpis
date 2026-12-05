// SPDX-License-Identifier: MIT
/** apps/core/src/events/restart-source.ts — settings read at boot and the typed view of config.json then and now: the "restart needed" source of main. */
import { bootConfigFile, config, configFile, HOT_RELOAD_PATHS, HOT_RELOAD_PREFIXES } from "@elpis/config";

import type { SourceRedemarrage } from "./redemarrage";

export const SOURCE_REDEMARRAGE: SourceRedemarrage = {
  get lectures() {
    return config.BOOT_READ_PATHS;
  },
  prefixesChauds: HOT_RELOAD_PREFIXES,
  cheminsChauds: HOT_RELOAD_PATHS,
  brutDemarrage: bootConfigFile,
  vueCourante: configFile,
};
