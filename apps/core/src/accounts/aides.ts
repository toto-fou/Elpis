// SPDX-License-Identifier: MIT
/** apps/core/src/accounts/aides.ts — aides des routes de comptes : politique de mot de passe, garde cross-site, images, cookie effacé, URL de base. */
import { enteteEffacement, netlocUrl, sessionUserIdSchema } from "@elpis/auth";
import { HttpError, trimEndChars } from "@elpis/common";
import { configFileOf } from "@elpis/config";
import type { CookieAttributes, ConfigFile } from "@elpis/config";
import type { FastifyRequest } from "fastify";
import { entete } from "@elpis/http";

import { t } from "../language";

const SPECIAL = /[!@#$%^&*(),.?":{}|<>\-_[\]+=\\/~`]/u;
const BASE_SURE = /^https?:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$/u;
const REFUS_INTER_SITE = "Cross-site request refused.";

/** `security.password_policy` of a configuration, read as `validerMotDePasse` applies it: minimum length (0: none) and the four required character classes. */
interface PasswordPolicy {
  readonly minLength: number;
  readonly requireUppercase: boolean;
  readonly requireLowercase: boolean;
  readonly requireNumbers: boolean;
  readonly requireSpecial: boolean;
}

export function passwordPolicy(file: ConfigFile): PasswordPolicy {
  const policy = file.security.password_policy;
  return {
    minLength: policy.min_length,
    requireUppercase: policy.require_uppercase,
    requireLowercase: policy.require_lowercase,
    requireNumbers: policy.require_numbers,
    requireSpecial: policy.require_special,
  };
}

/** `validate_password` : politique `security.password_policy` relue à chaque appel (longueur en points de code, `\d` Unicode). */
export function validerMotDePasse(motDePasse: string, config: unknown): void {
  const politique = passwordPolicy(configFileOf(config));
  const longueur = politique.minLength;
  if (longueur > 0 && Array.from(motDePasse).length < longueur)
    throw new HttpError(400, t("server:password.min_length", { count: longueur }));
  if (politique.requireUppercase && !/[A-Z]/u.test(motDePasse))
    throw new HttpError(400, t("server:password.uppercase"));
  if (politique.requireLowercase && !/[a-z]/u.test(motDePasse))
    throw new HttpError(400, t("server:password.lowercase"));
  if (politique.requireNumbers && !/\p{Nd}/u.test(motDePasse))
    throw new HttpError(400, t("server:password.digit"));
  if (politique.requireSpecial && !SPECIAL.test(motDePasse))
    throw new HttpError(400, t("server:password.special"));
}

/** The account id of a session (a positive whole number, as the `@elpis/auth` guard reads it): `undefined` when the session holds none, `null` when what it holds is not an account id. */
export function sessionAccountId(read: (key: string) => unknown): number | null | undefined {
  const v = read("user_id");
  if (v === null || v === undefined) return undefined;
  const parsed = sessionUserIdSchema.safeParse(v);
  return parsed.success ? parsed.data : null;
}

/** `_reject_cross_site` du changement de mot de passe : Sec-Fetch-Site, sinon hôte d'Origin = Host (Origin `null` toléré). */
export function rejeterInterSite(entetes: (nom: string) => string | undefined, netlocServeur: string): void {
  const site = (entetes("sec-fetch-site") ?? "").trim().toLowerCase();
  if (site) {
    if (site !== "same-origin" && site !== "none") throw new HttpError(403, REFUS_INTER_SITE);
    return;
  }
  const origine = (entetes("origin") ?? "").trim();
  if (!origine || origine.toLowerCase() === "null") return;
  let hoteOrigine: string;
  try {
    hoteOrigine = netlocUrl(origine).toLowerCase();
  } catch {
    hoteOrigine = "";
  }
  const hote = (entetes("host") || netlocServeur || "").trim().toLowerCase();
  if (!hoteOrigine || hoteOrigine !== hote) throw new HttpError(403, REFUS_INTER_SITE);
}

/** `_detect_image_type` puis `_IMAGE_TYPE_TO_EXT` : extension tirée des premiers octets, jamais du client. */
export function extensionImage(tete: Buffer): string | null {
  if (tete.length < 4) return null;
  if (tete[0] === 0xff && tete[1] === 0xd8 && tete[2] === 0xff) return ".jpg";
  if (tete.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) return ".png";
  const debut = tete.subarray(0, 6).toString("latin1");
  if (debut === "GIF87a" || debut === "GIF89a") return ".gif";
  if (
    tete.length >= 12 &&
    tete.subarray(0, 4).toString("latin1") === "RIFF" &&
    tete.subarray(8, 12).toString("latin1") === "WEBP"
  )
    return ".webp";
  return null;
}

/** En-tête d'effacement du cookie de session (source unique : `@elpis/auth`). */
export function enteteSuppressionCookie(a: CookieAttributes, maintenant: number): string {
  return enteteEffacement(a, maintenant);
}

/** `_base_url` : schéma (X-Forwarded-Proto des mandataires de confiance) et Host contactés, validés contre une forme stricte. */
export function urlDeBase(requete: FastifyRequest): string {
  const hote =
    entete(requete, "host") ?? `${requete.socket.localAddress ?? ""}:${requete.socket.localPort ?? ""}`;
  const brut = trimEndChars(`${requete.protocol}://${hote}`, "/");
  if (!BASE_SURE.test(brut)) throw new HttpError(400, "Invalid host.");
  return brut;
}

/** Server host when the request has no Host header. */
export function netlocServeur(requete: FastifyRequest): string {
  return `${requete.socket.localAddress ?? ""}:${requete.socket.localPort ?? ""}`;
}
