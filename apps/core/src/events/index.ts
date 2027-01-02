// SPDX-License-Identifier: MIT
/** apps/core/src/events/index.ts — event bus in memory, internal channel main → admin, restart needed. */
import type { CoreModule } from "../core-module";
export { brancherEvenements, urlMainInterne } from "./branchement";
export type { Evenements } from "./branchement";
export { lireStatutMain, readMain } from "./canal";
export { maskPreviewTokens, sharedLogPath, sharedLogWriter } from "./shared-log";
export { EmpreinteDemarrage, restartPaths } from "./redemarrage";
export { SOURCE_REDEMARRAGE } from "./restart-source";
export { guardRevalidation } from "./revalidation-guard";
export { SystemEvents } from "./systeme";
export type { Message } from "./systeme";

/** System events stream (`/api/system-events`); the bus itself is built by the base. */
export const module: CoreModule = { name: "events", routes: (ctx) => ctx.events.famille };
