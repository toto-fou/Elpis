// SPDX-License-Identifier: MIT
/** apps/core/src/git/connectors.ts — git accounts (connectors) per user: token write-only in the "Secrets" vault (kind `git`, scope: the host, with an optional organization or repository path), read server-side only, never rendered by public views; the most specific account covering a repository serves it. */
import { hostname, port, urlsplit, bestEffort, warnThrottled, trimEndChars } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { nomDeriveCoffre } from "@elpis/db";
import type { Base, Executeur, Valeur } from "@elpis/db";
import { urlNonAmbigue } from "@elpis/security";

import { ErreurSecret } from "../secrets/erreurs";
import { cheminCouvre, cheminExact, hoteExact, porteeGit, validerIdentifiant } from "../secrets/portee";
import {
  creerSecret,
  dechiffrerLigne,
  lignesDe,
  lireLigne,
  modifierSecret,
  porteeDe,
  supprimerSecret,
  verifierSecret,
} from "../secrets/stockage";
import type { Acteur, LigneSecret } from "../secrets/stockage";
import { lireSecretPourUsage, permisPourContexte } from "../secrets/usage";
import { parseConnectorRow, parseConnectorRows } from "./connector-row-schema";
import type { ConnectorRow } from "./connector-row-schema";
import { detectProvider } from "./detection";
import { getProvider, hostIsPrivate } from "./providers";

export const PROVIDER_TYPES: readonly string[] = [
  "github",
  "gitlab",
  "bitbucket-cloud",
  "bitbucket-server",
  "gitea",
  "generic",
];

/** Token scheme: always in the vault (`token_enc` stays empty). */
const VAULT_SCHEME = "vault";
/** Policy of git secrets: sub-agents and routines use them, like the git accounts from before the vault (same rule as migration 0027). */
const GIT_POLICY = { subagents: true, routines: true } as const;

/** Another git account of the same owner already has exactly this scope. */
export class ScopeTaken extends Error {
  override readonly name = "ScopeTaken";
  readonly host: string;
  readonly path: string;

  constructor(host: string, path: string) {
    super(`scope already taken: ${path ? `${host}/${path}` : host}`);
    this.host = host;
    this.path = path;
  }
}

/** Context of a token read (vault policy and journal): actor, conversation, routine run, sub-agent, routine; the owner is the git account's. */
export interface GitContext {
  readonly acteur: Acteur;
  readonly chatId: string | null;
  readonly run: string | null;
  readonly sousAgent: boolean;
  readonly routine: boolean;
}

/** Read by the user themselves (Git accounts page): no conversation, sub-agent or routine. */
export function userContext(actor: Acteur): GitContext {
  return { acteur: actor, chatId: null, run: null, sousAgent: false, routine: false };
}

/** Origin of a token no human typed: the sandbox's `/work/.git-credentials.json` file, which the agent can write. */
type TokenSource = "sandbox-file";

/** Public columns of an account (never the token nor the vault reference); dates in seconds. */
function publicColumns(l: ConnectorRow): Dict {
  return {
    id: l.id,
    owner_user_id: l.owner_user_id,
    provider_type: l.provider_type,
    host: l.host,
    path: l.path,
    api_base: l.api_base,
    label: l.label,
    username: l.username,
    token_scheme: l.token_scheme,
    created_at: l.created_at,
    updated_at: l.updated_at,
    last_used: l.last_used,
  };
}

type AccountScope = Pick<ConnectorRow, "id" | "host" | "path">;

/** Vault scope of a git account: its host, and its path if it has one. */
function vaultScope(l: AccountScope): { host: string; path?: string } {
  return l.path ? { host: l.host, path: l.path } : { host: l.host };
}

/** Target of a token read: the joined repository (`path`), else the account's own scope (test, repository list). */
function tokenTarget(l: AccountScope, path?: string | null): string {
  const c = path === undefined ? l.path : path;
  return c ? `${l.host}/${c}` : l.host;
}

