// SPDX-License-Identifier: MIT
/** apps/core/src/appearance/comptes-perso.ts — personal skins of an account: admin settings, storage `_comptes/<uid>/<id>/skin.json`, checked again on read, sheet, deletion, resolution of the chosen skin. */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { decoderUtf8, isErrno, statIfPresent, warnThrottled } from "@elpis/common";
import { PREFIXE_PERSO } from "@elpis/contracts";
import type { Dict } from "@elpis/common";
import { configFile } from "@elpis/config";

import type { ModeApp } from "../mode";
import { estErreurOs, rmtree } from "../skills/chemins";
import { ecrireNouveauDossier } from "./ecritures";
import { evaluerSkinPerso } from "./perso";
import type { RapportPerso } from "./perso";
import { defaultSkin, ID_RE, resolveUserSkin, skinEnforced, skinsDir } from "./skins";

const DOSSIER_COMPTES = "_comptes";

export interface SkinPerso {
  id: string;
  label: string;
  desc: string;
  darkBase: boolean;
  sw: string[];
  rev: string;
}

/** `skins.user_custom`: personal skins are on unless the administrator turned them off or enforces a skin; an unreadable value turns them off. */
export function persoActif(): boolean {
  return configFile().skins.user_custom && !skinEnforced();
}

/** `skins.user_max`: personal skins allowed per account, 10 by default; an unreadable or negative value allows none. */
export function persoMax(): number {
  return Math.max(0, configFile().skins.user_max);
}

/** Folder of an account (the numeric identifier never comes from an arbitrary path). */
export function dossierCompte(uid: number): string {
  if (!Number.isSafeInteger(uid) || uid < 0) throw new Error("invalid account id");
  return path.posix.join(skinsDir(), DOSSIER_COMPTES, String(uid));
}

interface Lu {
  manifeste: Record<string, unknown>;
  rapport: RapportPerso;
  rev: string;
}

/** Skin read from disk and checked again (a hand-edited file is never served); `null` if absent or refused. */
function lire(uid: number, id: string): Lu | null {
  if (!ID_RE.test(id)) return null;
  let octets: Buffer;
  try {
    octets = readFileSync(path.posix.join(dossierCompte(uid), id, "skin.json"));
    const ev = evaluerSkinPerso(JSON.parse(decoderUtf8(octets)) as unknown);
    if (!ev.rapport.ok || ev.manifeste === null || ev.manifeste["id"] !== id) return null;
    return {
      manifeste: ev.manifeste,
      rapport: ev.rapport,
      rev: createHash("sha1").update(octets).digest("hex").slice(0, 12),
    };
  } catch (e) {
    if (!isErrno(e, "ENOENT")) warnThrottled("[appearance] personal skin unreadable, ignored", e);
    return null;
  }
}

function vue({ manifeste, rev }: Lu): SkinPerso {
  const m = manifeste as Dict;
  return {
    id: String(m["id"]),
    label: String(m["label"]),
    desc: String(m["description"] ?? ""),
    darkBase: m["darkBase"] === true,
    sw: (m["swatch"] as string[]) ?? [],
    rev,
  };
}

/** Identifiers of the account's valid folders, sorted. */
function identifiants(uid: number): string[] {
  const racine = dossierCompte(uid);
  if (statIfPresent(racine)?.isDirectory() !== true) return [];
  try {
    return readdirSync(racine)
      .filter((n) => ID_RE.test(n) && statIfPresent(path.posix.join(racine, n))?.isDirectory() === true)
      .sort();
  } catch (e) {
    if (estErreurOs(e)) return [];
    throw e;
  }
}

/** Valid skins of the account, by name. */
export function listerPerso(uid: number): SkinPerso[] {
  return identifiants(uid)
    .map((id) => lire(uid, id))
    .filter((l): l is Lu => l !== null)
    .map(vue)
    .sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
}

/** Sheet regenerated from the account's file, with its revision; `null` if the skin does not exist for this account. */
export function feuillePerso(uid: number, id: string): { css: string; rev: string } | null {
  const l = lire(uid, id);
  return l === null ? null : { css: l.rapport.css, rev: l.rev };
}

/** Writes the skin (manifest already checked) atomically; returns `true` if it replaces one, `null` if the cap (readable skins only) is reached. */
export async function enregistrerPerso(
  uid: number,
  manifeste: Record<string, unknown>,
  ecraser: boolean,
): Promise<boolean | null> {
  const id = String(manifeste["id"]);
  const existe = statIfPresent(path.posix.join(dossierCompte(uid), id)) !== undefined;
  if (!existe && listerPerso(uid).length >= persoMax()) return null;
  return ecrireNouveauDossier(manifeste as Dict, null, new Map(), new Map(), ecraser, dossierCompte(uid));
}

/** Deletes a skin of the account, readable or not (folder with a valid id); `false` if it did not exist. */
export async function supprimerPerso(uid: number, id: string): Promise<boolean> {
  const d = path.posix.join(dossierCompte(uid), id);
  if (!ID_RE.test(id) || statIfPresent(d) === undefined) return false;
  await rmtree(d, true);
  return true;
}

/** Removes the whole folder of a deleted account. */
export async function purgerPersoCompte(uid: number): Promise<void> {
  await rmtree(dossierCompte(uid), true);
}

/** Effective skin of an account: `perso:<id>` in `main` if the skin is its own and the feature is on, otherwise the common resolution; the console sees only the instance skins. */
export function resolveSkinCompte(uid: number, valeur: unknown, mode: ModeApp): string {
  if (typeof valeur === "string" && valeur.startsWith(PREFIXE_PERSO)) {
    const id = valeur.slice(PREFIXE_PERSO.length);
    return mode === "main" && persoActif() && lire(uid, id) !== null ? valeur : defaultSkin();
  }
  return resolveUserSkin(valeur);
}
