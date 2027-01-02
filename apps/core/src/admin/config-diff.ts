// SPDX-License-Identifier: MIT
/** apps/core/src/admin/config-diff.ts — leaf by leaf difference of two config.json for the security log, secrets masked at any depth (keys, `env`, `headers`, command lines, URLs) and long values summarised. */
import { createHash } from "node:crypto";

import { estDict, suffixSignatureJson } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { estSecretMasque, sameValue } from "./config";
import {
  isCommandKey,
  isSecretContainer,
  maskedAt,
  presentedArgv,
  presentedText,
  secretLevel,
} from "./config-secrets";

export const DIFF_MAX = 50;
/** Budget of the serialised changes (UTF-8 bytes): the log line stays under 4096 bytes with its envelope. */
export const DIFF_OCTETS_MAX = 3000;
const LONGUEUR_MAX = 200;
/** Masking: 2 = any non-empty value, 1 = non-empty texts, lists and objects, 0 = none. */
type Niveau = 0 | 1 | 2;

interface ChangementConfig {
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

/** Presentable copy: at any depth, secrets masked according to their key, `env`/`headers` values masked, command lines and URLs cleaned. */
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

/** Presentable value: a secret masked according to its level, else cleaned; if long, reduced to its length and fingerprint; absence seen as null. */
function presenter(v: unknown, niveau: Niveau, parties: readonly string[]): unknown {
  if (v === undefined) return null;
  const propre = niveau ? maskedAt(v, niveau) : nettoyer(v, parties, isSecretContainer(parties.at(-1)));
  const texte = fingerprintText(propre);
  if (texte.length <= LONGUEUR_MAX) return propre;
  const len = typeof propre === "string" ? propre.length : texte.length;
  return { len, sha256: createHash("sha256").update(texte, "utf8").digest("hex").slice(0, 12) };
}

/** Dotted path cut at the first known secret (the keys of the MCP bridge client tokens are tokens) or at the first secret key followed by a sub-key, limited to `LONGUEUR_MAX` characters. */
export function cheminLisible(parties: readonly string[]): string {
  const n = parties.findIndex(
    (_, i) =>
      estSecretMasque(parties.slice(0, i + 1)) ||
      (i < parties.length - 1 && secretLevel(parties.slice(0, i + 1), isSecretContainer(parties[i - 1])) > 0),
  );
  const p = (n < 0 ? parties : parties.slice(0, n + 1)).join(".");
  return p.length <= LONGUEUR_MAX ? p : `${p.slice(0, LONGUEUR_MAX)}…`;
}

/** At most `DIFF_MAX` changes and `DIFF_OCTETS_MAX` bytes, in order; the rest counted in `more`. */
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

/** Walk of the dicts; a secret (known, or a secret name whose value is an object) is compared as a whole, its keys never written; under `env`/`headers`, each value masked. */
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

/** Changes between two configs (dicts walked, lists and scalars compared as a whole, shown masked): bounded in number and in bytes, the rest counted in `more`. */
export function diffConfig(avant: Dict, apres: Dict): DiffConfig {
  const tous: ChangementConfig[] = [];
  parcourir(avant, apres, [], false, tous);
  return plafonner(tous);
}