/** Secret this git account can use: kind `git`, active, scoped to its host and path (an account without a path keeps the secret's), decryptable by the current key. */
function tokenState(s: LigneSecret | undefined, l: AccountScope): "readable" | "absent" | "unreadable" {
  if (s === undefined || s.kind !== "git" || s.state !== "active") return "absent";
  const p = porteeGit(porteeDe(s));
  if (p.host !== hoteExact(l.host) || (l.path !== null && p.path !== l.path)) return "absent";
  try {
    return dechiffrerLigne(s) !== "" ? "readable" : "absent";
  } catch (e) {
    warnThrottled(`[git] connector ${l.id} (${l.host}) token unreadable`, e);
    return "unreadable";
  }
}

function isTokenReadable(s: LigneSecret | undefined, l: AccountScope): boolean {
  return tokenState(s, l) === "readable";
}

/** Public view without token (HTTP replies); `has_token` is true only if the vault token is usable, `token_unreadable` if the vault cannot decrypt it; `to_verify`: token imported from the sandbox, which its owner has not verified yet. */
function publicView(l: ConnectorRow, secrets: ReadonlyMap<number, LigneSecret>): Dict {
  const s = l.secret_id === null ? undefined : secrets.get(l.secret_id);
  const state = tokenState(s, l);
  return {
    ...publicColumns(l),
    has_token: state === "readable",
    to_verify: s?.state === "unverified",
    token_unreadable: state === "unreadable",
  };
}

function now(): number {
  return Date.now() / 1000;
}

/** The accounts of the rows that can be read, and how many rows were skipped (traced). */
function readRows(rows: readonly unknown[]): { accounts: ConnectorRow[]; unreadable: number } {
  const accounts = parseConnectorRows(rows);
  return { accounts, unreadable: rows.length - accounts.length };
}

const readableRows = (rows: readonly unknown[]): ConnectorRow[] => readRows(rows).accounts;

export async function listConnectors(x: Executeur, uid: number): Promise<Dict[]> {
  const rows = await x.all<Record<string, unknown>>(
    "SELECT * FROM git_connectors WHERE owner_user_id=? ORDER BY host ASC, COALESCE(path, '') ASC, label ASC",
    [uid],
  );
  const secrets = new Map((await lignesDe(x, uid, "git")).map((s) => [Number(s.id), s] as const));
  return readableRows(rows).map((l) => publicView(l, secrets));
}

/** Git account `cid` of `uid`, without token; `null` when it does not exist or its row cannot be read (traced). */
export async function getConnector(x: Executeur, uid: number, cid: number): Promise<ConnectorRow | null> {
  const r = await x.get<Record<string, unknown>>(
    "SELECT * FROM git_connectors WHERE id=? AND owner_user_id=?",
    [cid, uid],
  );
  return r ? parseConnectorRow(r) : null;
}

/** Username (not secret) copied into the vault; refused by its rules: none. */
function vaultUsername(u: string): string | null {
  try {
    return validerIdentifiant(u);
  } catch (e) {
    if (e instanceof ErreurSecret) return null;
    throw e;
  }
}

/** Free name derived from the host, path and label (`git-<host>-<path>-<label>`), apart from the one of secret `except`. */
async function freeName(x: Executeur, l: ConnectorRow, except?: string): Promise<string> {
  const read = await x.all<{ name: string }>("SELECT name FROM vault_secrets WHERE user_id = ?", [
    l.owner_user_id,
  ]);
  return nomDeriveCoffre(
    ["git", l.host, l.path ?? "", l.label],
    new Set(read.map((r) => r.name).filter((n) => n !== except)),
  );
}

/** Refuses (`ScopeTaken`) the scope another git account of the owner already has; the path's case is ignored as soon as one of the two accounts is not generic (they would cover exactly the same place), two generic accounts clash only on an identical path. */
async function requireFreeScope(
  x: Executeur,
  uid: number,
  host: string,
  path: string,
  type: string,
  except = 0,
): Promise<void> {
  const neighbours = await x.all<{ path: string; provider_type: string }>(
    "SELECT path, provider_type FROM git_connectors WHERE owner_user_id=? AND host=? AND LOWER(path)=LOWER(?) AND id<>?",
    [uid, host, path, except],
  );
  if (neighbours.some((v) => v.path === path || type !== "generic" || v.provider_type !== "generic"))
    throw new ScopeTaken(host, path);
}

/** Git secret of the git account, if it still exists (deleted in Secrets: `null`). */
async function secretOf(x: Executeur, l: ConnectorRow): Promise<LigneSecret | null> {
  if (l.secret_id === null) return null;
  const s = await lireLigne(x, l.owner_user_id, l.secret_id);
  return s !== null && s.kind === "git" ? s : null;
}

