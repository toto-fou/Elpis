// SPDX-License-Identifier: MIT
/** apps/core/src/familles/relais.ts — module of the sandbox relay routes, main only; the relay itself is built by the base. */
import type { CoreModule } from "../core-module";
import { familleJetonApercu } from "../relais";

export const module: CoreModule = {
  name: "relay",
  modes: ["main"],
  routes: (ctx) => {
    if (ctx.relais === undefined) throw new Error("relay missing in main");
    return [ctx.relais.famille, familleJetonApercu];
  },
};
