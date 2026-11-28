// SPDX-License-Identifier: MIT
/** packages/security/src/identite.ts — enveloppes d'identité signées, registre, identité courante. */
import { AsyncLocalStorage } from "node:async_hooks";
import { createHmac } from "node:crypto";

import {
  canonicalJson,
  encodeUtf8Strict,
  estDict,
  estErreurAnnulation,
  Utf8EncodeError,
  warnThrottled,
} from "@elpis/common";
import type { z } from "zod";

import { Base64DecodeError, urlsafeB64Decode, urlsafeB64EncodeSansRembourrage } from "./base64";
import { callMetaSchema, identityPayloadSchema } from "./identity-schema";
import { compareDigest } from "./mots-de-passe";
import { decodeUtf8Strict } from "./outils";
import { comptesBranches, journalDe } from "./ports";
import { sousAgentEnDict } from "./sous-agent";
import type { SousAgentHote } from "./sous-agent";
import { traceFailure } from "./trace";

export const IDENTITY_HEADER = "x-elpis-identity";
export const MAX_SKEW_S = 60;
export const DELEGATION_HEADER = "x-elpis-mcp-client";
export const DELEGATION_AUDIENCE = "elpis-mcp";
export const REGISTRY_MAX = 2048;

/** Champs du dataclass Python (forme signée) ; `is_admin` : admin plein (== 1), jamais le modérateur ; `forced_network_profile_id` : imposition vue par main, `null` = non transmise ; `subagent` : type, id et session de navigateur d'un sous-agent (propre au TS). */
export interface Identity {
  user_id: number;
  username: string;
  roles: string[];
  network_profile_id: string;
  chat_id: string;
  is_admin: boolean;
  forced_network_profile_id: string | null;
  subagent?: SousAgentHote | null;
}

export type ChampsIdentite = Pick<Identity, "user_id" | "username"> & Partial<Identity>;

/** `Identity(...)` avec les défauts du dataclass. */
export function creerIdentite(champs: ChampsIdentite): Identity {
  return {
    user_id: champs.user_id,
    username: champs.username,
    roles: [...(champs.roles ?? [])],
    network_profile_id: champs.network_profile_id ?? "",
    chat_id: champs.chat_id ?? "",
    is_admin: champs.is_admin ?? false,
    forced_network_profile_id: champs.forced_network_profile_id ?? null,
    ...(champs.subagent ? { subagent: champs.subagent } : {}),
  };
}

/** `to_dict` : ordre des champs du dataclass ; sans imposition ni sous-agent, la forme signée reste celle d'avant ces champs. */
export function identityToDict(identite: Identity): Record<string, unknown> {
  return {
    user_id: identite.user_id,
    username: identite.username,
    roles: [...identite.roles],
    network_profile_id: identite.network_profile_id,
    chat_id: identite.chat_id,
    is_admin: identite.is_admin,
    ...(identite.forced_network_profile_id === null
      ? {}
      : { forced_network_profile_id: identite.forced_network_profile_id }),
    ...(identite.subagent ? { subagent: sousAgentEnDict(identite.subagent) } : {}),
  };
}

/** Reads a message with its schema: own properties only (an inherited property never completes it), `null` when it does not fit, the path of the first problem traced and never a value. */
function readMessage<T>(schema: z.ZodType<T>, raw: unknown, what: string): T | null {
  const own =
    typeof raw === "object" && raw !== null && !Array.isArray(raw)
      ? Object.assign(Object.create(null), raw)
      : raw;
  const r = schema.safeParse(own);
  if (r.success) return r.data;
  warnThrottled(`[security] ${what} refused`, new Error(r.error.issues[0]?.path.join(".") ?? ""));
  return null;
}

/** Identity of a verified envelope body; `null` when the body does not fit `identityPayloadSchema`. */
export function identityFromDict(raw: unknown): Identity | null {
  const payload = readMessage(identityPayloadSchema, raw, "identity payload");
  return payload === null ? null : creerIdentite(payload);
}

/** Vue « ligne users » minimale. */
export function identityAsRow(identite: Identity): { id: number; username: string; is_admin: 0 | 1 } {
  return { id: identite.user_id, username: identite.username, is_admin: identite.is_admin ? 1 : 0 };
}

const contexte = new AsyncLocalStorage<Identity | null>();
const parId = new Map<number, Identity>();
const parNom = new Map<string, Identity>();

/** `set_current` … `reset_current` autour de `fn` (et tout ce qu'il lance) ; l'identité entre au registre. */
export function avecIdentite<T>(identite: Identity | null, fn: () => T): T {
  if (identite !== null) remember(identite);
  return contexte.run(identite, fn);
}

