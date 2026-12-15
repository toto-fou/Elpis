// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/sso-templates.ts — console › SSO OpenID Connect: settings to make at each provider, under its own names; `CALLBACK_URL` and `LOGOUT_URL` are the Elpis addresses to copy. */

import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";

/** A text of a template: written as is (a provider's own wording) or a catalogue key. */
export type SsoTemplateText = string | { readonly key: TextKey };
export const templateText = (x: SsoTemplateText): string => (typeof x === "string" ? x : t(x.key));

export const CALLBACK_URL = "@retour";
export const LOGOUT_URL = "@deconnexion";

export interface SsoTemplate {
  name: SsoTemplateText;
  /** Where to create the client at the provider. */
  path: SsoTemplateText;
  issuer: string;
  value: SsoTemplateText;
  rows: readonly (readonly [SsoTemplateText, SsoTemplateText])[];
}

export const SSO_TEMPLATES = {
  keycloak: {
    name: "Keycloak",
    path: "Clients › Create client",
    issuer: "https://sso.example.lan/realms/<realm>",
    value: { key: "admin:sso.templates.group_example" },
    rows: [
      ["Client authentication", "On"],
      ["Standard flow", "On"],
      ["Valid redirect URIs", CALLBACK_URL],
      ["Backchannel logout URL", LOGOUT_URL],
      ["Mapper Group Membership", "groups · Full group path : Off"],
    ],
  },
  entra: {
    name: "Entra ID",
    path: "App registrations › New registration",
    issuer: "https://login.microsoftonline.com/<tenant-id>/v2.0",
    value: { key: "admin:sso.templates.entra.group_value" },
    rows: [
      ["Redirect URI (Web)", CALLBACK_URL],
      ["Certificates & secrets", "New client secret"],
      ["Token configuration", "Add groups claim"],
      ["Back-channel logout", { key: "admin:sso.templates.entra.back_channel_unsupported" }],
    ],
  },
  autre: {
    name: { key: "admin:sso.templates.other.name" },
    path: { key: "admin:sso.templates.other.path" },
    issuer: "https://sso.example.lan",
    value: { key: "admin:sso.templates.group_example" },
    rows: [
      [{ key: "admin:sso.templates.other.client_type" }, { key: "admin:sso.templates.other.confidential" }],
      ["response_type", "code"],
      ["redirect_uri", CALLBACK_URL],
      ["backchannel_logout_uri", LOGOUT_URL],
      [{ key: "admin:sso.templates.other.groups_claim" }, "groups"],
    ],
  },
} as const satisfies Record<string, SsoTemplate>;

export type SsoTemplateId = keyof typeof SSO_TEMPLATES;

/** Template recognized from the issuer address; "autre" otherwise. */
export function templateOf(issuer: string): SsoTemplateId {
  if (/\/realms\/[^/]+\/?$/u.test(issuer)) return "keycloak";
  if (/^https:\/\/login\.microsoftonline\.com\//u.test(issuer)) return "entra";
  return "autre";
}
