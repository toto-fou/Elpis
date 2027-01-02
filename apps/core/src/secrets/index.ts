// SPDX-License-Identifier: MIT
/** apps/core/src/secrets/index.ts — API of the "Secrets" vault for the rest of the core (connectors, tools, commands). */
export { ErreurSecret, refusDeCle } from "./erreurs";
export { secretAad, exactHost, normalizeScope, exactHttpOrigin, validateName } from "./scope";
export type { BoundColumns } from "./scope";
export {
  aadLigne,
  creerSecret,
  listerSecrets,
  modifierSecret,
  rotation,
  supprimerSecret,
  verifierSecret,
} from "./stockage";
export type { Acteur, DonneesSecret, ModifSecret, Proprietaire } from "./stockage";
export { isAttached, readSecretForUse } from "./usage";
export type { UsageContext, UsageRequest, ResolvedSecret } from "./usage";
export { conversationRacine } from "./attache";
export { refusMcpEnHttp } from "./mcp";
export { rechiffrerCoffre, secretsParCle } from "./cle";
export type { RapportRechiffrement } from "./cle";
