// SPDX-License-Identifier: MIT
/** apps/core/src/familles/evenements.ts — module of the system events stream (`/api/system-events`), built by the base bus. */
import type { CoreModule } from "../core-module";

export const module: CoreModule = { name: "events", routes: (ctx) => ctx.evenements.famille };
