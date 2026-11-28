// SPDX-License-Identifier: MIT
/** packages/security/src/chiffrement.ts — secrets chiffrés au repos : Fernet et clé maître. */
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { isAbsolute } from "node:path";

import { encodeUtf8Strict, journalDe, trimKeyText, warnThrottled } from "@elpis/common";
import { UNREADABLE } from "@elpis/config";

import { Base64DecodeError, urlsafeB64Decode, urlsafeB64Encode } from "./base64";
import { egauxEnTempsConstant } from "./mots-de-passe";
import { decodeUtf8Strict } from "./outils";

export class InvalidToken extends Error {
  constructor() {
    super("jeton Fernet invalide");
    this.name = "InvalidToken";
  }
}

/** No master key is set (environment, config.json, readable key file): a legacy token cannot be read. */
export class EncryptionUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EncryptionUnavailable";
  }
}

const MAX_CLOCK_SKEW = 60n;
const MESSAGE_CLE = "Fernet key must be 32 url-safe base64-encoded bytes.";

interface ClesFernet {
  signature: Buffer;
  chiffrement: Buffer;
}

/** The signing and encryption halves of a Fernet key, or `null` when the key is not 32 bytes of URL-safe base64. */
function keyParts(key: string | Uint8Array): ClesFernet | null {
  let raw: Buffer;
  try {
    raw = urlsafeB64Decode(key);
  } catch (e) {
    if (e instanceof Base64DecodeError) return null;
    throw e;
  }
  return raw.length === 32 ? { signature: raw.subarray(0, 16), chiffrement: raw.subarray(16) } : null;
}

/** `keyParts` of a key the caller gives as valid: a `RangeError` with the message of `cryptography` otherwise. */
function requiredKeyParts(key: string | Uint8Array): ClesFernet {
  const parts = keyParts(key);
  if (parts === null) throw new RangeError(MESSAGE_CLE);
  return parts;
}

function entier(v: number | bigint, nom: string): bigint {
  if (typeof v === "bigint") return v;
  if (!Number.isInteger(v)) throw new RangeError(`${nom} doit être un entier`);
  return BigInt(v);
}

function secondes(): bigint {
  return BigInt(Math.floor(Date.now() / 1000));
}

function chiffrerParties(
  cles: ClesFernet,
  donnees: Uint8Array,
  heure: number | bigint,
  iv: Uint8Array,
): string {
  if (iv.length !== 16) throw new RangeError(`Invalid IV size (${iv.length}) for CBC.`);
  const t = entier(heure, "current_time");
  if (t < 0n || t >= 1n << 64n) throw new RangeError("int too big to convert");
  const entete = Buffer.alloc(9);
  entete[0] = 0x80;
  entete.writeBigUInt64BE(t, 1);
  const aes = createCipheriv("aes-128-cbc", cles.chiffrement, iv);
  const parties = Buffer.concat([entete, iv, aes.update(donnees), aes.final()]);
  const mac = createHmac("sha256", cles.signature).update(parties).digest();
  return urlsafeB64Encode(Buffer.concat([parties, mac]));
}

function donneesNonVerifiees(token: string | Uint8Array): [bigint, Buffer] {
  let data: Buffer;
  try {
    data = urlsafeB64Decode(token);
  } catch (e) {
    if (e instanceof Base64DecodeError) throw new InvalidToken();
    throw e;
  }
  if (data.length < 9 || data[0] !== 0x80) throw new InvalidToken();
  return [data.readBigUInt64BE(1), data];
}

function verifierSignature(cles: ClesFernet, data: Buffer): void {
  const fin = Math.max(0, data.length - 32);
  const attendu = createHmac("sha256", cles.signature).update(data.subarray(0, fin)).digest();
  const recu = data.subarray(fin);
  if (!egauxEnTempsConstant(recu, attendu)) throw new InvalidToken();
}

/** Unpadder PKCS7 de `cryptography` : dernier octet n dans 1..16 et n octets égaux à n. */
function retirerRembourrage(clair: Buffer): Buffer {
  const n = clair.length > 0 ? (clair[clair.length - 1] ?? 0) : 0;
  let ecart = n === 0 || n > 16 ? 1 : 0;
  for (let i = 1; i <= 16 && i <= clair.length; i++) {
    ecart |= (i <= n ? 1 : 0) & ((clair[clair.length - i] ?? 0) === n ? 0 : 1);
  }
  if (ecart !== 0) throw new InvalidToken();
  return clair.subarray(0, clair.length - n);
}

