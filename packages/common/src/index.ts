// SPDX-License-Identifier: MIT
/** packages/common/src/index.ts — point d'entrée des utilitaires partagés. */
export { canonicalJson, floatLiteral, suffixSignatureJson } from "./canonical-json";
export { trimKeyText } from "./code-points";
export {
  bigintsAsRawJson,
  IntegerTooLongError,
  parseJsonExactInts,
  parseJsonLongInts,
  parseJsonNonFinite,
  parseStoredJson,
  stringifyExactInts,
} from "./json-parse";
export { DecimalJson } from "./json";
export { ErreurValidation, HttpError } from "./erreurs-http";
export type { Emplacement, ErreurPydantic } from "./erreurs-http";
export { hostname, percentDecode, port, urljoin, urlparse, urlsplit, urlunparse, urlunsplit } from "./url";
export type { UrlDecoupee } from "./url";
export { estDict } from "./dict";
export type { Dict } from "./dict";
export {
  CancelledError,
  delaiMinuterie,
  dormirMs,
  estAnnulationDemandee,
  estErreurAnnulation,
  raisonAnnulation,
} from "./annulation";
export { estCleEntiere } from "./ordre";
export { brancherJournal, journalDe, journalStderr } from "./journal";
export type { FabriqueJournal, Journal } from "./journal";
export { formatGabarit, tailleLisible } from "./format";
export { caseFold, isFolderNameAlnum } from "./unicode";
export { decoderUtf8, ErreurDecodage, estErreurValeur, messageErreurOs, messageRmtree } from "./fichiers";
export {
  expandHome,
  matchesWildcard,
  realpathLenient,
  statIfPresent,
  underRoot,
  UnresolvablePathError,
} from "./paths";
export {
  bitsInterdits,
  dossierDeConfiance,
  ecrireSecret,
  gidGroupeCle,
  groupeDonnees,
  modePartage,
} from "./droits";
export { contentTypeOf } from "./mimetypes";
export { blocsCorrespondants, getCloseMatches, ratio, unifiedDiff } from "./difflib";
export { finishTarArchive, paxRecord, signTarHeader, TAR_BLOCK_SIZE, tarPadding } from "./tar";
export {
  ArchiveZip,
  dateHeureLocale,
  decoderNom,
  ecrireZip,
  ErreurZip,
  finArchive,
  membresDuRepertoire,
  NOMS_COMPRESSION,
} from "./zip";
export type { DateHeureZip, EntreeZipEcrite, MembreZip } from "./zip";
export {
  adresseIpOuNul,
  dansReseau,
  estBoucleIp,
  estGlobaleIp,
  estLienLocalIp,
  estMulticastIp,
  estNonSpecifieeIp,
  estPriveeIp,
  estReserveeIp,
  ipv4Mappee,
  parseNetwork,
  texteIp,
} from "./adresse-ip";
export type { AdresseIp, Reseau } from "./adresse-ip";
export { sansFormule } from "./csv";
export { bestEffort, bestEffortDetached, isErrno, resetWarnThrottle, warnThrottled } from "./errors";
export { readEach, readOne } from "./read-items";
export { warnNameOnly, warnUnlessMissing } from "./trace";
export { safeSlice, trimChars, trimEndChars, trimStartChars } from "./text-slicing";
export { decimalFromText, integerFromText } from "./number-text";
export { fixedText, generalText } from "./number-format";
export { trimWhiteSpace } from "./white-space";
export { base64Strict } from "./base64-strict";
export { encodeUtf8Strict, Utf8EncodeError, utf8Lossy } from "./utf8-strict";
export { fileNote, folderKey, NOTE_FOLDERS, noteParts, standardFolder } from "./note-head";
export type { NoteFolder, NoteParts } from "./note-head";