/** The account's token awaits the user's verification (imported from the sandbox, which the agent can write): neither its type nor its API is trusted. */
export async function awaitsVerification(x: Executeur, l: ConnectorRow): Promise<boolean> {
  const s = await secretOf(x, l);
  return s !== null && s.state === "unverified";
}

/** Token written to the vault: the git account's secret updated (value, scope on host and path, username; renamed if the host changes; typed by a human, a secret to verify becomes usable), else created and linked; from a human-less `source`, created to verify (`unverified`). */
async function writeToken(
  base: Base,
  l: ConnectorRow,
  token: string,
  actor: Acteur,
  source?: TokenSource,
): Promise<void> {
  const uid = l.owner_user_id;
  const s = await secretOf(base, l);
  if (s !== null) {
    if (source !== undefined) return;
    const hostChanged = porteeGit(porteeDe(s)).host !== hoteExact(l.host);
    const name = hostChanged ? await freeName(base, l, s.name) : s.name;
    const toVerify = s.state === "unverified";
    await modifierSecret(
      base,
      uid,
      Number(s.id),
      {
        value: token,
        scope: vaultScope(l),
        username: vaultUsername(l.username),
        ...(name === s.name ? {} : { name }),
        ...(toVerify ? { meta: { connector_id: l.id } } : {}),
      },
      actor,
    );
    if (toVerify) await verifierSecret(base, uid, Number(s.id), actor);
    return;
  }
  const created = await creerSecret(
    base,
    uid,
    {
      kind: "git",
      name: await freeName(base, l),
      scope: vaultScope(l),
      username: vaultUsername(l.username),
      value: token,
      policy: GIT_POLICY,
      meta: { connector_id: l.id, ...(source === undefined ? {} : { source }) },
      ...(source === undefined ? {} : { state: "unverified" as const }),
    },
    actor,
  );
  await base.run("UPDATE git_connectors SET secret_id=?, token_enc='', token_scheme=? WHERE id=?", [
    created.id,
    VAULT_SCHEME,
    l.id,
  ]);
}

/** Git account created for its scope (`path` normalized, lowercased per its type; absent: the whole host; already taken: `ScopeTaken`), its token written to the vault (one transaction; to verify if it comes from a human-less `source`); its id. */
export async function createConnector(
  base: Base,
  uid: number,
  providerType: string,
  host: string,
  fields: {
    token: string;
    path?: string;
    apiBase?: string;
    label?: string;
    username?: string;
    source?: TokenSource;
  },
  actor: Acteur,
): Promise<number> {
  const t = now();
  const lowerHost = (host || "").toLowerCase();
  const path = pathForType(fields.path ?? "", providerType);
  return base.ecriture(async () => {
    await requireFreeScope(base, uid, lowerHost, path, providerType);
    const id = await base.insertId(
      "INSERT INTO git_connectors(owner_user_id, provider_type, host, path, api_base, label, username, token_enc, token_scheme, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
      [
        uid,
        providerType,
        lowerHost,
        path,
        fields.apiBase || "",
        fields.label || "",
        fields.username || "",
        "",
        VAULT_SCHEME,
        t,
        t,
      ],
    );
    if (fields.token)
      await writeToken(
        base,
        (await getConnector(base, uid, id)) as ConnectorRow,
        fields.token,
        actor,
        fields.source,
      );
    return id;
  });
}

export type ConnectorFields = Partial<
  Record<"provider_type" | "host" | "path" | "api_base" | "label" | "username" | "token", string | null>
>;

/** API the account's token reaches: the one of its type for its host (override included). */
function effectiveApi(l: ConnectorRow): string {
  return getProvider(l.provider_type).apiBase(l.host, l.api_base || "");
}

