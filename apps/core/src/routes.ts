// SPDX-License-Identifier: MIT
/** apps/core/src/routes.ts — routes du core : process main ou admin, accès du core, console jamais montée dans main (montage par @elpis/http). */
import type {
  DefinitionRoute as DefinitionRouteHttp,
  Famille as FamilleHttp,
  Gardes as GardesHttp,
  Traitement,
  VerificationRoute,
} from "@elpis/http";

import type { ModeApp } from "./mode";

export type { RouteMontee, Traitement, TraitementWs } from "@elpis/http";

/** `loopback` : boucle locale ; `service` : jeton du toolhost ; `interne` : main ↔ admin, boucle locale et jeton interne. */
export type Acces = "public" | "session" | "staff" | "admin" | "loopback" | "service" | "interne";

declare module "@elpis/http" {
  /** Accès du core, vus dans `app.elpis.routes`. */
  interface AccesConnus {
    public: true;
    session: true;
    staff: true;
    admin: true;
    loopback: true;
    service: true;
    interne: true;
  }
}

export type DefinitionRoute = DefinitionRouteHttp<ModeApp, Acces>;
export type Famille = FamilleHttp<ModeApp, Acces>;
export type Gardes = GardesHttp<Acces>;

/** Builder of a family's routes, its process and access spelled at its creation: `routesOf(["admin"], "admin")`. */
export function routesOf(
  processus: readonly ModeApp[],
  acces: Acces,
): (methode: DefinitionRoute["methode"], chemin: string, traiter: Traitement) => DefinitionRoute {
  return (methode, chemin, traiter) => ({ methode, chemin, processus, acces, traiter });
}

/** Route de la console : jamais dans main, sauf le canal interne de process à process. */
function estRouteAdministration(chemin: string): boolean {
  const admin = chemin === "/api/admin" || chemin.startsWith("/api/admin/");
  return admin && !chemin.startsWith("/api/admin/internal/");
}

/** Refus de monter une route de la console dans main. */
export function verificationDuMode(mode: ModeApp): VerificationRoute<ModeApp, Acces> {
  return (famille, route) => {
    if (mode === "main" && estRouteAdministration(route.chemin)) {
      throw new Error(`route ${route.chemin} (${famille.nom}): an admin route is never mounted in main`);
    }
  };
}
