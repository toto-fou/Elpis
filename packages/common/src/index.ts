// SPDX-License-Identifier: MIT
/** packages/common/src/index.ts — entry point of the shared utilities. */
export { canonicalJson, floatLiteral, suffixSignatureJson } from "./canonical-json";
export { isLeapYear, localDay, localStamp, localTime, nowSeconds } from "./clock";
export { isAscii, trimKeyText } from "./code-points";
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
export type { Emplacement } from "./erreurs-http";
export { hostname, normalHost, percentDecode, port } from "./url";
export { urljoin, urlparse, urlsplit, urlunparse, urlunsplit, webAddress } from "./url";
export { userInfo } from "./url";
export type { SplitUrl } from "./url";
export { asObject, estDict, finiteNumber, hasKeys, textOf } from "./dict";
export type { Dict } from "./dict";
export {
  CancelledError,
  DelaiDepasse,
  delaiMinuterie,
  dormirMs,
  estAnnulationDemandee,
  estErreurAnnulation,
  pauseSeconds,
  raisonAnnulation,
  signalBorne,
  within,
} from "./annulation";
export { estCleEntiere } from "./ordre";
export { brancherJournal, journalDe, journalStderr } from "./journal";
export type { FabriqueJournal, Journal } from "./journal";
export { formatGabarit, readableSize, scaledSize } from "./format";
export { caseFold, isFolderNameAlnum } from "./unicode";
export {
  decodeReplacing,
  decoderUtf8,
  ErreurDecodage,
  estErreurValeur,
  messageErreurOs,
  messageRmtree,
  readTextLf,
} from "./fichiers";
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
export { setBounded } from "./bounded-map";
export { blocsCorrespondants, getCloseMatches, ratio, unifiedDiff } from "./difflib";
export { finishTarArchive, TAR_BLOCK_SIZE, tarChecksum, tarMember } from "./tar";
export {
  archiveEnd,
  ArchiveZip,
  centralHeader,
  dataPosition,
  dateHeureLocale,
  dosDateTime,
  ecrireZip,
  ErreurZip,
  findDirectory,
  localHeader,
  localNameLength,
  memberContent,
  membresDuRepertoire,
  zip64End,
  zip64Extra,
} from "./zip";
export type { DateHeureZip, EntreeZipEcrite, MembreZip, WrittenMember } from "./zip";
export {
  adresseIpOuNul,
  bareIp,
  dansReseau,
  estBoucleIp,
  estGlobaleIp,
  estLienLocalIp,
  estMulticastIp,
  estNonSpecifieeIp,
  estPriveeIp,
  ipv4Mappee,
  parseNetwork,
  parseNetworks,
  texteIp,
} from "./adresse-ip";
export type { AdresseIp, Reseau } from "./adresse-ip";
export { sansFormule } from "./csv";
export {
  bestEffort,
  bestEffortDetached,
  errorMessage,
  isAbsent,
  isErrno,
  resetWarnThrottle,
  warnThrottled,
} from "./errors";
export { readEach, readOne } from "./read-items";
export { warnNameOnly, warnUnlessMissing } from "./trace";
export { safeSlice, splitFields, trimChars, trimEndChars, trimStartChars } from "./text-slicing";
export { decimalFromText, integerFromText } from "./number-text";
export { fixedText, generalText } from "./number-format";
export { splitWords, trimWhiteSpace } from "./white-space";
export { base64Strict } from "./base64-strict";
export { encodeUtf8Strict, isDecodeError, UTF8, Utf8EncodeError, utf8Lossy } from "./utf8-strict";
export { fileNote, folderKey, NOTE_FOLDERS, noteParts } from "./note-head";
export { inParallel } from "./parallel";
export { inTurn, Places } from "./places";