/** Non-null fields replaced (`path` normalized, lowercased per the type; scope taken by another account: `ScopeTaken`), token only if non-empty (in the vault); a host or effective API (type included) changed without a new token erases the token (vault secret or old clear one not yet migrated), which never follows the account elsewhere; a widened path without a new token is refused by the vault (`secret_value_required`); false if nothing to do or not found. */
export async function updateConnector(
  base: Base,
  uid: number,
  cid: number,
  fields: ConnectorFields,
  actor: Acteur,
): Promise<boolean> {
  return base.ecriture(async () => {
    const before = await getConnector(base, uid, cid);
    if (before === null) return false;
    const sets: string[] = [];
    const vals: Valeur[] = [];
    const after: ConnectorRow = { ...before };
    for (const k of ["provider_type", "host", "api_base", "label", "username"] as const) {
      const v = fields[k];
      if (v === null || v === undefined) continue;
      sets.push(`${k}=?`);
      vals.push(k === "host" ? v.toLowerCase() : v);
      after[k] = k === "host" ? v.toLowerCase() : v;
    }
    const wanted = fields.path === null || fields.path === undefined ? before.path : fields.path;
    after.path = wanted === null ? null : pathForType(wanted, after.provider_type);
    if (after.path !== before.path) {
      sets.push("path=?");
      vals.push(after.path);
    }
    const token = fields.token || "";
    if (sets.length === 0 && !token) return false;
    // The type decides the path's case: changing it can make this account cover another one's place.
    const scopeChanged =
      after.path !== null &&
      (after.host !== before.host ||
        after.path !== before.path ||
        after.provider_type !== before.provider_type);
    if (scopeChanged)
      await requireFreeScope(base, uid, after.host, after.path as string, after.provider_type, cid);
    const secret = await secretOf(base, before);
    const movedElsewhere = after.host !== before.host || effectiveApi(after) !== effectiveApi(before);
    const erase = !token && movedElsewhere && (secret !== null || before.token_enc !== "");
    if (erase) sets.push("secret_id=NULL", "token_enc=''", `token_scheme='${VAULT_SCHEME}'`);
    if (sets.length > 0) {
      sets.push("updated_at=?");
      vals.push(now(), cid, uid);
      await base.run(`UPDATE git_connectors SET ${sets.join(", ")} WHERE id=? AND owner_user_id=?`, vals);
    } else await base.run("UPDATE git_connectors SET updated_at=? WHERE id=?", [now(), cid]);
    if (token) await writeToken(base, after, token, actor);
    else if (erase) {
      if (secret !== null) await supprimerSecret(base, uid, Number(secret.id), actor);
    } else if (secret !== null) {
      const pathChanged = after.path !== before.path && after.path !== null;
      const loginChanged = after.username !== before.username && isTokenReadable(secret, before);
      if (pathChanged || loginChanged)
        await modifierSecret(
          base,
          uid,
          Number(secret.id),
          {
            ...(pathChanged ? { scope: vaultScope(after) } : {}),
            ...(loginChanged ? { username: vaultUsername(after.username) } : {}),
          },
          actor,
        );
    }
    return true;
  });
}

/** Git account deleted with its vault secret; false if not found. */
export async function deleteConnector(base: Base, uid: number, cid: number, actor: Acteur): Promise<boolean> {
  return base.ecriture(async () => {
    const l = await getConnector(base, uid, cid);
    if (l === null) return false;
    const s = await secretOf(base, l);
    await base.run("DELETE FROM git_connectors WHERE id=? AND owner_user_id=?", [cid, uid]);
    if (s !== null) await supprimerSecret(base, uid, Number(s.id), actor);
    return true;
  });
}

/** The git accounts of the host (every scope, accounts without scope included), without token, most recently used first; `unreadable` counts the rows of the host that cannot be read (skipped, traced), which still count as declared accounts. */
export async function findForHost(
  x: Executeur,
  uid: number,
  host: string,
): Promise<{ accounts: ConnectorRow[]; unreadable: number }> {
  const rows = await x.all<Record<string, unknown>>(
    "SELECT * FROM git_connectors WHERE owner_user_id=? AND host=? ORDER BY COALESCE(last_used,0) DESC, created_at DESC",
    [uid, (host || "").toLowerCase()],
  );
  return readRows(rows);
}

/** Exact host (port included) already registered by the account or by an admin (`is_admin = 1`). */
export async function isHostRegistered(x: Executeur, uid: number, host: string): Promise<boolean> {
  const r = await x.get<{ un: unknown }>(
    "SELECT 1 AS un FROM git_connectors c LEFT JOIN users u ON u.id = c.owner_user_id WHERE c.host=? AND (c.owner_user_id=? OR u.is_admin=1) LIMIT 1",
    [(host || "").toLowerCase(), uid],
  );
  return r !== undefined && r !== null;
}

