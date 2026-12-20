// SPDX-License-Identifier: MIT
/** apps/core/test/llm/environnement-fournisseurs.ts — to import first: the engine's environment and the session secret of the recorded answers. */
import { DOSSIER_MOTEUR } from "../moteur-environnement";

/** Secret d'instance des enregistrements (identifiants de session des flux reprenables). */
export const SECRET_VECTEURS = "secret-de-vecteurs-0123456789abcdef";

process.env["APP_SESSION_SECRET"] = SECRET_VECTEURS;
for (const nom of ["SSL_CERT_FILE", "SSL_CERT_DIR", "LLAMA_N_CTX_PER_SLOT", "LLM_REMOTE_N_CTX"])
  delete process.env[nom];

export { DOSSIER_MOTEUR };