function dechiffrerDonnees(
  cles: ClesFernet,
  data: Buffer,
  horodatage: bigint,
  temps: readonly [bigint, bigint] | null,
): Buffer {
  if (temps !== null) {
    const [ttl, maintenant] = temps;
    if (horodatage + ttl < maintenant) throw new InvalidToken();
    if (maintenant + MAX_CLOCK_SKEW < horodatage) throw new InvalidToken();
  }
  verifierSignature(cles, data);
  const chiffre = data.subarray(25, Math.max(25, data.length - 32));
  if (chiffre.length % 16 !== 0) throw new InvalidToken();
  const aes = createDecipheriv("aes-128-cbc", cles.chiffrement, data.subarray(9, 25));
  aes.setAutoPadding(false);
  return retirerRembourrage(Buffer.concat([aes.update(chiffre), aes.final()]));
}

/** Forme d'un jeton Fernet, sans clé : base64url stricte, version 0x80, IV, blocs AES entiers, HMAC. */
export function estJetonFernet(valeur: string): boolean {
  if (!/^[A-Za-z0-9_-]+={0,2}$/.test(valeur)) return false;
  try {
    const [, data] = donneesNonVerifiees(valeur);
    return data.length >= 73 && (data.length - 57) % 16 === 0;
  } catch (e) {
    if (e instanceof InvalidToken) return false;
    throw e;
  }
}

/** Fernet de `cryptography` : AES-128-CBC, PKCS7, HMAC-SHA256 ; base64url(0x80‖heure‖IV‖chiffré‖HMAC). */
export class Fernet {
  readonly #cles: ClesFernet;

  constructor(key: string | Uint8Array) {
    this.#cles = requiredKeyParts(key);
  }

  static generateKey(): string {
    return urlsafeB64Encode(randomBytes(32));
  }

  encrypt(data: Uint8Array): string {
    return this.encryptAtTime(data, Math.floor(Date.now() / 1000));
  }

