// SPDX-License-Identifier: MIT
/** apps/core/src/identity/etapes.ts — step of a provider test (allowed fields only, bounded detail) and fixed sentences for the errors of the outbound client. */
import type { TextKey } from "@elpis/i18n";

import { t } from "../language";
import type { OutboundCode } from "./outbound";

const DETAIL_MAX = 300;

export interface EtapeEssai {
  id: string;
  label: string;
  level: "ok" | "warn" | "fail";
  detail: string;
  /** `host:port` reached by the step; `null` for a step that aims at no address. */
  target: string | null;
}

export const PHRASES_SORTANT: Readonly<Record<OutboundCode, TextKey>> = {
  ca_illisible: "server:sign_in_check.outbound.ca_unreadable",
  magasin_illisible: "server:sign_in_check.outbound.store_unreadable",
  pas_tls: "server:sign_in_check.outbound.not_tls",
  adresse_refusee: "server:sign_in_check.outbound.address_refused",
  resolution: "server:sign_in_check.outbound.resolution",
  refusee: "server:sign_in_check.outbound.refused",
  delai: "server:sign_in_check.outbound.timeout",
  cert_expire: "server:sign_in_check.outbound.certificate_expired",
  cert_futur: "server:sign_in_check.outbound.certificate_not_yet_valid",
  ca_inconnue: "server:sign_in_check.outbound.unknown_ca",
  auto_signe: "server:sign_in_check.outbound.self_signed",
  nom_certificat: "server:sign_in_check.outbound.certificate_name",
  version_tls: "server:sign_in_check.outbound.tls_version",
  tls: "server:sign_in_check.outbound.tls",
  redirection: "server:sign_in_check.outbound.redirect",
  taille: "server:sign_in_check.outbound.too_large",
  schema: "server:sign_in_check.outbound.scheme",
  reseau: "server:sign_in_check.outbound.network",
};

const STEP_LABELS = {
  settings: "server:sign_in_check.step.settings",
  prerequisites: "server:sign_in_check.step.prerequisites",
  resolve: "server:sign_in_check.step.resolve",
  address: "server:sign_in_check.step.address",
  tls: "server:sign_in_check.step.tls",
  discovery: "server:sign_in_check.step.discovery",
  clock: "server:sign_in_check.step.clock",
  endpoints: "server:sign_in_check.step.endpoints",
  algorithms: "server:sign_in_check.step.algorithms",
  jwks: "server:sign_in_check.step.jwks",
  pkce: "server:sign_in_check.step.pkce",
  userinfo: "server:sign_in_check.step.userinfo",
  client_auth: "server:sign_in_check.step.client_auth",
  secret: "server:sign_in_check.step.secret",
  subject: "server:sign_in_check.step.subject",
  acr: "server:sign_in_check.step.acr",
  par: "server:sign_in_check.step.par",
  timeout: "server:sign_in_check.step.timeout",
  internal: "server:sign_in_check.step.internal",
} as const satisfies Record<string, TextKey>;

export function etape(
  id: keyof typeof STEP_LABELS,
  level: EtapeEssai["level"],
  detail: string,
  target: string | null = null,
): EtapeEssai {
  return { id, label: t(STEP_LABELS[id]), level, detail: detail.slice(0, DETAIL_MAX), target };
}
