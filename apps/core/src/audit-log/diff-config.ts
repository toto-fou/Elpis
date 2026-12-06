// SPDX-License-Identifier: MIT
/** apps/core/src/audit-log/diff-config.ts — différence feuille par feuille de deux config.json pour le journal de sécurité, secrets masqués à toute profondeur (clés, `env`, `headers`, lignes de commande, URL) et valeurs longues résumées. */
import { createHash } from "node:crypto";

import { estDict, suffixSignatureJson } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { estSecretMasque, sameValue } from "../admin/config";
import {
  isCommandKey,
  isSecretContainer,
  maskedAt,
  presentedArgv,
  presentedText,
  secretLevel,
} from "../admin/config-secrets";

export const DIFF_MAX = 50;
/** Budget des changements sérialisés (octets UTF-8) : la ligne du journal reste sous 4096 octets avec son enveloppe. */
export const DIFF_OCTETS_MAX = 3000;
const LONGUEUR_MAX = 200;
/** Masquage : 2 = toute valeur non vide, 1 = textes, listes et objets non vides, 0 = aucun. */
type Niveau = 0 | 1 | 2;

export interface ChangementConfig {
  path: string;
  before: unknown;
  after: unknown;
}

export interface DiffConfig {
  changes: ChangementConfig[];
  more?: number;
}

/** Text a value is measured and fingerprinted by: sorted keys and spaced separators, so a fingerprint compares with those of the stored entries. */
const fingerprintText = (v: unknown): string => suffixSignatureJson(v);
const octets = (v: unknown): number => Buffer.byteLength(JSON.stringify(v), "utf8");

/** Copie présentable : à toute profondeur, secrets masqués selon leur clé, valeurs de `env`/`headers` masquées, lignes de commande et URL nettoyées. */
function nettoyer(v: unknown, parties: readonly string[], sousConteneur = false): unknown {
  if (estDict(v))
    return Object.fromEntries(
      Object.entries(v).map(([k, x]) => {
        const p = [...parties, k];
        const n = secretLevel(p, sousConteneur);
        return [k, n ? maskedAt(x, n) : nettoyer(x, p, isSecretContainer(k))];
      }),
    );
  if (sousConteneur) return maskedAt(v, 2);
  const commande = isCommandKey(parties.at(-1));
  if (typeof v === "string") return presentedText(v, commande);
  if (!Array.isArray(v)) return v;
  if (commande && v.every((x) => typeof x === "string")) return presentedArgv(v);
  return v.map((x) => nettoyer(x, parties));
}

/** Valeur présentable : secret masqué selon son niveau, sinon nettoyée ; longue, réduite à sa longueur et son empreinte ; absence vue comme null. */
function presenter(v: unknown, niveau: Niveau, parties: readonly string[]): unknown {
  if (v === undefined) return null;
  const propre = niveau ? maskedAt(v, niveau) : nettoyer(v, parties, isSecretContainer(parties.at(-1)));
  const texte = fingerprintText(propre);
  if (texte.length <= LONGUEUR_MAX) return propre;
  return { len: texte.length, sha256: createHash("sha256").update(texte, "utf8").digest("hex").slice(0, 12) };
}

/** Chemin pointé coupé au premier secret connu (les clés des jetons clients du pont MCP sont des jetons) ou à la première clé de secret suivie d'une sous-clé, borné à `LONGUEUR_MAX` caractères. */
export function cheminLisible(parties: readonly string[]): string {
  const n = parties.findIndex(
    (_, i) =>
      estSecretMasque(parties.slice(0, i + 1)) ||
      (i < parties.length - 1 && secretLevel(parties.slice(0, i + 1), isSecretContainer(parties[i - 1])) > 0),
  );
  const p = (n < 0 ? parties : parties.slice(0, n + 1)).join(".");
  return p.length <= LONGUEUR_MAX ? p : `${p.slice(0, LONGUEUR_MAX)}…`;
}

/** Au plus `DIFF_MAX` changements et `DIFF_OCTETS_MAX` octets, dans l'ordre ; le reste compté dans `more`. */
function plafonner(tous: readonly ChangementConfig[]): DiffConfig {
  const changes: ChangementConfig[] = [];
  let total = 0;
  for (const c of tous) {
    const n = octets(c) + 1;
    if (changes.length >= DIFF_MAX || total + n > DIFF_OCTETS_MAX) break;
    changes.push(c);
    total += n;
  }
  const more = tous.length - changes.length;
  return more ? { changes, more } : { changes };
}

/** Parcours des dicts ; un secret (connu, ou nom de secret dont la valeur est un objet) est comparé en bloc, ses clés jamais écrites ; sous `env`/`headers`, chaque valeur masquée. */
function parcourir(
  avant: unknown,
  apres: unknown,
  parties: string[],
  sousConteneur: boolean,
  sortie: ChangementConfig[],
): void {
  const cle = parties.at(-1);
  const niveau = cle === undefined ? 0 : secretLevel(parties, sousConteneur);
  const dA = estDict(avant);
  const dB = estDict(apres);
  const dictContreAbsent = (dA && apres === undefined) || (dB && avant === undefined);
  const plein = (dA && Object.keys(avant).length > 0) || (dB && Object.keys(apres).length > 0);
  if (!niveau && ((dA && dB) || (dictContreAbsent && plein))) {
    const a = dA ? avant : {};
    const b = dB ? apres : {};
    for (const k of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort())
      parcourir(a[k], b[k], [...parties, k], isSecretContainer(cle), sortie);
    return;
  }
  if (avant === undefined && apres === undefined) return;
  if (avant !== undefined && apres !== undefined && sameValue(avant, apres)) return;
  sortie.push({
    path: cheminLisible(parties),
    before: presenter(avant, niveau, parties),
    after: presenter(apres, niveau, parties),
  });
}

/** Changements entre deux configs (dicts parcourus, listes et scalaires comparés en bloc, présentés masqués) : bornés en nombre et en octets, le reste compté dans `more`. */
export function diffConfig(avant: Dict, apres: Dict): DiffConfig {
  const tous: ChangementConfig[] = [];
  parcourir(avant, apres, [], false, tous);
  return plafonner(tous);
}
