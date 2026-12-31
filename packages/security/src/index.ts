// SPDX-License-Identifier: MIT
/** packages/security/src/index.ts — entry point of the security code shared by the core and the toolhost. */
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
export * from "./coffre";
export * from "./identite";
export * from "./mots-de-passe";
export { Base64DecodeError, urlsafeB64Decode } from "./base64";
export {
  stopAudit,
  auditCodeExec,
  auditEvent,
  auditLogin,
  beforeAuditStop,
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
export type { AuditOutcome } from "./audit";
export { auditLecture, auditRafale, creerAgregatAudit, viderRafalesAudit } from "./audit-agregat";
export { verifierJournalAudit } from "./audit-verification";
export type { ResultatVerificationAudit } from "./audit-verification";
export * from "./interne";
export * from "./ssrf";
export * from "./machine";
export * from "./relay-socket";
export * from "./url-whatwg";
export * from "./confinement";
export * from "@elpis/common/marqueurs-tour";
export * from "./secrets";
export * from "./sous-agent";