  encryptAtTime(data: Uint8Array, currentTime: number | bigint): string {
    return chiffrerParties(this.#cles, data, currentTime, randomBytes(16));
  }

  /** Sans `ttl`, l'heure du jeton n'est pas contrôlée (comme `cryptography`). */
  decrypt(token: string | Uint8Array, ttl: number | bigint | null = null): Buffer {
    const [horodatage, data] = donneesNonVerifiees(token);
    const temps = ttl === null ? null : ([entier(ttl, "ttl"), secondes()] as const);
    return dechiffrerDonnees(this.#cles, data, horodatage, temps);
  }

  decryptAtTime(token: string | Uint8Array, ttl: number | bigint, currentTime: number | bigint): Buffer {
    const [horodatage, data] = donneesNonVerifiees(token);
    return dechiffrerDonnees(this.#cles, data, horodatage, [
      entier(ttl, "ttl"),
      entier(currentTime, "current_time"),
    ]);
  }
}

/** `_encrypt_from_parts` : IV et heure imposés, pour les vecteurs seulement (jamais pour un vrai secret). */
export function encryptFromParts(
  key: string | Uint8Array,
  data: Uint8Array,
  currentTime: number | bigint,
  iv: Uint8Array,
): string {
  return chiffrerParties(requiredKeyParts(key), data, currentTime, iv);
}

/** Toute chaîne → clé Fernet déterministe : base64url(sha256(secret)). */
export function deriveFernetKey(secret: string): string {
  return urlsafeB64Encode(createHash("sha256").update(encodeUtf8Strict(secret)).digest());
}

/** Clé Fernet acceptée telle quelle (décodage tolérant de Python compris), sinon dérivée de la chaîne. */
export function coerceToFernetKey(value: string): string {
  const brute = trimKeyText(value);
  return keyParts(brute) === null ? deriveFernetKey(brute) : brute;
}

/** `Path(DB_PATH).parent / ".encryption_key"` lu comme PurePosixPath (`//` gardé, `.` retiré). */
export function encryptionKeyPath(dbPath: string): string {
  const racine =
    dbPath.startsWith("//") && !dbPath.startsWith("///") ? "//" : dbPath.startsWith("/") ? "/" : "";
  const parties = dbPath.split("/").filter((p) => p !== "" && p !== ".");
  parties.pop();
  parties.push(".encryption_key");
  return racine + parties.join("/");
}

/** APP_ENCRYPTION_KEY, `app.encryption_key` de config.json, et `encryptionKeyPath(DB_PATH)` (absolu). */
export interface SourceCle {
  cleEnv?: string | null | undefined;
  /** `app.encryption_key` as the config.json schema reads it: the text as written (`""` when unset), or `UNREADABLE` when it is not text. */
  cleConfig?: string | typeof UNREADABLE | undefined;
  fichierCle: string;
  /** `APP_ENCRYPTION_KEY_PATH` : fichier explicite lu seulement (jamais créé, `fichierCle` ignoré). */
  fichierExplicite?: string | null | undefined;
}

/** `_as_str(v, "")` d'un texte : absent ou blanc vaut « non défini ». */
function texteDefini(v: string | null | undefined): string {
  return v && trimKeyText(v) ? v : "";
}

function codeErreur(e: unknown): unknown {
  return (e as { code?: unknown } | null)?.code;
}

/** Why a key source gives no key: the file is missing, cannot be read, or holds no usable key text. */
type Refusal = "missing" | "unreadable" | "malformed";

type LectureCle =
  { absent: true } | { absent: false; texte: string | null; reason: Exclude<Refusal, "missing"> };

/** `_lire_cle`: absent on ENOENT/ENOTDIR only; text `null` with its reason class when unreadable, not UTF-8 or blank. */
function lireCle(fichier: string): LectureCle {
  let octets: Buffer;
  try {
    octets = readFileSync(fichier);
  } catch (e) {
    const code = codeErreur(e);
    if (code === "ENOENT" || code === "ENOTDIR") return { absent: true };
    return { absent: false, texte: null, reason: "unreadable" };
  }
  const decoded = decodeUtf8Strict(octets);
  if (decoded === undefined) return { absent: false, texte: null, reason: "malformed" };
  const texte = trimKeyText(decoded.replace(/\r\n?/g, "\n"));
  return { absent: false, texte: texte || null, reason: "malformed" };
}

const CONFIG_SOURCE = "app.encryption_key (config.json)";
const KEY_FILE_SOURCE = "the key file next to the database";

/** Throttled warning naming the refused source and the reason class, never the key nor the file content. */
function refuse(origin: string, reason: Refusal): null {
  warnThrottled(
    `legacy master key: ${origin} refused (${reason})`,
    new Error("no master key"),
    journalDe("encryption"),
  );
  return null;
}

let source: SourceCle | null = null;
let lecteur: Fernet | null = null;

/** Source de la clé maître (démarrage, tests) ; la résolution reste paresseuse et mémorisée. */
export function configurerChiffrement(s: SourceCle): void {
  source = s;
  lecteur = null;
}

/** Key of a readable file holding key text, never created; otherwise a traced refusal, except a missing file when `missingRefused` is false. */
function cleDuFichierSansCreer(fichier: string, origin: string, missingRefused: boolean): string | null {
  const lue = lireCle(fichier);
  if (lue.absent) return missingRefused ? refuse(origin, "missing") : null;
  return lue.texte ? coerceToFernetKey(lue.texte) : refuse(origin, lue.reason);
}

/** Master key already set (environment, config.json, readable key file), never created; `null` otherwise, the refused source traced (a missing key file next to the database means no legacy key, not traced). */
function cleExistante(s: SourceCle): string | null {
  const env = texteDefini(s.cleEnv);
  if (env) return env.isWellFormed() ? coerceToFernetKey(env) : refuse("APP_ENCRYPTION_KEY", "malformed");
  if (s.cleConfig === UNREADABLE) return refuse(CONFIG_SOURCE, "malformed");
  const json = texteDefini(s.cleConfig);
  if (json) return json.isWellFormed() ? coerceToFernetKey(json) : refuse(CONFIG_SOURCE, "malformed");
  const explicite = texteDefini(s.fichierExplicite);
  if (explicite)
    return isAbsolute(explicite)
      ? cleDuFichierSansCreer(explicite, "APP_ENCRYPTION_KEY_PATH", true)
      : refuse("APP_ENCRYPTION_KEY_PATH", "malformed");
  if (!isAbsolute(s.fichierCle)) return refuse(KEY_FILE_SOURCE, "malformed");
  return cleDuFichierSansCreer(s.fichierCle, KEY_FILE_SOURCE, false);
}

/** Cipher of the master key already set, kept once found until the source changes; never a new key (it would open no stored token). */
function cipherExistant(): Fernet | null {
  if (source === null)
    throw new Error("chiffrement non configuré : appeler configurerChiffrement() au démarrage");
  if (lecteur === null) {
    const cle = cleExistante(source);
    if (cle) lecteur = new Fernet(cle);
  }
  return lecteur;
}

/** Une clé maître existe pour relire les anciens chiffrés (aucune n'est créée pour le savoir). */
export function cleFernetPresente(): boolean {
  return cipherExistant() !== null;
}

/** Clair d'un jeton de la clé maître pour une reprise de données : `InvalidToken` (jeton illisible, autre clé) ou `EncryptionUnavailable` (aucune clé, jamais créée ici), jamais "". */
export function decryptStrict(token: string): string {
  const f = cipherExistant();
  if (f === null)
    throw new EncryptionUnavailable("Clé de chiffrement indisponible — définir APP_ENCRYPTION_KEY.");
  const plaintext = decodeUtf8Strict(f.decrypt(token));
  if (plaintext === undefined) throw new InvalidToken();
  return plaintext;
}