/** Token of the git account read from the vault for the joined repository (`path`; absent: the account's own scope), counted and journaled; absent, unreadable, out of its scope or refused (journaled): `""`. */
export async function connectorToken(
  base: Base,
  l: ConnectorRow,
  context: GitContext,
  path?: string | null,
): Promise<string> {
  const s = await secretOf(base, l);
  if (s === null) return "";
  try {
    const r = await lireSecretPourUsage(
      base,
      { usage: "git", cible: tokenTarget(l, path), nom: s.name },
      { ...context, proprietaire: l.owner_user_id, exigeAttachement: false },
    );
    return r.secret;
  } catch (e) {
    if (e instanceof ErreurSecret) return "";
    throw e;
  }
}

/** Registered hosts (SSRF allowlist); the callback to the app exists only on a tool host. */
export async function listConnectorHosts(x: Executeur, uid: number): Promise<string[]> {
  const rows = await x.all<{ host: unknown }>(
    "SELECT DISTINCT host FROM git_connectors WHERE owner_user_id=?",
    [uid],
  );
  return rows.flatMap((r) => {
    if (typeof r.host === "string") return r.host === "" ? [] : [r.host];
    warnThrottled("[git] git_connectors host skipped, unreadable column host", new Error("unexpected type"));
    return [];
  });
}

/** Scopes of the user's git accounts (the relay's "user's Git accounts" Git rule): host, path (`""`: the whole host; account without a path: its secret's) and exact case for a generic service; an account whose token is to verify (imported from the sandbox) gives none. */
export async function listConnectorScopes(
  x: Executeur,
  uid: number,
): Promise<{ host: string; path: string; exact: boolean }[]> {
  const rows = readableRows(
    await x.all<Record<string, unknown>>("SELECT * FROM git_connectors WHERE owner_user_id=?", [uid]),
  );
  const secrets = new Map((await lignesDe(x, uid, "git")).map((s) => [Number(s.id), s] as const));
  const scopes = new Map<string, { host: string; path: string; exact: boolean }>();
  for (const l of rows) {
    const s = l.secret_id === null ? undefined : secrets.get(l.secret_id);
    if (!l.host || s?.state === "unverified") continue;
    const path = l.path ?? (s?.kind === "git" ? porteeGit(porteeDe(s)).path : "");
    const exact = l.provider_type === "generic";
    scopes.set(JSON.stringify([l.host, path, exact]), { host: l.host, path, exact });
  }
  return [...scopes.values()];
}

/** Best effort: a missed write never hinders the resolution. */
export async function bumpLastUsed(x: Executeur, cid: number): Promise<void> {
  await bestEffort("[git] connector last_used update", () =>
    x.run("UPDATE git_connectors SET last_used=? WHERE id=?", [now(), cid]),
  );
}

export interface GitCredential {
  username: string;
  token: string;
  provider_type: string;
  host: string;
  api_base: string;
  connector_id: number;
}

/** Detected host if it is the one a connection to the URL joins (`host[:port]` of `urlsplit`, same WHATWG reading), else `""`. */
export function joinedHost(remoteUrl: string, detected: string): string {
  const url = remoteUrl.trim();
  if (!url.includes("://")) return detected;
  try {
    const p = urlsplit(url);
    const h = hostname(p) ?? "";
    const n = port(p);
    const joined = `${h.includes(":") ? `[${h}]` : h}${n === null ? "" : `:${n}`}`;
    return joined === detected && urlNonAmbigue(url) ? detected : "";
  } catch (e) {
    if (e instanceof RangeError) return "";
    throw e;
  }
}

/** Repository over `http://`: the credential goes in the clear only to a local-network host or a connector whose API is http. */
function cleartextAllowed(remoteUrl: string, host: string, apiBase: string): boolean {
  return (
    !remoteUrl.trim().toLowerCase().startsWith("http://") ||
    hostIsPrivate(host) ||
    apiBase.startsWith("http://")
  );
}

/** Path as an account of this type compares it: ignoring case for forges that ignore it, exact for a generic service. */
export function pathForType(path: string, type: string): string {
  return type === "generic" ? path : path.toLowerCase();
}

