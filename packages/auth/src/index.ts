// SPDX-License-Identifier: MIT
/** packages/auth/src/index.ts — sessions, CSRF, gardes d'accès, révocations et jetons personnels du core. */
export * from "./cookie";
export { estInterSite, METHODES_MUTANTES, netlocUrl, PREFIXES_EXEMPTES_CSRF } from "./csrf";
export type { Entetes } from "./csrf";
export {
  CHEMINS_SI_MOT_DE_PASSE_A_CHANGER,
  creerGardes,
  exigerJetonInterne,
  exigerJetonService,
  exigerRole,
  dependancesSession,
  exigerUtilisateur,
  ligneAcces,
  ligneSession,
  ligneUtilisateur,
  revaliderFlux,
  signalerRefus,
} from "./garde";
export type { DependancesAuth, GardeAuth, MotifRefus } from "./garde";
export * from "./installer";
export {
  adressePair,
  analyserMandataires,
  cleAdresse,
  cleAdresseExacte,
  estMandataireDeConfiance,
  ipClient,
  ipDuClient,
  MANDATAIRES_DU_JOURNAL_PAR_DEFAUT,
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
  localReserveDe,
} from "./etat-compte";
export type { Fraicheurs, PorteFraicheur } from "./etat-compte";
export * from "./ouverture";
export { sessionUserIdSchema } from "./session-schema";
export { fluxEncoreValide, metaSession, Session, validerSession } from "./session";
export type { DependancesSession, EtatMinSession, LigneUtilisateur, MetaSession } from "./session";
export * from "./jetons";
export * from "./defaut";
export * from "./comptes";
export * from "./groupes";
export { parseStoredSettings, storedSettingsFromText } from "./stored-settings-schema";
export type { StoredSettings } from "./stored-settings-schema";
export {
  ACCESS_PREFIX,
  authenticateClient,
  checkResource,
  CODE_TTL_S,
  compteDuJeton,
  deleteClient,
  empreinte,
  ErreurOAuth,
  estBoucleLocale,
  estClientCimd,
  exchangeCode,
  famillesDePortee,
  fetchCimd,
  getClient,
  issueCode,
  listClients,
  listGrants,
  MAX_CLIENTS,
  pkceOk,
  politiqueOauth,
  portee,
  redirectionCorrespond,
  redirectionPermise,
  refresh,
  REFRESH_PREFIX,
  registerClient,
  resolveClient,
  RESOURCE_PATH,
  resourceBase,
  resourceFamily,
  revokeGrant,
  revokeToken,
  revoquerOauthDuCompte,
  supprimerOauthCompte,
  SCOPE_ALL,
  SCOPE_PREFIX,
  scopesSupported,
  validerMetadonnees,
  verifyAccessToken,
} from "./oauth";
export type {
  ClientDuRelais,
  ClientOAuth,
  DemandeCode,
  DependancesOAuth,
  Echange,
  MetadonneesClient,
  PolitiqueOAuth,
  Rafraichissement,
} from "./oauth";
