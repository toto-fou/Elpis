// SPDX-License-Identifier: MIT
/** packages/security/src/identite.ts — signed identity envelopes, registry, current identity. */
import { AsyncLocalStorage } from "node:async_hooks";
import { createHmac } from "node:crypto";

import { canonicalJson, encodeUtf8Strict, estDict, journalDe, readOne, Utf8EncodeError } from "@elpis/common";
import { safeSandboxName } from "@elpis/config";
import type { z } from "zod";

import { Base64DecodeError, urlsafeB64Decode, urlsafeB64EncodeSansRembourrage } from "./base64";
import { callMetaSchema, identityPayloadSchema } from "./identity-schema";
import { compareDigest } from "./mots-de-passe";
import { decodeUtf8Strict } from "./outils";
import { sousAgentEnDict } from "./sous-agent";
import type { SousAgentHote } from "./sous-agent";
import { traceFailure } from "./trace";

export const IDENTITY_HEADER = "x-elpis-identity";
export const MAX_SKEW_S = 60;
export const DELEGATION_AUDIENCE = "elpis-mcp";
export const REGISTRY_MAX = 2048;

/** Signed identity fields; `is_admin`: full admin (== 1), never the moderator; `forced_network_profile_id`: enforcement seen by main, `null` = not transmitted; `subagent`: type, id and browser session of a sub-agent. */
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

/** `Identity(...)` with the defaults of the dataclass. */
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

/** `to_dict`: field order of the dataclass; without an imposed profile or a sub-agent, the signed form stays the one from before these fields. */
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

/** Reads a message with its schema: own properties only (an inherited property never completes it), `null` when it does not fit, the issue paths traced and never a value. */
function readMessage<T>(schema: z.ZodType<T>, raw: unknown, what: string): T | null {
  const own =
    typeof raw === "object" && raw !== null && !Array.isArray(raw)
      ? Object.assign(Object.create(null), raw)
      : raw;
  return readOne(schema, own, `[security] ${what} refused`);
}

/** Identity of a verified envelope body; `null` when the body does not fit `identityPayloadSchema`. */
export function identityFromDict(raw: unknown): Identity | null {
  const payload = readMessage(identityPayloadSchema, raw, "identity payload");
  return payload === null ? null : creerIdentite(payload);
}

const contexte = new AsyncLocalStorage<Identity | null>();
const parId = new Map<number, Identity>();
const parNom = new Map<string, Identity>();

/** `set_current` … `reset_current` around `fn` (and everything it starts); the identity is entered in the registry. */
export function avecIdentite<T>(identite: Identity | null, fn: () => T): T {
  if (identite !== null) remember(identite);
  return contexte.run(identite, fn);
}

export function current(): Identity | null {
  return contexte.getStore() ?? null;
}

/** Beyond REGISTRY_MAX, the oldest quarter (insertion order) is forgotten. */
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

/** Username of an id: current context, then registry; `null` = unknown. */
export function resolveUsername(userId: number): string | null {
  const courant = current();
  if (courant !== null && courant.user_id === userId) return courant.username;
  return parId.get(userId)?.username ?? null;
}

/** Identity of an account by its name; the one of the call also by the name of its sandbox, the only one the tools know. */
export function resolveUser(username: string): Identity | null {
  const nom = username.trim();
  if (!nom) return null;
  const courant = current();
  if (courant !== null && (courant.username === nom || safeSandboxName(courant.username) === nom))
    return courant;
  return parNom.get(nom) ?? null;
}

/** Identity of an id: current context, then registry. */
function identiteDuCompte(userId: number): Identity | null {
  const courant = current();
  return courant !== null && courant.user_id === userId ? courant : (parId.get(userId) ?? null);
}

export function resolveNetworkProfileId(userId: number): string | null {
  return identiteDuCompte(userId)?.network_profile_id || null;
}

/** Imposed profile carried by main's envelope (`""`: none); `null` = not transmitted, the host reads its database. */
export function resolveForcedNetworkProfileId(userId: number): string | null {
  return identiteDuCompte(userId)?.forced_network_profile_id ?? null;
}

/** Username of an id: identity, else `user_<id>` (logs, ownership checks). */
export async function usernameFor(userId: number): Promise<string> {
  return resolveUsername(userId) || `user_${userId}`;
}

/** Non-zero id of the identity of that name, 0 when unknown. */
export async function userIdFor(username: string): Promise<number> {
  return resolveUser(username)?.user_id || 0;
}

/** Type of the identity envelope: a missing type is still accepted (older remote tool host). */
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

/** Signed body, dated within `maxSkewS`, with audience `aud` if given; `null` (never an exception) otherwise. */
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

/** `<payload b64>.<hmac-sha256 b64>`: identity + `ts`, signed with the service token. */
export function sign(identity: Identity, key: string, options: OptionsSignature = {}): string {
  if (!key) throw new MissingServiceTokenError("service token missing: the identity cannot be signed");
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

/** `claims` + `aud` + `ts`, signed like `sign`: the audience binds the envelope to its use. */
export function signClaims(
  claims: Record<string, unknown>,
  key: string,
  options: OptionsSignature & { aud: string },
): string {
  if (!key) throw new MissingServiceTokenError("service token missing: signing impossible");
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
