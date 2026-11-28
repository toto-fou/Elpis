// SPDX-License-Identifier: MIT
/** packages/security/src/mots-de-passe.ts — PBKDF2 des mots de passe, empreintes de jetons, compare_digest. */
import { createHash, pbkdf2, randomBytes, timingSafeEqual } from "node:crypto";

import { encodeUtf8Strict, warnThrottled } from "@elpis/common";
import { envInt } from "@elpis/config";

import { estAscii } from "./outils";

/** Itérations des nouveaux hachages : ne pas les baisser pour gagner du temps. */
export const PASSWORD_ITERATIONS = 600_000;
/** Itérations du format historique (empreinte hexadécimale seule, sel dans `pass_salt`). */
const ITERATIONS_HISTORIQUES = 150_000;
const PREFIXE_HACHAGE = "pbkdf2_sha256";
const LONGUEUR_EMPREINTE = 32;
const SEL_FACTICE = Buffer.alloc(16);

/** Pairs of ASCII hex digits, either case, nothing else: how salts and digests are written (`.hex()`). */
const HEX_PAIRS = /^(?:[0-9A-Fa-f]{2})*$/u;

/** Bytes of a stored hexadecimal text, `null` when it is not pairs of ASCII hex digits. */
export function hexBytes(text: string): Buffer | null {
  return HEX_PAIRS.test(text) ? Buffer.from(text, "hex") : null;
}

/** `hmac.compare_digest` : textes ASCII ou octets, jamais mélangés ; longueurs différentes → faux. */
export function compareDigest(a: string | Uint8Array, b: string | Uint8Array): boolean {
  if (typeof a === "string" && typeof b === "string") {
    if (!estAscii(a) || !estAscii(b)) {
      throw new TypeError("comparing strings with non-ASCII characters is not supported");
    }
    return egauxEnTempsConstant(Buffer.from(a, "latin1"), Buffer.from(b, "latin1"));
  }
  if (typeof a !== "string" && typeof b !== "string") return egauxEnTempsConstant(a, b);
  throw new TypeError("a bytes-like object is required, not 'str'");
}

/** Octets égaux à temps constant ; longueurs différentes → faux, après une comparaison factice. */
export function egauxEnTempsConstant(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    timingSafeEqual(a, a);
    return false;
  }
  return timingSafeEqual(a, b);
}

/** `secrets.token_hex` : sel d'un mot de passe (16 octets). */
export function tokenHex(nbytes = 32): string {
  return randomBytes(nbytes).toString("hex");
}

/** `secrets.token_urlsafe` : base64url sans `=`. */
export function tokenUrlsafe(nbytes = 32): string {
  return randomBytes(nbytes).toString("base64url");
}

/** `tokens.digest` : seule l'empreinte SHA-256 d'un jeton personnel est gardée en base. */
export function tokenDigest(token: string): string {
  return createHash("sha256").update(encodeUtf8Strict(token)).digest("hex");
}

const DEFAULT_THREADS = 1;

/** Pool libuv que Node créera : UV_THREADPOOL_SIZE lu comme `atoi`, 4 par défaut, borné à 1..1024. */
function taillePoolLibuv(env: Readonly<Record<string, string | undefined>>): number {
  const brut = env["UV_THREADPOOL_SIZE"];
  if (brut === undefined) return 4;
  const n = Number.parseInt(brut, 10);
  if (Number.isNaN(n) || n === 0) return 1;
  return n < 0 || n > 1024 ? 1024 : n;
}

/** `APP_PWHASH_THREADS` (1..16, un par défaut), sous le pool libuv moins un : Node garde un fil libre. */
export function maxWorkers(env: Readonly<Record<string, string | undefined>> = process.env): number {
  const n = envInt(env, "APP_PWHASH_THREADS") ?? DEFAULT_THREADS;
  return Math.max(1, Math.min(n, 16, taillePoolLibuv(env) - 1));
}

class FileOperations {
  private actives = 0;
  private readonly enAttente: (() => void)[] = [];
  private readonly maximum: number;

  constructor(maximum: number) {
    this.maximum = maximum;
  }

  async executer<T>(operation: () => T | Promise<T>): Promise<T> {
    if (this.actives < this.maximum) this.actives++;
    else await new Promise<void>((reprendre) => this.enAttente.push(reprendre));
    try {
      return await operation();
    } finally {
      const suivante = this.enAttente.shift();
      if (suivante !== undefined) suivante();
      else this.actives--;
    }
  }
}

let file: FileOperations | null = null;

