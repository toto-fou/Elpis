// SPDX-License-Identifier: MIT
/** packages/security/src/index.ts — point d'entrée de la sécurité partagée du core et du toolhost. */
export {
  coerceToFernetKey,
  cleFernetPresente,
  configurerChiffrement,
  decrypt,
  decryptStrict,
  deriveFernetKey,
  encrypt,
  EncryptionUnavailable,
  encryptionKeyPath,
  estJetonFernet,
  Fernet,
  InvalidToken,
  loadOrCreateKey,
} from "./chiffrement";
export type { SourceCle } from "./chiffrement";
export * from "./coffre";
export * from "./identite";
export * from "./mots-de-passe";
export { brancherComptes, brancherJournal } from "./ports";
export type { ComptesEnBase, FabriqueJournal, Journal } from "./ports";
export { Base64DecodeError, urlsafeB64Decode } from "./base64";
export {
  arreterAudit,
  auditCodeExec,
  auditEvent,
  auditLogin,
  cleAuditCourante,
  configureAudit,
  defaultAuditDir,
  auditCleRequise,
  defaultAuditKeyPath,
  demarrerAudit,
  empreinteIdentifiant,
  etatEcritureAudit,
  FICHIER_AUDIT,
  issueParDefaut,
  JOUR_AUDIT,
  lireCleAudit,
  oublierConfigurationAudit,
  texteBorne,
} from "./audit";
export type { EvenementAudit, IssueAudit, ReglagesAudit } from "./audit";
export { auditLecture, auditRafale, viderRafalesAudit } from "./audit-agregat";
export { verifierJournalAudit } from "./audit-verification";
export type { ResultatVerificationAudit } from "./audit-verification";
export * from "./interne";
export * from "./ssrf";
export * from "./machine";
export * from "./url-whatwg";
export * from "./confinement";
export * from "@elpis/common/marqueurs-tour";
export * from "./secrets";
export * from "./sous-agent";