export function current(): Identity | null {
  return contexte.getStore() ?? null;
}

/** Au-delà de REGISTRY_MAX, le plus ancien quart (ordre d'insertion) est oublié. */
export function remember(identite: Identity): void {
  parId.set(identite.user_id, identite);
  parNom.set(identite.username, identite);
  if (parId.size > REGISTRY_MAX) {
    for (const id of Array.from(parId.keys()).slice(0, Math.floor(REGISTRY_MAX / 4))) {
      const ancienne = parId.get(id);
      parId.delete(id);
      if (ancienne !== undefined) parNom.delete(ancienne.username);
    }
  }
}

export function forgetAll(): void {
  parId.clear();
  parNom.clear();
}

/** Username d'un id : contexte courant, puis registre ; `null` = inconnu (l'appelant retombe sur la base). */
export function resolveUsername(userId: number): string | null {
  const courant = current();
  if (courant !== null && courant.user_id === userId) return courant.username;
  return parId.get(userId)?.username ?? null;
}

export function resolveUser(username: string): Identity | null {
  const nom = username.trim();
  if (!nom) return null;
  const courant = current();
  if (courant !== null && courant.username === nom) return courant;
  return parNom.get(nom) ?? null;
}

/** Identité d'un id : contexte courant, puis registre. */
function identiteDuCompte(userId: number): Identity | null {
  const courant = current();
  return courant !== null && courant.user_id === userId ? courant : (parId.get(userId) ?? null);
}

export function resolveNetworkProfileId(userId: number): string | null {
  return identiteDuCompte(userId)?.network_profile_id || null;
}

/** Imposition portée par l'enveloppe de main (`""` : aucune) ; `null` = non transmise, l'hôte lit sa base. */
export function resolveForcedNetworkProfileId(userId: number): string | null {
  return identiteDuCompte(userId)?.forced_network_profile_id ?? null;
}

/** Account lookup that falls back to `undefined` on failure; the trace carries the error name only (a database message may hold user data). */
async function lookup<T>(label: string, fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn();
  } catch (e) {
    if (estErreurAnnulation(e)) throw e;
    traceFailure(label, e, false);
    return undefined;
  }
}

/** `_username_for` des routes : identité, base, puis `user_<id>` (journaux, comparaisons de propriété). */
export async function usernameFor(userId: number): Promise<string> {
  const found = await lookup(
    "identity: username lookup",
    async () => resolveUsername(userId) || (await comptesBranches()?.getUsernameById(userId)),
  );
  return found || `user_${userId}`;
}

/** `user_id_for` : id de l'identité (non nul), sinon de la base ; 0 si inconnu ou si la base échoue. */
export async function userIdFor(username: string): Promise<number> {
  const identite = resolveUser(username);
  if (identite !== null && identite.user_id) return identite.user_id;
  return (
    (await lookup("identity: user id lookup", async () =>
      comptesBranches()?.getUserIdByUsername(username),
    )) || 0
  );
}

/** `user_network_profile_id` : profil de l'identité, sinon de la base ; « isolated » en cas d'échec. */
export async function userNetworkProfileId(userId: number): Promise<string> {
  const found = await lookup(
    "identity: network profile lookup",
    async () => resolveNetworkProfileId(userId) || (await comptesBranches()?.getNetworkProfileId(userId)),
  );
  return found || "isolated";
}

/** Type de l'enveloppe d'identité : l'absence de type reste acceptée (hôte d'outils distant plus ancien). */
const TYPE_IDENTITE = "identite";

/** No service token to sign with: an envelope is never signed with an empty key. */
export class MissingServiceTokenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MissingServiceTokenError";
  }
}

function maintenant(): number {
  return Date.now() / 1000;
}

/** Refuses a top-level claim that has no JSON form (undefined, function, symbol, `toJSON` returning one of those): it would otherwise be left out of the signed body without a trace. */
function refuseUnsignableClaims(corps: Record<string, unknown>): void {
  for (const [name, claim] of Object.entries(corps)) {
    if (name === "ts") continue;
    const form: unknown =
      typeof claim === "object" && claim !== null && "toJSON" in claim && typeof claim.toJSON === "function"
        ? (claim.toJSON() as unknown)
        : claim;
    if (form === undefined || typeof form === "function" || typeof form === "symbol")
      throw new TypeError(`identity: claim "${name}" has no JSON form`);
  }
}

/** Signed body: canonical JSON of the claims and `ts` (a finite number), keys sorted. */
function corpsSigne(corps: Record<string, unknown>, ts: number): string {
  refuseUnsignableClaims(corps);
  if (!Number.isFinite(ts)) throw new RangeError("identity: the signing time must be a finite number");
  return canonicalJson({ ...corps, ts });
}

