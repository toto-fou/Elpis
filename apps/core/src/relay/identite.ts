// SPDX-License-Identifier: MIT
/** apps/core/src/relay/identite.ts — identity envelope of an account: signed towards the tool host with the request headers, checked on its calls back; sandbox chosen by the account. */
import {
  compteSuspendu,
  corruptSettingsMessage,
  ligneUtilisateur,
  reglagesEnJson,
  storedSettingsFromText,
} from "@elpis/auth";
import type { DependancesAuth, StoredSettings } from "@elpis/auth";
import { chargerConfigBac } from "@elpis/sandbox/shared";
import { estDict, HttpError, parseStoredJson } from "@elpis/common";
import { premierEntete } from "@elpis/http";
import { creerIdentite, IDENTITY_HEADER, sign, verify } from "@elpis/security";
import type { Identity } from "@elpis/security";
import type { FastifyRequest } from "fastify";

import { base } from "../base";
import { jetonServiceDuManifeste } from "../identity/service-token";
import { journal } from "../journal";
import type { Journal } from "../journal";
import type { SandboxHost } from "./hotes";
import { appliedNetworkProfile } from "./host-replies-schema";

export { profilReseauDesReglages as resolveNetworkProfileId };

/** `resolve_network_profile_id` : profil forcé par l'admin, sinon choisi, sinon « isolated ». */
export function profilReseauDesReglages(
  reglages: Pick<StoredSettings, "forced_network_profile_id" | "network_profile_id">,
): string {
  return reglages.forced_network_profile_id.trim() || reglages.network_profile_id.trim() || "isolated";
}

/** Only admin operations on a suspended account (stop of its sandbox and jobs, backup and restore of its /work) pass `tolererSuspension`. */
interface OptionsIdentite {
  readonly tolererSuspension?: boolean;
}

/** `_identity_for` : nom exact (`user_<id>` à défaut), admin plein seulement (`is_admin` = 1), profil réseau effectif et imposition de l'administrateur (`""` : aucune) ; refuse un compte suspendu. */
export async function identiteRelais(uid: number, options: OptionsIdentite = {}): Promise<Identity> {
  const ligne = await base().get<{
    username: unknown;
    is_admin: unknown;
    settings_json: unknown;
    suspended_at: unknown;
  }>("SELECT username, is_admin, settings_json, suspended_at FROM users WHERE id=?", [uid]);
  if (options.tolererSuspension !== true && compteSuspendu(ligne))
    throw new HttpError(401, "session revoked or expired");
  const nom = typeof ligne?.username === "string" && ligne.username ? ligne.username : `user_${uid}`;
  const reglages = storedSettingsFromText(ligne?.settings_json, uid, () =>
    journal("users").error(corruptSettingsMessage(uid)),
  );
  return creerIdentite({
    user_id: uid,
    username: nom,
    is_admin: ligne?.is_admin === 1,
    network_profile_id: profilReseauDesReglages(reglages),
    forced_network_profile_id: reglages.forced_network_profile_id.trim(),
  });
}

/** `relay_headers` : jeton de service et enveloppe signée avec lui (`username` : nom gardé d'avant la suppression du compte) ; jamais l'en-tête d'identité venu du navigateur. */
export async function entetesRelais(
  hote: SandboxHost,
  uid: number,
  username?: string,
  options: OptionsIdentite = {},
): Promise<Record<string, string>> {
  const identite = await identiteRelais(uid, options);
  return {
    authorization: `Bearer ${hote.token}`,
    [IDENTITY_HEADER]: sign(username === undefined ? identite : { ...identite, username }, hote.token),
  };
}

/** Account of the `X-Elpis-Identity` envelope signed with the service token, re-read from the database: never from the body or the request; the verified envelope follows (conversation, sub-agent). */
export async function signedAccount(
  dep: { readonly auth: DependancesAuth },
  req: FastifyRequest,
): Promise<{ uid: number; username: string; identity: Identity }> {
  const ident = verify(premierEntete(req, IDENTITY_HEADER), jetonServiceDuManifeste());
  if (ident === null || ident.user_id <= 0) throw new HttpError(401, "identity envelope missing or invalid");
  const row = await ligneUtilisateur(dep.auth.base, ident.user_id);
  if (!row || compteSuspendu(row) || row.username !== ident.username)
    throw new HttpError(403, "unknown account");
  return { uid: ident.user_id, username: ident.username, identity: ident };
}

/** An error for the log: its name and message. */
function reprErreur(e: unknown): string {
  if (!(e instanceof Error)) return String(e);
  return `${e.name}(${JSON.stringify(e.message)})`;
}

const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true });

/** Stored settings read to be rewritten, forms of the old core included: text that is not JSON is `{}`, with an error trace. */
function reglagesAEcrire(uid: number, brut: unknown): Record<string, unknown> {
  if (typeof brut !== "string" || !brut) return {};
  let valeur: unknown;
  try {
    valeur = parseStoredJson(brut);
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    journal("users").error(corruptSettingsMessage(uid));
    return {};
  }
  return estDict(valeur) ? valeur : {};
}

/** `_enregistrer_choix_sandbox` : après un POST /api/sandbox/me réussi sur l'hôte, main enregistre le mode et le profil appliqués (source de l'enveloppe), sauf profil inconnu ou autre que celui imposé, vérifié sous le verrou d'écriture. */
export async function enregistrerChoixBac(
  uid: number,
  corps: Uint8Array,
  j: Journal = journal("sandbox-relay"),
): Promise<void> {
  try {
    const profil = appliedNetworkProfile(JSON.parse(STRICT_UTF8.decode(corps)) as unknown);
    if (profil === null) return;
    const profils = new Set(chargerConfigBac().network_profiles.map((p) => p.id));
    const refus = (): void => j.warn(`host network profile ${JSON.stringify(profil)} not saved (uid=${uid})`);
    if (!profils.has(profil)) return refus();
    await base().ecriture(async (x) => {
      const ligne = await x.get<{ settings_json: unknown }>("SELECT settings_json FROM users WHERE id=?", [
        uid,
      ]);
      if (!ligne) return;
      const reglages = reglagesAEcrire(uid, ligne.settings_json);
      const impose = storedSettingsFromText(ligne.settings_json, uid).forced_network_profile_id.trim();
      if (profils.has(impose) && impose !== profil) return refus();
      reglages["sandbox_mode"] = "docker";
      reglages["network_profile_id"] = profil;
      await x.run("UPDATE users SET settings_json=? WHERE id=?", [reglagesEnJson(reglages), uid]);
    });
  } catch (e) {
    j.warn(`sandbox choice not saved (uid=${uid}): ${reprErreur(e)}`);
  }
}