/** `run_password_op` : exécute `operation` quand une place se libère (taille lue au premier appel). */
export function runPasswordOp<T>(operation: () => T | Promise<T>): Promise<T> {
  file ??= new FileOperations(maxWorkers());
  return file.executer(operation);
}

/** Oublie la file (tests, arrêt) : la suivante relira `APP_PWHASH_THREADS`. */
export function shutdownPasswordPool(): void {
  file = null;
}

function pbkdf2Hex(password: string, sel: Buffer, iterations: number): Promise<string> {
  const motDePasse = encodeUtf8Strict(password);
  return runPasswordOp(
    () =>
      new Promise<string>((resoudre, rejeter) => {
        pbkdf2(motDePasse, sel, iterations, LONGUEUR_EMPREINTE, "sha256", (erreur, cle) => {
          if (erreur) rejeter(erreur);
          else resoudre(cle.toString("hex"));
        });
      }),
  );
}

/** `pbkdf2_sha256$<itérations>$<sel hex>$<empreinte hex>`, ou `null` si la forme est autre. */
function decouperHachage(stocke: string): { iterations: number; sel: string; empreinte: string } | null {
  const parties = stocke.split("$");
  if (parties.length !== 4 || parties[0] !== PREFIXE_HACHAGE) return null;
  const [, brut = "", sel = "", empreinte = ""] = parties;
  if (!/^[1-9][0-9]{0,8}$/u.test(brut)) return null;
  return { iterations: Number(brut), sel, empreinte };
}

/** Hachage versionné (`pbkdf2_sha256$600000$sel$empreinte`) : PBKDF2-HMAC-SHA256, empreinte de 32 octets en hexadécimal. */
export async function hashPassword(password: string, saltHex: string): Promise<string> {
  const sel = hexBytes(saltHex);
  if (sel === null) throw new RangeError("password salt is not hexadecimal text");
  const empreinte = await pbkdf2Hex(password, sel, PASSWORD_ITERATIONS);
  return `${PREFIXE_HACHAGE}$${PASSWORD_ITERATIONS}$${saltHex}$${empreinte}`;
}

/** Vrai si le hachage porte au moins le nombre d'itérations courant ; faux : à rehacher après une connexion réussie. */
export function hachageAJour(stocke: string): boolean {
  const h = decouperHachage(stocke);
  return h !== null && h.iterations >= PASSWORD_ITERATIONS;
}

/** Complète un refus jusqu'au coût d'un hachage courant : nom inconnu (`null`) ou empreinte à moins d'itérations. */
export async function completerCoutRefus(password: string, stocke: string | null): Promise<void> {
  const faites = stocke === null ? 0 : (decouperHachage(stocke)?.iterations ?? ITERATIONS_HISTORIQUES);
  if (faites < PASSWORD_ITERATIONS) await pbkdf2Hex(password, SEL_FACTICE, PASSWORD_ITERATIONS - faites);
}

/** The part of a stored hash that cannot be read, or `null`: a versioned hash of another shape, a salt that is not hexadecimal, a digest that is not ASCII. */
function unreadablePart(
  h: ReturnType<typeof decouperHachage>,
  storedHash: string,
  salt: Buffer | null,
): string | null {
  if (h === null && storedHash.startsWith(`${PREFIXE_HACHAGE}$`)) return "versioned hash shape";
  if (salt === null) return "salt";
  return estAscii(h?.empreinte ?? storedHash) ? null : "digest";
}

/** `verify_user`'s check: versioned or legacy format (150 000 iterations, salt of `pass_salt`), compared in constant time; a stored part that cannot be read refuses at the cost of a check, with a warning that never quotes it. */
export async function verifyPassword(
  password: string,
  saltHex: string,
  storedHash: string,
): Promise<boolean> {
  if (!password.isWellFormed()) return false;
  const h = decouperHachage(storedHash);
  const iterations = h?.iterations ?? ITERATIONS_HISTORIQUES;
  const salt = hexBytes(h?.sel ?? saltHex);
  const unreadable = unreadablePart(h, storedHash, salt);
  if (unreadable !== null || salt === null) {
    warnThrottled(
      "[security] password check refused",
      new Error(`stored hash unreadable: ${unreadable ?? "salt"}`),
    );
    await pbkdf2Hex(password, SEL_FACTICE, Math.min(iterations, PASSWORD_ITERATIONS));
    return false;
  }
  return compareDigest(await pbkdf2Hex(password, salt, iterations), h?.empreinte ?? storedHash);
}