function signer(corps: Record<string, unknown>, key: string, now: number | undefined): string {
  const brut = Buffer.from(corpsSigne(corps, now ?? maintenant()), "utf8");
  const mac = createHmac("sha256", encodeUtf8Strict(key)).update(brut).digest();
  return `${urlsafeB64EncodeSansRembourrage(brut)}.${urlsafeB64EncodeSansRembourrage(mac)}`;
}

function b64d(s: string): Buffer {
  return urlsafeB64Decode(s + "=".repeat((4 - (s.length % 4)) % 4));
}

/** Corps signé, daté à `maxSkewS` près, d'audience `aud` si donnée ; `null` (jamais d'exception) sinon. */
function corpsVerifie(
  header: string | null | undefined,
  key: string | null | undefined,
  now: number | undefined,
  maxSkewS: number,
  aud: string | null,
): Record<string, unknown> | null {
  if (!header || !key || !header.includes(".")) return null;
  let brut: Buffer;
  let mac: Buffer;
  try {
    const point = header.indexOf(".");
    brut = b64d(header.slice(0, point));
    mac = b64d(header.slice(point + 1));
  } catch (e) {
    traceFailure("identity: undecodable envelope refused", e, (x) => x instanceof Base64DecodeError);
    return null;
  }
  let keyBytes: Buffer;
  try {
    keyBytes = encodeUtf8Strict(key);
  } catch (e) {
    if (!(e instanceof Utf8EncodeError)) throw e;
    traceFailure("identity: the service token has no UTF-8 form, envelope refused", e, false);
    return null;
  }
  const attendu = createHmac("sha256", keyBytes).update(brut).digest();
  if (!compareDigest(mac, attendu)) return null;
  const payloadText = decodeUtf8Strict(brut);
  if (payloadText === undefined) {
    journalDe("securite").debug("identity: signed payload is not UTF-8, refused");
    return null;
  }
  let corps: unknown;
  try {
    corps = JSON.parse(payloadText);
  } catch (e) {
    traceFailure("identity: signed payload is not JSON, refused", e, (x) => x instanceof SyntaxError);
    return null;
  }
  if (!estDict(corps)) return null;
  if (aud !== null && (Object.hasOwn(corps, "aud") ? corps["aud"] : undefined) !== aud) return null;
  const ts = Object.hasOwn(corps, "ts") ? corps["ts"] : undefined;
  if (typeof ts !== "number" || !Number.isFinite(ts)) return null;
  if (!(Math.abs((now ?? maintenant()) - ts) <= maxSkewS)) return null;
  return corps;
}

export interface OptionsSignature {
  now?: number;
}

export interface OptionsVerification {
  now?: number;
  maxSkewS?: number;
}

/** `<charge b64>.<hmac-sha256 b64>` : identité + `ts`, signée avec le jeton de service. */
export function sign(identity: Identity, key: string, options: OptionsSignature = {}): string {
  if (!key) throw new MissingServiceTokenError("jeton de service absent : impossible de signer l'identité");
  return signer({ ...identityToDict(identity), typ: TYPE_IDENTITE }, key, options.now);
}

export function verify(
  header: string | null | undefined,
  key: string | null | undefined,
  options: OptionsVerification = {},
): Identity | null {
  const corps = corpsVerifie(header, key, options.now, options.maxSkewS ?? MAX_SKEW_S, null);
  if (corps === null || Object.hasOwn(corps, "aud")) return null;
  if (Object.hasOwn(corps, "typ") && corps["typ"] !== TYPE_IDENTITE) return null;
  return identityFromDict(corps);
}

/** `claims` + `aud` + `ts`, signés comme `sign` : l'audience lie l'enveloppe à son usage. */
export function signClaims(
  claims: Record<string, unknown>,
  key: string,
  options: OptionsSignature & { aud: string },
): string {
  if (!key) throw new MissingServiceTokenError("jeton de service absent : impossible de signer");
  return signer({ ...claims, aud: options.aud }, key, options.now);
}

export function verifyClaims(
  header: string | null | undefined,
  key: string | null | undefined,
  options: OptionsVerification & { aud: string },
): Record<string, unknown> | null {
  return corpsVerifie(header, key, options.now, options.maxSkewS ?? MAX_SKEW_S, options.aud);
}

/** Identity of the `_meta` of a tool call: `username` required, `user_id` 0 when absent; `null` when there is no `_meta` or it does not fit `callMetaSchema`. */
export function fromMeta(meta: unknown): Identity | null {
  if (meta === null || meta === undefined) return null;
  const fields = readMessage(callMetaSchema, meta, "call metadata");
  return fields === null ? null : creerIdentite(fields);
}
