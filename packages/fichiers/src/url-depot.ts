// SPDX-License-Identifier: MIT
/** packages/fichiers/src/url-depot.ts — analyse d'une URL de dépôt Git (`amont`) et refus avant tout transfert (`RelayRefused`), sans accès réseau (feuille partagée). */
import { domainToASCII } from "node:url";

import { adresseIpOuNul, hostname, port, rstripPy, stripPy, urlsplit } from "@elpis/commun";
import type { UrlDecoupee } from "@elpis/commun";

/** Opération réseau refusée avant tout transfert (URL, schéma, dépôt). */
export class RelayRefused extends Error {
  override readonly name = "RelayRefused";
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

const SEGMENT_INTERDIT = /(^|\/)(\.|\.\.|%2e|%2e%2e|\.%2e|%2e\.)(\/|$)/iu;

/** `amont` : (`schéma://hôte[:port]`, dépôt, origine telle qu'écrite dans l'URL) d'une URL de dépôt, ou `RelayRefused`. */
export function amont(url: string): [string, string, string] {
  let p: UrlDecoupee;
  let n: number | null;
  try {
    p = urlsplit(stripPy(url || ""));
    n = port(p);
  } catch {
    throw new RelayRefused("malformed_url", "URL de dépôt mal formée");
  }
  if (p.scheme !== "http" && p.scheme !== "https")
    throw new RelayRefused(
      "scheme_not_relayed",
      `Schéma « ${p.scheme || "?"} » : seul Git sur HTTP(S) passe par le relais.`,
    );
  const arobase = p.netloc.lastIndexOf("@");
  const infos = arobase >= 0 ? p.netloc.slice(0, arobase) : null;
  const deux = infos === null ? -1 : infos.indexOf(":");
  const identifiants =
    infos !== null && Boolean(deux >= 0 ? infos.slice(0, deux) || infos.slice(deux + 1) : infos);
  const hote = hostname(p);
  if (identifiants || !hote || p.query || p.fragment)
    throw new RelayRefused("malformed_url", "URL de dépôt invalide (identifiants, requête ou hôte)");
  let depot = rstripPy(p.path, "/");
  if (depot.endsWith(".git")) depot = depot.slice(0, -4);
  if (!depot || SEGMENT_INTERDIT.test(depot) || /[\\\0\r\n\t ]/u.test(depot))
    throw new RelayRefused("malformed_url", "Chemin de dépôt invalide");
  let h = hote.toLowerCase();
  h = h.includes(":") ? `[${h}]` : h;
  const netloc = n ? `${h}:${n}` : h;
  const base = `${p.scheme}://${netloc}`;
  if (!memeCible(base, hote.toLowerCase(), n || (p.scheme === "https" ? 443 : 80)))
    throw new RelayRefused("malformed_url", "URL de dépôt invalide (identifiants, requête ou hôte)");
  return [base, depot, `${p.scheme}://${p.netloc}/`];
}

/** undici relit `base` en WHATWG : il doit y trouver le même hôte (même IP le cas échéant) et le même port, sinon l'épinglage DNS serait contourné. */
function memeCible(base: string, hote: string, portVoulu: number): boolean {
  if (!URL.canParse(base)) return false;
  const w = new URL(base);
  const hw = w.hostname.startsWith("[") ? w.hostname.slice(1, -1) : w.hostname;
  const a = adresseIpOuNul(hote);
  const b = adresseIpOuNul(hw);
  const meme =
    a !== null || b !== null
      ? a !== null && b !== null && a.version === b.version && a.valeur === b.valeur
      : hw === hote ||
        ([...hote].some((c) => c.charCodeAt(0) > 0x7f) && !/[%\s]/u.test(hote) && domainToASCII(hote) === hw);
  const defaut = w.protocol === "https:" ? 443 : 80;
  return meme && (w.port ? Number(w.port) : defaut) === portVoulu;
}