/** Repository path of a URL, read as the git relay joins it (URL path, trailing slashes and one `.git` removed, nothing else), case kept; SSH form: the one from `detectProvider`; `null` if it is not made of simple segments (query, encoding, `@`, empty segment, second `.git`) or has only one. */
export function repoPathOfUrl(remoteUrl: string): string | null {
  const url = (remoteUrl || "").trim();
  let raw: string;
  if (url.includes("://")) {
    let path: string;
    try {
      const p = urlsplit(url);
      if (p.query || p.fragment || !p.path.startsWith("/")) return null;
      path = trimEndChars(p.path, "/");
    } catch (e) {
      if (e instanceof RangeError) return null;
      throw e;
    }
    raw = (path.endsWith(".git") ? path.slice(0, -4) : path).slice(1);
  } else {
    const info = detectProvider(url);
    if (!info) return null;
    raw = `${info.owner}/${info.repo}`;
  }
  const read = cheminExact(raw);
  return read !== null && read.includes("/") ? read : null;
}

/** Most specific account covering `path` among a host's: the longest path, compared per each account's type; an account without a scope does not serve; an unreadable repository (`null`) has an account only if no account of the host is bounded to a path; `undefined` if none. */
export function coveringAccount(
  accounts: readonly ConnectorRow[],
  path: string | null,
): ConnectorRow | undefined {
  if (path === null && accounts.some((l) => Boolean(l.path))) return undefined;
  let best: ConnectorRow | undefined;
  for (const l of accounts) {
    if (l.path === null) continue;
    if (!cheminCouvre(l.path, path === null ? null : pathForType(path, l.provider_type))) continue;
    if (best === undefined || l.path.length > (best.path ?? "").length) best = l;
  }
  return best;
}

/** Git account of the repository's exact host, port included (no fallback by type), the most specific covering its path, and its API; `null` without an account, or if the credential would go in the clear to a public host. */
async function accountOfRepo(
  base: Base,
  uid: number,
  remoteUrl: string,
): Promise<{ l: ConnectorRow; host: string; apiBase: string; path: string | null } | null> {
  if (!uid || !remoteUrl) return null;
  const info = detectProvider(remoteUrl);
  if (!info) return null;
  const host = joinedHost(remoteUrl, (info.host || "").toLowerCase());
  const path = repoPathOfUrl(remoteUrl);
  const accounts = host ? await findForHost(base, uid, host) : null;
  if (accounts === null || accounts.unreadable > 0) return null;
  const l = coveringAccount(accounts.accounts, path);
  if (!l) return null;
  const apiBase = getProvider(l.provider_type).apiBase(host, l.api_base || "");
  const target = path === null ? null : pathForType(path, l.provider_type);
  return cleartextAllowed(remoteUrl, host, apiBase) ? { l, host, apiBase, path: target } : null;
}

/** Git account of the repository's exact host covering its path, never in the clear to a public host; token read from the vault for this repository (counted, journaled), `last_used` updated; `null` without an account or usable token. */
export async function resolveGitCredential(
  base: Base,
  uid: number,
  remoteUrl: string,
  context: GitContext,
): Promise<GitCredential | null> {
  const c = await accountOfRepo(base, uid, remoteUrl);
  if (c === null) return null;
  const token = await connectorToken(base, c.l, context, c.path);
  if (!token) return null;
  await bumpLastUsed(base, c.l.id);
  return {
    username: c.l.username || "",
    token,
    provider_type: c.l.provider_type,
    host: c.host,
    api_base: c.apiBase,
    connector_id: c.l.id,
  };
}

/** A token that `resolveGitCredential` would give this context exists (account of the exact host, active secret, scope, policy, attachment, current key), without being read: nothing is counted or journaled. */
export async function gitCredentialAvailable(
  base: Base,
  uid: number,
  remoteUrl: string,
  context: GitContext,
): Promise<boolean> {
  const c = await accountOfRepo(base, uid, remoteUrl);
  const s = c === null ? null : await secretOf(base, c.l);
  if (c === null || s === null || !isTokenReadable(s, c.l)) return false;
  return permisPourContexte(base, s, {
    ...context,
    proprietaire: c.l.owner_user_id,
    exigeAttachement: false,
  });
}
