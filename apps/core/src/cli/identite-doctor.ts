// SPDX-License-Identifier: MIT
/** apps/core/src/cli/identite-doctor.ts — `./elpis auth doctor` : contrôles de la connexion d'entreprise pour `./elpis doctor` (lecture seule, sans réseau, une ligne « niveau<TAB>texte » par contrôle). */
import { X509Certificate } from "node:crypto";

import { sessionCookieAttrs } from "@elpis/config";
import { adminsToujoursRefuses } from "@elpis/contracts";
import type { Base } from "@elpis/db";

import { adminAdmis } from "../identity/correspondance";
import { compterAdminsLocaux } from "../identity/etat";
import { BLOC_PEM, lireReglagesAuth } from "../identity/reglages";
import type { Fournisseur } from "../identity/reglages";
import { connexionSecurisee, etatFournisseur } from "../identity/fournisseurs";
import { identifiantAffichable } from "./sortie-propre";

const JOURS_ALERTE = 30;

export interface LigneDiagnostic {
  readonly niveau: "ok" | "warn" | "info";
  readonly texte: string;
}

interface OptionsDoctorAuth {
  /** Secondes. */
  readonly maintenant?: () => number;
  /** Faux : ce compte ne lit pas la clé du coffre ; les fournisseurs allumés ne sont pas vérifiés (information, ni « NON » ni ligne de journal). */
  readonly secretLisible?: boolean;
}

const jour = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** Hôte (sans port) d'un fournisseur, seule indication d'adresse donnée dans les lignes. */
function hoteDe(f: Fournisseur): string {
  return new URL(f.issuer).hostname;
}

/** Contrôle des certificats collés : illisible ou expiré = NON, échéance proche = avertissement daté. */
function controlerCa(f: Fournisseur, nom: string, maintenantMs: number, l: LigneDiagnostic[]): void {
  if (f.ca_pem === "") return;
  const blocs = f.ca_pem.match(BLOC_PEM) ?? [];
  let plusProche: number | null = null;
  for (const b of blocs) {
    try {
      const fin = new X509Certificate(b).validToDate.getTime();
      if (Number.isNaN(fin)) throw new Error("date");
      if (fin <= maintenantMs) {
        l.push({ niveau: "warn", texte: `${nom}: NO (certificate authority expired on ${jour(fin)})` });
        return;
      }
      plusProche = plusProche === null ? fin : Math.min(plusProche, fin);
    } catch {
      l.push({ niveau: "warn", texte: `${nom}: NO (certificate authority unreadable)` });
      return;
    }
  }
  if (blocs.length === 0) {
    l.push({ niveau: "warn", texte: `${nom}: NO (certificate authority unreadable)` });
    return;
  }
  if (plusProche !== null && plusProche - maintenantMs < JOURS_ALERTE * 86_400_000)
    l.push({ niveau: "warn", texte: `${nom}: certificate authority expires on ${jour(plusProche)}` });
}

/** Information : rôles et groupes gérés par le fournisseur ; avertissement si des groupes d'administrateurs sont ignorés faute de second facteur, ou si aucun administrateur ne peut le prouver. */
function controlerDroits(f: Fournisseur, nom: string, l: LigneDiagnostic[]): void {
  const gere = [f.roles.enabled ? "roles" : "", f.group_map.enabled ? "groups" : ""].filter(Boolean);
  if (gere.length > 0)
    l.push({ niveau: "info", texte: `${nom}: ${gere.join(" and ")} managed by the provider` });
  if (f.roles.enabled && f.roles.admin_groups.length > 0 && !adminAdmis(f))
    l.push({
      niveau: "warn",
      texte: `${nom}: NO (administrator groups ignored: no second factor asked in amr nor declared in acr)`,
    });
  else if (f.roles.enabled && f.roles.admin_groups.length > 0 && adminsToujoursRefuses(f))
    l.push({
      niveau: "warn",
      texte:
        `${nom}: NO (administrators always refused: no level required in acr is declared as a second ` +
        "factor, and no strong method is required in amr)",
    });
}

/** Lignes de diagnostic de la connexion d'entreprise ; aucune écriture, aucun réseau, aucun secret. */
export async function diagnostiquerAuth(base: Base, o: OptionsDoctorAuth = {}): Promise<LigneDiagnostic[]> {
  const t = (o.maintenant ?? (() => Date.now() / 1000))();
  const l: LigneDiagnostic[] = [];
  const r = lireReglagesAuth();
  if (r.providers.length + r.invalides.length === 0) {
    l.push({ niveau: "info", texte: "OpenID Connect SSO: no provider, local sign-in only" });
    return l;
  }
  if (r.local.mode === "admins")
    l.push({
      niveau: "info",
      texte: "OpenID Connect SSO: local password reserved for administrators",
    });
  const securise = connexionSecurisee(sessionCookieAttrs().https_only);
  for (const i of r.invalides)
    l.push({
      niveau: i.enabled ? "warn" : "info",
      texte:
        `OpenID Connect SSO ${identifiantAffichable(i.id)}: ${i.enabled ? "NO (" : "("}settings ` +
        `unreadable${i.enabled ? ")" : ", off)"}`,
    });
  for (const f of r.providers) {
    const nom = `SSO OpenID Connect ${f.id} (${hoteDe(f)})`;
    controlerCa(f, nom, t * 1000, l);
    if (!f.enabled) {
      l.push({ niveau: "info", texte: `${nom}: off` });
      continue;
    }
    if (o.secretLisible === false) {
      l.push({
        niveau: "info",
        texte: `${nom}: secret that this account cannot check (run doctor as the services' account, or with sudo)`,
      });
      continue;
    }
    try {
      const e = await etatFournisseur(base, f, r.public_url, securise);
      if (e.ecart === null) {
        l.push({ niveau: "ok", texte: `${nom}: active` });
        controlerDroits(f, nom, l);
      } else l.push({ niveau: "warn", texte: `${nom}: NO (on but not working: ${e.ecart})` });
    } catch {
      l.push({ niveau: "warn", texte: `${nom}: NO (state unreadable: database or vault unreachable)` });
    }
  }
  try {
    if ((await compterAdminsLocaux(base)) === 0)
      l.push({
        niveau: "warn",
        texte:
          "OpenID Connect SSO: NO (no active administrator with a local password, no emergency access left)",
      });
  } catch {
    l.push({
      niveau: "warn",
      texte: "OpenID Connect SSO: NO (local administrators unreadable: database unreachable)",
    });
  }
  return l;
}
