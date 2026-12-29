// SPDX-License-Identifier: MIT
/** apps/toolhost/src/routes.ts — declares the routes of the tool host, their access spelled in the file that serves them. */
import type { Traitement } from "@elpis/http";

import type { AccesToolhost, DefinitionRoute } from "./app";

/** Builder of the routes under one access: `routesOf("enveloppe")`. */
export function routesOf(
  acces: AccesToolhost,
): (methode: DefinitionRoute["methode"], chemin: string, traiter: Traitement) => DefinitionRoute {
  return (methode, chemin, traiter) => ({ methode, chemin, processus: ["toolhost"], acces, traiter });
}
