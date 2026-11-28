// SPDX-License-Identifier: MIT
/** packages/sandbox/src/regle-git.ts — règle Git d'un profil réseau (portées, clé de serveur, couverture d'un dépôt), fonctions pures sans agent ni relais (feuille partagée). */
import type { ProfilReseau } from "@elpis/sandbox/shared";

import { warnNameOnly } from "../../common/src/trace";
import { amont, RelayRefused } from "./url-depot";

/** Portée d'un compte Git ou d'un serveur choisi : `hôte[:port]` que joint le relais, chemin d'organisation ou de dépôt (`""` : tout le serveur), comparé à la casse près pour un service générique (`exact`). */
export interface PorteeGit {
  readonly host: string;
  readonly path: string;
  readonly exact?: boolean;
}

/** Règle Git du profil réseau d'un bac : tous les dépôts, ou ceux que couvre une portée (serveurs choisis par l'administrateur, comptes Git du compte). */
export type RegleGit =
  | { readonly acces: "all" }
  | { readonly acces: "servers" | "accounts"; readonly portees: readonly PorteeGit[] };

/** Portée d'un serveur choisi (`hôte[:port][/chemin]`, déjà en forme). */
function porteeServeur(serveur: string): PorteeGit {
  const barre = serveur.indexOf("/");
  return barre < 0
    ? { host: serveur, path: "" }
    : { host: serveur.slice(0, barre), path: serveur.slice(barre + 1), exact: true };
}

/** Règle Git d'un profil ; « comptes » : portées des comptes Git du compte, lues par `porteesDesComptes` (aucune en cas de panne). */
export async function regleDuProfil(
  profil: Pick<ProfilReseau, "git_access" | "git_servers">,
  porteesDesComptes: () => Promise<readonly PorteeGit[]>,
): Promise<RegleGit> {
  if (profil.git_access === "all") return { acces: "all" };
  if (profil.git_access === "servers")
    return { acces: "servers", portees: profil.git_servers.map(porteeServeur) };
  let portees: readonly PorteeGit[];
  try {
    portees = await porteesDesComptes();
  } catch {
    portees = [];
  }
  return { acces: "accounts", portees };
}

const SEGMENT_SIMPLE = /^[A-Za-z0-9._~-]+$/u;

/** `hôte[:port]` d'un serveur Git, sans la casse et sans le port par défaut du schéma (443 en HTTPS, 80 en HTTP ; sans schéma, l'un ou l'autre). */
export function cleServeurGit(cle: string, schema?: "http" | "https"): string {
  const t = cle.toLowerCase();
  const m = /^(.+):(443|80)$/u.exec(t);
  if (m === null) return t;
  return schema === undefined || schema === (m[2] === "443" ? "https" : "http") ? (m[1] ?? t) : t;
}

/** Le dépôt `url` est couvert par la règle : même `hôte[:port]` que joint le relais (port par défaut du schéma écrit ou non), et, pour une portée à chemin, un chemin de segments simples égal au sien ou en dessous (frontière de segment ; sans la casse, sauf portée `exact`). */
export function regleCouvre(regle: RegleGit, url: string): boolean {
  if (regle.acces === "all") return true;
  let base: string;
  let depot: string;
  try {
    [base, depot] = amont(url);
  } catch (e) {
    if (!(e instanceof RelayRefused)) warnNameOnly("[git] repository url not parsed, not covered", e);
    return false;
  }
  const schema = base.startsWith("https://") ? "https" : "http";
  const hote = cleServeurGit(base.slice(schema.length + 3), schema);
  const chemin = depot.replace(/^\/+/u, "");
  const simple = chemin.split("/").every((x) => SEGMENT_SIMPLE.test(x) && x !== "." && x !== "..");
  return regle.portees.some((p) => {
    if (cleServeurGit(p.host, schema) !== hote) return false;
    if (p.path === "") return true;
    if (!simple) return false;
    const [portee, lu] = p.exact ? [p.path, chemin] : [p.path.toLowerCase(), chemin.toLowerCase()];
    return lu === portee || lu.startsWith(`${portee}/`);
  });
}
