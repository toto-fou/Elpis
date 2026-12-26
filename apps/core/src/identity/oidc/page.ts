// SPDX-License-Identifier: MIT
/** apps/core/src/identity/oidc/page.ts — page de retour sans script (rafraîchissement immédiat et lien), ses en-têtes, le cookie de liaison et l'adresse de la console calculée depuis la configuration. */
import { httpsPorts } from "@elpis/config";
import type { FastifyRequest } from "fastify";

import { escapeHtml } from "../../web/html";
import { currentLanguage, t } from "../../language";
import { decouperHotePort } from "../../web/urls-publiques";
import { COOKIE_LIAISON, DUREE_FLUX_S } from "./flux";
import type { CibleFlux } from "./flux";

/** Vrai si le nom d'hôte de la requête n'est pas celui de l'adresse publique réglée. */
export function hoteNonCanonique(req: FastifyRequest, publicUrl: string): boolean {
  return decouperHotePort((req.host ?? "").toLowerCase())[0] !== new URL(publicUrl).hostname.toLowerCase();
}

/** Politique de la page : aucune ressource, aucun script, aucun cadre ; le rafraîchissement par `meta` n'est pas régi par elle. */
export const ENTETES_RETOUR = {
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "content-security-policy":
    "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
} as const;

function minimalPage(head: string, body: string): string {
  return `<!doctype html>\n<html lang="${escapeHtml(currentLanguage())}"><head><meta charset="utf-8"><meta name="referrer" content="no-referrer">${head}<title>${escapeHtml(t("pages:sign_in.title"))}</title></head><body><p>${body}</p></body></html>\n`;
}

/** Minimal page that leads to `target`: immediate `meta refresh` and a link, no script. */
export function returnPage(target: string): string {
  const url = escapeHtml(target);
  return minimalPage(
    `<meta http-equiv="refresh" content="0;url=${url}">`,
    `<a href="${url}">${escapeHtml(t("pages:sign_in.continue"))}</a>`,
  );
}

/** End of a provider's trial: nothing follows, the tab can be closed. */
export function trialDonePage(): string {
  return minimalPage("", escapeHtml(t("pages:sign_in.trial_done")));
}

/** Cookie de liaison du navigateur au flux : `__Host-`, HttpOnly, Secure, SameSite=Lax, dix minutes. */
export function enteteLiaison(secret: string): string {
  return `${COOKIE_LIAISON}=${secret}; Path=/; Max-Age=${DUREE_FLUX_S}; HttpOnly; Secure; SameSite=Lax`;
}

/** Adresse de la console : l'hôte de `auth.public_url` et le port HTTPS de la console réglé, jamais l'hôte de la requête. */
function adresseConsole(publicUrl: string): string {
  const u = new URL(publicUrl);
  const port = httpsPorts().admin;
  return `https://${u.hostname}${port === 443 ? "" : `:${port}`}/admin`;
}

/** Adresse où mène une connexion réussie : la page d'accueil (avec la suite OAuth éventuelle) ou la console. */
export function cibleDeRetour(publicUrl: string, cible: CibleFlux, oauthNext: string | null): string {
  if (cible === "console") return adresseConsole(publicUrl);
  return oauthNext === null ? "/" : `/?oauth_next=${encodeURIComponent(oauthNext)}`;
}
