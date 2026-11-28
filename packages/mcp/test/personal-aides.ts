// SPDX-License-Identifier: MIT
/** packages/mcp/test/personal-aides.ts — the personal-entry functions of the package called with an entry as a test writes it (an object read once through the typed reader, as the callers do): an entry that does not read gives what a caller gives it (no configuration, an unreadable secret, an empty view). */
import type { Dict } from "@elpis/common";
import type { Base } from "@elpis/db";

import {
  appliquerSecretsPerso as appliquerSecrets,
  mergePersonalMcp as fusionner,
  personalPublic as vue,
  personalToConfig as configDe,
  readStoredServer,
  secretsPerso as secrets,
  secretsVides,
  splitStoredServers,
  prechaufferGardeUrl as prechauffer,
} from "../src";
import type { ConfigMcp, StoredServer } from "../src";
import type { ContexteSecretMcp, EtatSecrets, FusionPerso, SecretsServeur } from "../src";
import type { ActeurMcp } from "../src";

export const stored = (raw: unknown): StoredServer => {
  const e = readStoredServer(raw);
  if (e === null) throw new Error("test entry does not read");
  return e;
};

export function secretsPerso(
  base: Base,
  proprietaire: number | null,
  raw: unknown,
  contexte?: ContexteSecretMcp,
): Promise<EtatSecrets> {
  const e = readStoredServer(raw);
  return e === null
    ? Promise.resolve({ valeur: secretsVides(), erreur: "undecryptable" })
    : secrets(base, proprietaire, e, contexte);
}

export async function personalToConfig(
  raw: unknown,
  options: { confiance?: boolean; secrets?: SecretsServeur | null } = {},
): Promise<ConfigMcp> {
  const e = readStoredServer(raw);
  return e === null ? {} : configDe(e, options);
}

export function personalPublic(raw: unknown, etat?: EtatSecrets): Dict {
  const e = readStoredServer(raw);
  return e === null ? {} : vue(e, etat);
}

export function mergePersonalMcp(
  oldList: unknown,
  received: unknown,
  options?: { confiance?: boolean; secrets?: ReadonlyMap<string, EtatSecrets> },
): Promise<FusionPerso[]> {
  const { entries, unreadable } = splitStoredServers(oldList);
  return fusionner(entries, received, { ...options, unreadable });
}

export function appliquerSecretsPerso(
  base: Base,
  proprietaire: number,
  anciens: readonly unknown[],
  fusion: readonly FusionPerso[],
  acteur: ActeurMcp,
): Promise<Dict[]> {
  const { entries, unreadable } = splitStoredServers(anciens);
  return appliquerSecrets(base, proprietaire, entries, unreadable, fusion, acteur);
}

export function prechaufferGardeUrl(recus: unknown, anciens: unknown): Promise<void> {
  return prechauffer(recus, splitStoredServers(anciens).entries);
}
