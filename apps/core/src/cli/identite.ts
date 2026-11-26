// SPDX-License-Identifier: MIT
/** apps/core/src/cli/identite.ts — `./elpis auth status|doctor|off|reactivate` : état des fournisseurs d'identité, coupure de secours (tous désactivés, mot de passe local rouvert à tous) et réactivation d'un compte suspendu. */
import { dirname } from "node:path";

import { getUser } from "@elpis/auth";
import { estDict, poserCle } from "@elpis/common";
import type { Dict } from "@elpis/common";
import {
  config,
  lireConfigDisque,
  sessionCookieAttrs,
  sousVerrouConfigJson,
  writeConfigJson,
} from "@elpis/config";
import type { Base } from "@elpis/db";
import { configurerCoffre, reglagesCoffreDeLEnvironnement } from "@elpis/security";

import { reactiver } from "../accounts/etat";
import { compterAdminsLocaux } from "../identity/etat";
import { connexionSecurisee, couperSessionsDesFournisseurs, etatFournisseur } from "../identity/fournisseurs";
import { lireReglagesAuth } from "../identity/reglages";
import { identifiantAffichable, propre } from "./sortie-propre";
import { baseALaDemande } from "./commun";
import type { Sorties } from "./commun";
import type { RetenirAudit } from "./journal-cli";

const USAGE =
  "usage : ./elpis auth status | ./elpis auth doctor | ./elpis auth off | ./elpis auth reactivate <compte>\n";

export interface OptionsAuth {
  env?: NodeJS.ProcessEnv;
  /** Base à ouvrir (défaut : celle de la configuration, ouverte au premier usage). */
  ouvrir?: () => Base;
  retenir?: RetenirAudit;
  maintenant?: () => number;
}

const oui = (b: boolean): string => (b ? "oui" : "non");
/** Colonne « actif » : un fournisseur activé mais non actif est dit inopérant, comme dans la console. */
const actifDe = (actif: boolean, enabled: boolean): string =>
  actif ? "oui" : enabled ? "non (inopérant)" : "non";

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** `auth status` : adresse publique, mode local, connexion sécurisée, administrateurs locaux et état de chaque fournisseur ; l'état est celui du prochain démarrage des services. */
async function statut(s: Sorties, base: Base): Promise<number> {
  const ligne = (t: string): void => s.sortie(`${propre(t)}\n`);
  const r = lireReglagesAuth();
  ligne(`Adresse publique : ${r.public_url || "(aucune)"}`);
  ligne(
    `Mot de passe local : ${r.local.mode === "admins" ? "administrateurs seulement" : "tous les comptes"}`,
  );
  const securise = connexionSecurisee(sessionCookieAttrs().https_only);
  ligne(`Connexion sécurisée (https) : ${oui(securise)} (au prochain démarrage)`);
  let admins = "?";
  try {
    admins = String(await compterAdminsLocaux(base));
  } catch (e) {
    s.erreur(`${propre(`base injoignable : ${message(e)}`)}\n`);
  }
  ligne(`Administrateurs locaux actifs : ${admins}`);
  if (r.providers.length + r.invalides.length === 0) ligne("Fournisseurs : aucun");
  for (const f of r.providers) {
    let actif = "?";
    let teste = "?";
    try {
      const e = await etatFournisseur(base, f, r.public_url, securise);
      actif = actifDe(f.enabled && e.ecart === null, f.enabled);
      teste = oui(e.tested);
    } catch (e) {
      s.erreur(`${propre(`état du fournisseur ${f.id} illisible : ${message(e)}`)}\n`);
    }
    ligne(`Fournisseur ${f.id}  type ${f.type}  activé ${oui(f.enabled)}  actif ${actif}  testé ${teste}`);
  }
  for (const i of r.invalides)
    ligne(
      `Fournisseur ${identifiantAffichable(i.id)}  réglages illisibles  activé ${oui(i.enabled)}  actif ${actifDe(false, i.enabled)}`,
    );
  return 0;
}

/** Éteint les fournisseurs et rouvre le mot de passe local dans config.json (rien d'autre n'y change) sous son verrou ; rend ce qui a changé, ou `null` si le fichier est illisible. */
async function eteindreReglages(): Promise<{ ids: string[]; modeAvant: string } | null> {
  return sousVerrouConfigJson(() => {
    const cfg: Dict | null = lireConfigDisque();
    if (cfg === null) return null;
    const section = cfg["auth"];
    if (!estDict(section)) return { ids: [], modeAvant: "all" };
    const ids: string[] = [];
    const providers = Array.isArray(section["providers"]) ? section["providers"] : [];
    for (const p of providers)
      if (estDict(p) && p["enabled"] !== false) {
        ids.push(typeof p["id"] === "string" ? p["id"] : "?");
        poserCle(p, "enabled", false);
      }
    const local = estDict(section["local"]) ? section["local"] : null;
    const modeAvant = typeof local?.["mode"] === "string" ? local["mode"] : "all";
    if (local !== null && modeAvant !== "all") poserCle(local, "mode", "all");
    if (ids.length > 0 || modeAvant !== "all") writeConfigJson(cfg);
    return { ids, modeAvant };
  });
}

