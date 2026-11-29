// SPDX-License-Identifier: MIT
/** apps/core/src/familles.ts — familles de routes du core, dans l'ordre d'enregistrement. */
import { creerFamilleInterface } from "./web/routes";
import type { MethodesConnexion } from "./web/routes";
import { familleSysteme } from "./web/http-routes";
import type { ModeApp } from "./mode";
import type { Famille } from "./routes";
import type { CoreModule } from "./core-module";
import { methodesPubliques } from "./identity/oidc/publique";

export function famillesParDefaut(mode: ModeApp, methodes?: MethodesConnexion): readonly Famille[] {
  return [familleSysteme, creerFamilleInterface(mode, methodes)];
}

export const module: CoreModule = {
  name: "default-routes",
  routes: (ctx) => famillesParDefaut(ctx.mode, async () => methodesPubliques(await ctx.activeProviders())),
};
