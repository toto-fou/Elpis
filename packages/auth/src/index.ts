// SPDX-License-Identifier: MIT
/** packages/auth/src/index.ts — sessions, CSRF, access guards, revocations and personal tokens of the core. */
export * from "./cookie";
export { estInterSite, netlocUrl } from "./csrf";
export {
  creerGardes,
  exigerRole,
  dependancesSession,
  exigerUtilisateur,
  ligneAcces,
  ligneSession,
  ligneUtilisateur,
  revaliderFlux,
} from "./garde";
export type { DependancesAuth, MotifRefus } from "./garde";
export * from "./installer";
export {
  analyserMandataires,
  cleAdresse,
  cleAdresseExacte,
  estMandataireDeConfiance,
  ipDuClient,
  mandatairesDuJournal,
} from "./ip-client";
export type { Reseau } from "./ip-client";
export * from "./local";
export * from "./revocations";
export {
  accesPerime,
  accesPerimeDe,
  compteSuspendu,
  mustChangePassword,
  lireFraicheurs,
} from "./etat-compte";
export type { Fraicheurs, PorteFraicheur } from "./etat-compte";
export * from "./ouverture";
export { sessionUserIdSchema } from "./session-schema";
export { metaSession, Session, validerSession } from "./session";
export type { DependancesSession, LigneUtilisateur, MetaSession } from "./session";
export * from "./jetons";
export * from "./defaut";
export * from "./comptes";
export * from "./groupes";
export { parseStoredSettings, reglagesDepuis, storedSettingsFromText } from "./stored-settings-schema";
export type { StoredSettings } from "./stored-settings-schema";
export {
  authenticateClient,
  checkResource,
  compteDuJeton,
  deleteClient,
  ErreurOAuth,
  estClientCimd,
  exchangeCode,
  famillesDePortee,
  getClient,
  issueCode,
  listClients,
  listGrants,
  politiqueOauth,
  redirectionCorrespond,
  refresh,
  registerClient,
  resolveClient,
  RESOURCE_PATH,
  resourceBase,
  revokeGrant,
  revokeToken,
  revoquerOauthDuCompte,
  supprimerOauthCompte,
  SCOPE_PREFIX,
  scopesSupported,
  verifyAccessToken,
} from "./oauth";
export type { ClientOAuth, DependancesOAuth, PolitiqueOAuth } from "./oauth";
