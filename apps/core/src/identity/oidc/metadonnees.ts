// SPDX-License-Identifier: MIT
/** apps/core/src/identity/oidc/metadonnees.ts — discovery document of an OIDC provider checked point by point: exact issuer, https endpoints on the origin of the issuer, only the useful keys kept. */
import { trimEndChars } from "@elpis/common";
import type { ServerMetadata } from "openid-client";

import { t } from "../../language";

/** Points visités par le serveur, exigés sur la même origine que l'émetteur (le point d'autorisation, visité par le navigateur, doit seulement être en https). */
const POINTS_SERVEUR = [
  ["token_endpoint", true],
  ["jwks_uri", true],
  ["pushed_authorization_request_endpoint", false],
] as const;

/** Clé interne des métadonnées retenues : le point d'information annoncé est hors origine, donc ignoré. */
export const USERINFO_HORS_ORIGINE = "elpis_userinfo_hors_origine";

type VerdictMetadonnees =
  | { readonly ok: true; readonly metadonnees: ServerMetadata }
  | { readonly ok: false; readonly raison: string };

const echec = (raison: string): VerdictMetadonnees => ({ ok: false, raison });

function adresseHttps(v: unknown): URL | null {
  if (typeof v !== "string" || v.length > 2048 || !URL.canParse(v)) return null;
  const u = new URL(v);
  return u.protocol === "https:" && u.hostname !== "" && u.username === "" && u.password === "" ? u : null;
}

function listeTextes(v: unknown): string[] | undefined {
  return Array.isArray(v) && v.every((x) => typeof x === "string") ? (v as string[]) : undefined;
}

/** Métadonnées retenues d'un document de découverte (texte pour l'administrateur en cas de refus). */
export function lireMetadonnees(doc: unknown, issuer: string): VerdictMetadonnees {
  if (doc === null || typeof doc !== "object" || Array.isArray(doc))
    return echec(t("server:sign_in_check.discovery.not_object"));
  const d = doc as Record<string, unknown>;
  const lire = (nom: string): unknown => (Object.hasOwn(d, nom) ? d[nom] : undefined);
  if (lire("issuer") !== issuer) return echec(t("server:sign_in_check.discovery.issuer"));
  const origine = new URL(issuer).origin;
  if (adresseHttps(lire("authorization_endpoint")) === null)
    return echec(
      t("server:sign_in_check.discovery.missing_or_not_https", { field: "authorization_endpoint" }),
    );
  const m: Record<string, unknown> = { issuer, authorization_endpoint: lire("authorization_endpoint") };
  for (const [nom, requis] of POINTS_SERVEUR) {
    const v = lire(nom);
    if (v === undefined && !requis) continue;
    const u = adresseHttps(v);
    if (u === null)
      return echec(
        t(
          requis
            ? "server:sign_in_check.discovery.missing_or_not_https"
            : "server:sign_in_check.discovery.not_https",
          { field: nom },
        ),
      );
    if (u.origin !== origine) return echec(t("server:sign_in_check.discovery.other_origin", { field: nom }));
    m[nom] = v;
  }
  const info = lire("userinfo_endpoint");
  if (info !== undefined) {
    const u = adresseHttps(info);
    if (u === null)
      return echec(t("server:sign_in_check.discovery.not_https", { field: "userinfo_endpoint" }));
    if (u.origin === origine) m["userinfo_endpoint"] = info;
    else m[USERINFO_HORS_ORIGINE] = true;
  }
  const fin = adresseHttps(lire("end_session_endpoint"));
  if (fin !== null && fin.origin === origine && fin.hash === "")
    m["end_session_endpoint"] = lire("end_session_endpoint");
  for (const nom of [
    "id_token_signing_alg_values_supported",
    "token_endpoint_auth_methods_supported",
    "code_challenge_methods_supported",
  ]) {
    const l = listeTextes(lire(nom));
    if (l !== undefined) m[nom] = l;
  }
  if (typeof lire("authorization_response_iss_parameter_supported") === "boolean")
    m["authorization_response_iss_parameter_supported"] = lire(
      "authorization_response_iss_parameter_supported",
    );
  return { ok: true, metadonnees: m as unknown as ServerMetadata };
}

/** Adresse du document de découverte d'un émetteur. */
export function adresseDecouverte(issuer: string): string {
  return `${trimEndChars(issuer, "/")}/.well-known/openid-configuration`;
}
