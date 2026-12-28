// SPDX-License-Identifier: MIT
/** apps/core/src/skills/ports.ts — what the skills take from the rest of the core (name of the account, root of its sandbox): interface and installation. */
import { ErreurPortAbsent } from "../llm/ports";

/** Username lookup by id and sandbox path resolution. */
interface PortComptesSkills {
  nomUtilisateur(uid: number): Promise<string | null>;
  /** Racine de la sandbox du compte (où vit le miroir `skills/`), `null` si inconnue. */
  racineSandbox(uid: number): Promise<string | null>;
}

let comptes: PortComptesSkills | null = null;

export function installerComptesSkills(impl: PortComptesSkills | null): void {
  comptes = impl;
}

export function comptesSkills(): PortComptesSkills {
  if (comptes === null) throw new ErreurPortAbsent("skills accounts not installed");
  return comptes;
}
