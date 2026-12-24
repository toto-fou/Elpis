// SPDX-License-Identifier: MIT
/** apps/toolhost/src/files/routes.ts — routes de fichiers de l'éditeur (sandbox/routes_files.py), hors `pv` et `preview-token` (B2-05, jeton créé par main). */
import type { DefinitionRoute } from "../app";
import { routesArchives } from "./archives";
import { routesTravail } from "./travail";
import type { FilesContext } from "./common";
import { routesDownloadJobs } from "./download-jobs";
import { writeRoutes } from "./write";
import { routesLecture } from "./lecture";
import { routesOutils } from "./outils";
import { routesRecherche } from "./recherche";

export function routesFichiers(ctx: FilesContext): DefinitionRoute[] {
  return [
    ...routesLecture(ctx),
    ...routesDownloadJobs(ctx),
    ...writeRoutes(ctx),
    ...routesRecherche(ctx),
    ...routesOutils(),
    ...routesArchives(ctx),
    ...routesTravail(ctx),
  ];
}
