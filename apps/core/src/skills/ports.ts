// SPDX-License-Identifier: MIT
/** apps/core/src/skills/ports.ts — what the skills take from the rest of the core (name of the account, root of its sandbox): interface and installation. */
import path from "node:path";

import { getUsernameById } from "@elpis/auth";
import { realpathLenient } from "@elpis/common";
import { config, safeSandboxName } from "@elpis/config";
import type { Base } from "@elpis/db";

import type { CoreModule } from "../core-module";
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

/** Name of the account and root of its sandbox (`<SANDBOX_DIR>/<safe name>`, created by the tool host only). */
export function installerPortsSkills(base: Base): void {
  installerComptesSkills({
    nomUtilisateur: (uid) => getUsernameById(base, uid),
    racineSandbox: async (uid) => {
      const name = (await getUsernameById(base, uid)) || `user_${uid}`;
      return realpathLenient(path.posix.join(config.SANDBOX_DIR, safeSandboxName(name)));
    },
  });
}

export const module: CoreModule = {
  name: "skills-accounts",
  wire: { auth: (ctx) => installerPortsSkills(ctx.base) },
};
