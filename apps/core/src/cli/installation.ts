// SPDX-License-Identifier: MIT
/** apps/core/src/cli/installation.ts — `admin` et `connecteur` pour `deploy/configure.py` : une requête JSON sur stdin (secrets compris), une réponse JSON sur stdout. */
import {
  createUser,
  ErreurNomUtilisateur,
  getAllUsers,
  getUser,
  ErreurSansMotDePasseLocal,
  resetUserPassword,
  validerNomUtilisateur,
  leverMinSession,
  supprimerJetonsCompte,
  supprimerOauthCompte,
} from "@elpis/auth";
import type { Dict } from "@elpis/common";
import { startDb } from "@elpis/db";
import type { Base } from "@elpis/db";
import { CleCoffreIndisponible } from "@elpis/security";

import { refusEcritureCle } from "../llm/cle-coffre";
import {
  createConnector,
  listSharedConnectors,
  PROVIDER_PRESETS,
  updateSharedConnector,
} from "../llm/connecteurs";
import { clePourChiffrer } from "../secrets/reprise";
import { configurerSecuriteDuCore } from "../securite";
import type { Sorties } from "./commun";

/** Requête lue en entier sur stdin. */
export async function lireEntree(): Promise<string> {
  const morceaux: Buffer[] = [];
  for await (const m of process.stdin) morceaux.push(Buffer.from(m as Uint8Array));
  return Buffer.concat(morceaux).toString("utf-8");
}

function texte(d: Dict, cle: string): string {
  const v = d[cle];
  return typeof v === "string" ? v : "";
}

/** Base créée ou mise à jour comme au démarrage du core (droits, schéma, migrations), fermée après `f`. */
async function avecBase(f: (b: Base) => Promise<Dict>): Promise<Dict> {
  const { base } = await startDb();
  try {
    return await f(base);
  } finally {
    await base.fermer();
  }
}

/** Réponse JSON sur une ligne ; code 0 si `ok`. Une erreur (nom refusé, base injoignable…) devient `{ok: false, error}`. */
async function repondre(entree: string, s: Sorties, traiter: (d: Dict) => Promise<Dict>): Promise<number> {
  let reponse: Dict;
  try {
    const d: unknown = JSON.parse(entree);
    if (d === null || typeof d !== "object" || Array.isArray(d)) throw new TypeError("requête JSON attendue");
    reponse = await traiter(d as Dict);
  } catch (e) {
    reponse = { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  s.sortie(`${JSON.stringify(reponse)}\n`);
  return reponse["ok"] === true ? 0 : 1;
}

/** `admin` : `list` (comptes), `check` (nom), `create` (administrateur), `password` (nouveau mot de passe). */
export function commandeAdmin(entree: string, s: Sorties): Promise<number> {
  return repondre(entree, s, (d) =>
    avecBase(async (base) => {
      const nom = texte(d, "username");
      const motDePasse = texte(d, "password");
      switch (texte(d, "action")) {
        case "list":
          return {
            ok: true,
            users: (await getAllUsers(base)).map((u) => ({
              username: u.username,
              is_admin: Number(u.is_admin ?? 0),
            })),
          };
        case "check":
          try {
            await validerNomUtilisateur(base, nom);
            return { ok: true };
          } catch (e) {
            if (e instanceof ErreurNomUtilisateur) return { ok: false, error: e.message };
            throw e;
          }
        case "create":
          if (!motDePasse) return { ok: false, error: "mot de passe vide" };
          await createUser(base, nom, motDePasse, {
            isAdmin: 1,
            mustChangePwd: d["must_change_pwd"] === true ? 1 : 0,
          });
          return { ok: true };
        case "password": {
          const ligne = await getUser(base, nom);
          if (!ligne) return { ok: false, error: `compte « ${nom} » introuvable` };
          if (!motDePasse) return { ok: false, error: "mot de passe vide" };
          try {
            await resetUserPassword(base, Number(ligne.id), motDePasse);
          } catch (e) {
            if (e instanceof ErreurSansMotDePasseLocal)
              return { ok: false, error: `compte « ${nom} » sans mot de passe local` };
            throw e;
          }
          await leverMinSession(base, Number(ligne.id), Date.now() / 1000);
          await supprimerJetonsCompte(base, Number(ligne.id));
          await supprimerOauthCompte(base, Number(ligne.id));
          return { ok: true };
        }
        default:
          return { ok: false, error: `action inconnue : ${texte(d, "action")}` };
      }
    }),
  );
}

/** `connecteur` : `preset` (adresse et protocole d'un fournisseur), `save` (son connecteur partagé créé ou mis à jour, clé rangée dans le coffre comme secret d'instance ; refusée sous root). */
export function commandeConnecteur(entree: string, s: Sorties): Promise<number> {
  return repondre(entree, s, async (d) => {
    const fournisseur = texte(d, "provider");
    const preset = Object.hasOwn(PROVIDER_PRESETS, fournisseur) ? PROVIDER_PRESETS[fournisseur] : undefined;
    if (!preset) return { ok: false, error: `fournisseur inconnu : ${fournisseur}` };
    const action = texte(d, "action");
    if (action === "preset")
      return { ok: true, wire: preset.wire, base_url: preset.base_url, label: preset.label };
    if (action !== "save") return { ok: false, error: `action inconnue : ${action}` };
    const champs = {
      api_key: texte(d, "api_key"),
      default_model: texte(d, "default_model"),
      models_json: texte(d, "models_json"),
    };
    if (champs.api_key && process.geteuid?.() === 0)
      return {
        ok: false,
        error:
          "refusé sous root (la base et la clé de repli du coffre appartiendraient à root) : " +
          "relancez ./elpis configure sans sudo, sous le compte des services",
      };
    configurerSecuriteDuCore();
    return avecBase(async (base) => {
      try {
        if (champs.api_key) await clePourChiffrer(base);
      } catch (e) {
        if (e instanceof CleCoffreIndisponible)
          return { ok: false, error: `coffre indisponible : ${e.message}` };
        throw e;
      }
      try {
        const existant = (await listSharedConnectors(base)).find((r) => r["provider_type"] === fournisseur);
        if (existant) {
          await updateSharedConnector(base, Number(existant["id"]), champs);
          return { ok: true, created: false };
        }
        await createConnector(base, {
          scope: "shared",
          provider_type: fournisseur,
          wire: preset.wire,
          base_url: preset.base_url,
          label: preset.label,
          ...champs,
        });
        return { ok: true, created: true };
      } catch (e) {
        const refus = refusEcritureCle(e);
        if (refus !== null) return { ok: false, error: refus.message };
        throw e;
      }
    });
  });
}
