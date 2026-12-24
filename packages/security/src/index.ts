// SPDX-License-Identifier: MIT
/** packages/security/src/index.ts — point d'entrée de la sécurité partagée du core et du toolhost. */
export {
  coerceToFernetKey,
  cleFernetPresente,
  configurerChiffrement,
  decryptStrict,
  deriveFernetKey,
  EncryptionUnavailable,
  encryptionKeyPath,
  estJetonFernet,
  Fernet,
  InvalidToken,
} from "./chiffrement";
export type { SourceCle } from "./chiffrement";
export * from "./coffre";
export * from "./identite";
export * from "./mots-de-passe";
export { brancherComptes, brancherJournal } from "./ports";
export type { ComptesEnBase, FabriqueJournal, Journal } from "./ports";
export { Base64DecodeError, urlsafeB64Decode } from "./base64";
export {
  stopAudit,
  auditCodeExec,
  auditEvent,
  auditLogin,
  currentAuditKey,
  configureAudit,
  defaultAuditDir,
  auditKeyRequired,
  defaultAuditKeyPath,
  startAudit,
  identifierFingerprint,
  auditWriteState,
  AUDIT_FILE,
  defaultOutcome,
  AUDIT_DAY,
  readAuditKey,
  forgetAuditConfiguration,
  boundedText,
} from "./audit";
export type { AuditEvent, AuditOutcome, AuditSettings } from "./audit";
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