/** Sessions des comptes rattachés à tous les fournisseurs présents en base (quel que soit l'état du fichier) coupées ; rend leur nombre, ou `null` si la base échoue. */
async function couperSessions(s: Sorties, base: Base, o: OptionsAuth): Promise<number | null> {
  try {
    const t = (o.maintenant ?? (() => Date.now() / 1000))();
    return (
      await base.ecriture(async (x) => {
        const ids = (await x.valeurs<[string]>("SELECT DISTINCT provider_id FROM user_identities")).map(
          ([p]) => String(p),
        );
        return couperSessionsDesFournisseurs(x, ids, t);
      })
    ).length;
  } catch (e) {
    s.erreur(`sessions non coupées (base injoignable : ${message(e)}) : relancez la commande.\n`);
    return null;
  }
}

/** `auth off` : tout éteint, sessions de tous les comptes rattachés coupées (refait à chaque appel), une ligne `auth.cli.off` au journal de sécurité. */
async function eteindre(s: Sorties, base: Base, o: OptionsAuth): Promise<number> {
  const r = await eteindreReglages();
  if (r === null) s.erreur("config.json illisible : rien n'a été modifié.\n");
  const coupes = await couperSessions(s, base, o);
  const ids = r?.ids ?? [];
  const modeAvant = r?.modeAvant ?? "all";
  o.retenir?.({ providers_disabled: ids, local_mode_before: modeAvant, sessions_cut: coupes });
  if (r !== null)
    s.sortie(
      ids.length === 0 && modeAvant === "all"
        ? "Rien à désactiver : aucun fournisseur activé, mot de passe local ouvert à tous.\n"
        : `Fournisseurs désactivés : ${ids.length}. Mot de passe local ouvert à tous les comptes. Les services relisent la configuration sans redémarrage.\n`,
    );
  if (coupes !== null) s.sortie(`Sessions coupées : ${coupes} compte(s).\n`);
  return r === null || coupes === null ? 1 : 0;
}

/** `auth reactivate <compte>` : lève la suspension du compte par la même fonction que la console, une ligne `auth.cli.reactivate` au journal de sécurité. */
async function reactiverCompte(s: Sorties, base: Base, nom: string, o: OptionsAuth): Promise<number> {
  const u = await getUser(base, nom);
  if (u === undefined) {
    o.retenir?.({ username: nom.slice(0, 100), reason: "unknown_account" }, "auth.cli.reactivate");
    s.erreur("Compte introuvable.\n");
    return 1;
  }
  const avant = await base.get<{ suspended_by: unknown; suspended_at: unknown }>(
    "SELECT suspended_by, suspended_at FROM users WHERE id=?",
    [Number(u.id)],
  );
  const t = o.maintenant?.() ?? Date.now() / 1000;
  if (!(await reactiver({ base, maintenant: () => t }, Number(u.id)))) {
    o.retenir?.(
      { user_id: Number(u.id), username: u.username, reason: "not_suspended" },
      "auth.cli.reactivate",
    );
    s.erreur("Ce compte n'est pas suspendu.\n");
    return 1;
  }
  o.retenir?.(
    {
      user_id: Number(u.id),
      username: u.username,
      previous_suspended_by: avant?.suspended_by == null ? null : String(avant.suspended_by).slice(0, 100),
      previous_suspended_at: avant?.suspended_at == null ? null : Number(avant.suspended_at),
    },
    "auth.cli.reactivate",
  );
  s.sortie(
    `Compte ${u.username} réactivé : les sessions ouvertes pendant la suspension ne reprennent pas.\n`,
  );
  return 0;
}

/** `./elpis auth` : status, doctor, off, reactivate <compte>. */
export async function commandeAuth(
  argv: readonly string[],
  s: Sorties,
  o: OptionsAuth = {},
): Promise<number> {
  const sous = argv[0];
  const valide =
    ((sous === "status" || sous === "off" || sous === "doctor") && argv.length === 1) ||
    (sous === "reactivate" && argv.length === 2 && argv[1] !== "");
  if (!valide) {
    s.erreur(USAGE);
    return 2;
  }
  configurerCoffre(reglagesCoffreDeLEnvironnement(o.env ?? process.env, dirname(config.DB_PATH)));
  const b = baseALaDemande(o.ouvrir);
  try {
    if (sous === "status") return await statut(s, b.base);
    if (sous === "doctor") {
      const { diagnostiquerAuth } = await import("./identite-doctor");
      for (const x of await diagnostiquerAuth(b.base, {
        maintenant: o.maintenant,
        secretLisible: (o.env ?? process.env)["ELPIS_DOCTOR_COFFRE_ILLISIBLE"] !== "1",
      }))
        s.sortie(`${x.niveau}\t${propre(x.texte)}\n`);
      return 0;
    }
    if (sous === "off") return await eteindre(s, b.base, o);
    return await reactiverCompte(s, b.base, argv[1] ?? "", o);
  } finally {
    await b.fermer();
  }
}
