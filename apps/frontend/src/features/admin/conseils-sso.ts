// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/conseils-sso.ts — console › SSO OpenID Connect : réglages à faire chez chaque fournisseur, sous ses propres noms ; `RETOUR` et `DECONNEXION` sont les adresses d'Elpis à copier. */

export const RETOUR = "@retour";
export const DECONNEXION = "@deconnexion";

export interface ModeleSso {
  nom: string;
  /** Où créer le client chez le fournisseur. */
  chemin: string;
  emetteur: string;
  valeur: string;
  lignes: readonly (readonly [string, string])[];
}

export const MODELES_SSO = {
  keycloak: {
    nom: "Keycloak",
    chemin: "Clients › Create client",
    emetteur: "https://sso.example.lan/realms/<realm>",
    valeur: "elpis-utilisateurs",
    lignes: [
      ["Client authentication", "On"],
      ["Standard flow", "On"],
      ["Valid redirect URIs", RETOUR],
      ["Backchannel logout URL", DECONNEXION],
      ["Mapper Group Membership", "groups · Full group path : Off"],
    ],
  },
  entra: {
    nom: "Entra ID",
    chemin: "App registrations › New registration",
    emetteur: "https://login.microsoftonline.com/<tenant-id>/v2.0",
    valeur: "ID d'objet du groupe",
    lignes: [
      ["Redirect URI (Web)", RETOUR],
      ["Certificates & secrets", "New client secret"],
      ["Token configuration", "Add groups claim"],
      ["Back-channel logout", "Non pris en charge"],
    ],
  },
  autre: {
    nom: "Autre",
    chemin: "Client OpenID Connect",
    emetteur: "https://sso.example.lan",
    valeur: "elpis-utilisateurs",
    lignes: [
      ["Type de client", "Confidentiel"],
      ["response_type", "code"],
      ["redirect_uri", RETOUR],
      ["backchannel_logout_uri", DECONNEXION],
      ["Claim groupes", "groups"],
    ],
  },
} as const satisfies Record<string, ModeleSso>;

export type IdModeleSso = keyof typeof MODELES_SSO;

/** Modèle reconnu à l'adresse de l'émetteur ; « autre » sinon. */
export function modeleDe(emetteur: string): IdModeleSso {
  if (/\/realms\/[^/]+\/?$/u.test(emetteur)) return "keycloak";
  if (/^https:\/\/login\.microsoftonline\.com\//u.test(emetteur)) return "entra";
  return "autre";
}
