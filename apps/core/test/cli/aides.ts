// SPDX-License-Identifier: MIT
/** apps/core/test/cli/aides.ts — gardes de test par `x-uid` (rôle relu en base comme `_require_admin`), garde interne réelle, comptes des vecteurs. */
import { createUser, creerGardes, ligneUtilisateur } from "@elpis/auth";
import type { DependancesAuth, DependancesJetons } from "@elpis/auth";
import type { Base } from "@elpis/db";
import type { FastifyRequest } from "fastify";

import type { Gardes } from "../../src/routes";
import { HttpError } from "@elpis/common";

export const SECRET = "secret-de-test-exploitation";

function uid(req: FastifyRequest): number {
  const brut = req.headers["x-uid"];
  if (!brut) throw new HttpError(401, "not logged in");
  const id = Number(brut);
  req.utilisateur = { id, username: null };
  return id;
}

async function role(base: Base, req: FastifyRequest, roles: number[], message: string): Promise<void> {
  const moi = await ligneUtilisateur(base, uid(req));
  if (!moi || !roles.includes(Number(moi.is_admin))) throw new HttpError(403, message);
}

export function dependancesAuth(base: Base): DependancesAuth & DependancesJetons {
  return {
    base,
    config: () => ({}),
    attributsCookie: () => ({ cookie_name: "s", same_site: "lax", https_only: false, max_age: 60 }),
    secret: () => SECRET,
    jetonService: () => "",
    revoquerOauth: async () => 0,
  };
}

/** Session, staff et admin par `x-uid` ; boucle locale et canal interne par les vraies gardes. */
export function gardesDeTest(base: Base): Gardes {
  const vraies = creerGardes(dependancesAuth(base));
  return {
    ...vraies,
    session: (req) => {
      uid(req);
    },
    staff: (req) => role(base, req, [1, 2], "Staff required"),
    admin: (req) => role(base, req, [1], "Admin required"),
  };
}

/** Corps d'un formulaire comme httpx : multipart (champs puis fichiers) dès qu'il y a un fichier, sinon urlencoded. */
export function formulaire(
  champs: Record<string, string>,
  fichiers: Record<string, [string, Buffer, string]>,
): { payload: Buffer; headers: Record<string, string> } {
  if (Object.keys(fichiers).length === 0) {
    return {
      payload: Buffer.from(new URLSearchParams(champs).toString()),
      headers: { "content-type": "application/x-www-form-urlencoded" },
    };
  }
  const borne = "borne-de-test-exploitation";
  const morceaux: Buffer[] = [];
  for (const [nom, valeur] of Object.entries(champs))
    morceaux.push(
      Buffer.from(`--${borne}\r\nContent-Disposition: form-data; name="${nom}"\r\n\r\n${valeur}\r\n`),
    );
  for (const [nom, [fichier, octets, type]] of Object.entries(fichiers)) {
    morceaux.push(
      Buffer.from(
        `--${borne}\r\nContent-Disposition: form-data; name="${nom}"; filename="${fichier}"\r\nContent-Type: ${type}\r\n\r\n`,
      ),
      octets,
      Buffer.from("\r\n"),
    );
  }
  morceaux.push(Buffer.from(`--${borne}--\r\n`));
  return {
    payload: Buffer.concat(morceaux),
    headers: { "content-type": `multipart/form-data; boundary=${borne}` },
  };
}

/** Comptes des vecteurs, dans le même ordre (identifiants 1, 2, 3). */
export async function comptesDeTest(base: Base): Promise<Record<string, number>> {
  return {
    admin: await createUser(base, "admin", "mdp-admin", { isAdmin: 1 }),
    alice: await createUser(base, "alice", "mdp-alice", { isAdmin: 0 }),
    modo: await createUser(base, "modo", "mdp-modo", { isAdmin: 2 }),
  };
}
