// SPDX-License-Identifier: MIT
/** apps/core/src/relay/apercu.ts — jeton d'URL de l'aperçu « Web » (`/api/sandbox/pv|pvs/<jeton>/…`), port de preview_token.py. */
import { createHash, createHmac } from "node:crypto";

import { integerFromText } from "@elpis/common";
import { config } from "@elpis/config";
import { routeIntrouvable } from "@elpis/http";
import { egauxEnTempsConstant } from "@elpis/security";

import { utilisateur } from "../accounts/routes";
import type { Famille } from "../routes";
import { CHEMIN_JETON_APERCU, PREVIEW_PREFIXES } from "./chemins";

export const TTL_S = 3600;

/** `_no_cache` des routes du bac à sable. */
const SANS_CACHE = {
  "cache-control": "no-cache, no-store, must-revalidate",
  pragma: "no-cache",
  expires: "0",
};

export interface OptionsJeton {
  secret?: string;
  maintenant?: number;
}

function cle(secret: string): Buffer {
  return createHash("sha256")
    .update(Buffer.concat([Buffer.from("elpis-preview-token\0", "utf8"), Buffer.from(secret, "utf8")]))
    .digest();
}

function signature(corps: string, secret: string): string {
  return createHmac("sha256", cle(secret)).update(corps, "utf8").digest("hex").slice(0, 32);
}

/** The only form a signature can take: 32 lowercase hexadecimal characters. */
const SIGNATURE_FORM = /^[0-9a-f]{32}$/u;

/** True when `sig` is the expected signature; any other form is refused before the constant-time comparison of two equal-length texts. */
function isSignatureValid(sig: string, expected: string): boolean {
  return (
    SIGNATURE_FORM.test(sig) &&
    egauxEnTempsConstant(Buffer.from(sig, "latin1"), Buffer.from(expected, "latin1"))
  );
}

/** `(jeton, expiration epoch)`, signé avec la clé dérivée du secret de session. */
export function makePreviewToken(userId: number, ttl = TTL_S, options: OptionsJeton = {}): [string, number] {
  const exp = Math.floor(options.maintenant ?? Date.now() / 1000) + Math.trunc(ttl);
  const corps = `${userId}-${exp}`;
  return [`${corps}-${signature(corps, options.secret ?? config.SESSION_SECRET)}`, exp];
}

/** The number a token field spells exactly as `String(n)` writes it (ASCII digits, no sign, no leading zero), `null` otherwise: the signature covers that spelling only. */
function wholeNumber(text: string): number | null {
  const n = integerFromText(text);
  return n !== undefined && n >= 0 && String(n) === text ? n : null;
}

/** Identifier of the token, or `null` (shape, signature, expired); a signature that is not in the canonical form is refused. */
export function checkPreviewToken(jeton: string, options: OptionsJeton = {}): number | null {
  const parties = jeton.split("-");
  if (parties.length !== 3) return null;
  const [uidTexte = "", expTexte = "", sig = ""] = parties;
  const uid = wholeNumber(uidTexte);
  const exp = wholeNumber(expTexte);
  if (uid === null || exp === null) return null;
  const secret = options.secret ?? config.SESSION_SECRET;
  if (!isSignatureValid(sig, signature(`${uid}-${exp}`, secret))) return null;
  if (exp < (options.maintenant ?? Date.now() / 1000)) return null;
  return uid;
}

/** Propriétaire d'un chemin d'aperçu (décodé) d'après le jeton de son premier segment. */
export function previewPathUid(chemin: string, options: OptionsJeton = {}): number | null {
  for (const p of PREVIEW_PREFIXES) {
    if (chemin.startsWith(p)) return checkPreviewToken(chemin.slice(p.length).split("/")[0] ?? "", options);
  }
  return null;
}

/** Instant d'émission du jeton d'un chemin d'aperçu (expiration moins la durée de validité) ; à n'appeler qu'après `previewPathUid`. */
export function previewPathIssuedAt(chemin: string): number | null {
  for (const p of PREVIEW_PREFIXES) {
    if (!chemin.startsWith(p)) continue;
    const exp = Number((chemin.slice(p.length).split("/")[0] ?? "").split("-")[1]);
    return Number.isFinite(exp) ? exp - TTL_S : null;
  }
  return null;
}

/** `GET /api/sandbox/preview-token` servi par main (jamais relayé) ; autre méthode : 405 de Starlette décidé avant le corps, jamais relayée. */
export const familleJetonApercu: Famille = {
  nom: "jeton-apercu",
  routes: [
    {
      methode: "GET",
      chemin: CHEMIN_JETON_APERCU,
      processus: ["main"],
      acces: "session",
      traiter: (requete, reponse) => {
        const [token, expires] = makePreviewToken(utilisateur(requete));
        void reponse.headers(SANS_CACHE);
        return { token, expires };
      },
    },
    {
      // Without it these methods would fall to the relay's `/api/sandbox/*` wildcard and be forwarded to the tool host.
      methode: ["HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      chemin: CHEMIN_JETON_APERCU,
      processus: ["main"],
      acces: "public",
      corps: { limite: 0, avant: () => false },
      traiter: routeIntrouvable,
    },
  ],
};
