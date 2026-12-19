// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/registre-toolhost.ts — registre des routes REST servies par l'hôte d'outils (`/api/sandbox/*`, `/api/terminal/*`) : méthode, chemin, corps, réponse de succès ; hors main, donc registre à part. */
import { motif } from "./registre";
import type { ContratToolhost } from "./contrat";
export type { ContratToolhost } from "./contrat";

import { routes as bacFichiers } from "./routes/toolhost/bac-fichiers";
import { routes as bacInstantanes } from "./routes/toolhost/bac-instantanes";
import { routes as bacOffice } from "./routes/toolhost/bac-office";
import { routes as sandboxGit } from "./routes/toolhost/sandbox-git";
import { routes as bacTerminal } from "./routes/toolhost/bac-terminal";

/** Domain lists in assembly order, as for `CONTRATS_REST`. */
export const CONTRATS_REST_TOOLHOST: readonly ContratToolhost[] = [
  bacFichiers,
  bacInstantanes,
  bacOffice,
  sandboxGit,
  bacTerminal,
].flatMap((routes) => routes);

const MOTIFS = CONTRATS_REST_TOOLHOST.map((r) => ({
  r,
  re: motif(r.chemin),
  statique: !r.chemin.includes(":"),
}));

/** Contrat d'une requête concrète de l'hôte (chaîne de requête ignorée) ; un chemin fixe l'emporte sur un chemin paramétré. */
export function contratToolhostDe(methode: string, url: string): ContratToolhost | undefined {
  const chemin = url.split("?")[0] ?? url;
  const candidats = MOTIFS.filter((m) => m.r.methode === methode && m.re.test(chemin));
  return (candidats.find((m) => m.statique) ?? candidats[0])?.r;
}
