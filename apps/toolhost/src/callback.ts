// SPDX-License-Identifier: MIT
/** apps/toolhost/src/callback.ts — host callbacks to the core internal API (`/api/internal/*`): service token, short cache, never throws; vault secrets (resolution, lookup, tripwire, AX import) are never kept or logged. */
import { estDict, readEach, readOne, stringifyExactInts, warnThrottled, trimEndChars } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { IMPORT_KEPT, parseGitCredential } from "./files";
import { setNetworkApproval, setProfileSource } from "@elpis/sandbox";
import type { AskedDestination } from "@elpis/sandbox";
import type { GitScope } from "@elpis/sandbox/shared";
import type { CallbackAccount, GitCredential } from "./files";
import { creerIdentite, IDENTITY_HEADER, sign, sousAgentEnDict } from "@elpis/security";
import type { SousAgentHote } from "@elpis/security";
import { Agent, request } from "undici";
import type { z } from "zod";
import type { Dispatcher } from "undici";

import type { ToolhostConfig } from "./config";
import type { Journal } from "./journal";
import type { PrOutcome } from "./mcp/git/work";
import { decrire } from "./decrire";
import {
  applicableSecretSchema,
  approvalReplySchema,
  axImportLineSchema,
  axImportReplySchema,
  connectorScopeSchema,
  connectorScopesReplySchema,
  identityReplySchema,
  introspectReplySchema,
  legacyImportReplySchema,
  pullRequestReplySchema,
  quotaReplySchema,
  resolvedSecretReplySchema,
  savedCredentialReplySchema,
  secretsListReplySchema,
  tripwireReplySchema,
  accountReplySchema,
} from "./callback-schema";
import { redactedCause } from "./redacted-cause";

const TTL_MS = 15_000;
const NEGATIVE_TTL_MS = 5_000;
const TIMEOUT_MS = 4_000;
/** Opening a PR through the core takes two calls to the provider API (existing, creation). */
const PR_TIMEOUT_MS = 60_000;
/** Typed credentials kept by the core: on an unknown server, it first looks for the API that recognizes them. */
const CREDENTIAL_TIMEOUT_MS = 30_000;
/** Import of the old AX credentials: one account per call, the core encrypts each row. */
const IMPORT_TIMEOUT_MS = 30_000;
/** A destination waits for the user as long as its command runs: the core ends it. */
const APPROVAL_TIMEOUT_MS = 2 ** 31 - 1;
const CACHE_MAX = 1024;

type IntrospectedToken = z.infer<typeof introspectReplySchema>;
type RemoteIdentity = z.infer<typeof identityReplySchema>;

interface CallbackOptions {
  /** Core URL (`TOOLHOST_APP_URL` / `toolhost.json › app_url`), trailing slash removed. */
  readonly appUrl: string;
  readonly jeton: string;
  readonly journal: Journal;
  readonly agent?: Dispatcher;
  readonly timeoutMs?: number;
}

export class CallbackClient {
  private readonly appUrl: string;
  private readonly token: string;
  private readonly journal: Journal;
  private readonly agent: Dispatcher | undefined;
  private readonly timeoutMs: number;
  private readonly cache = new Map<string, { value: unknown; expires: number }>();
  /** Connections each account is asked about, at the last reading of its profile. */
  private readonly asked = new Map<number, "none" | "local" | "all">();
  private readonly knownQuotas = new Map<number, number | null>();

  constructor(o: CallbackOptions) {
    this.appUrl = trimEndChars(o.appUrl, "/");
    this.token = o.jeton;
    this.journal = o.journal;
    this.agent = o.agent;
    this.timeoutMs = o.timeoutMs ?? TIMEOUT_MS;
  }

  /** Active only with a core URL and a service token. */
  get enabled(): boolean {
    return Boolean(this.appUrl) && Boolean(this.token);
  }

  clearCache(): void {
    this.cache.clear();
  }

  private lookup(key: string): { found: boolean; value: unknown } {
    const e = this.cache.get(key);
    return e !== undefined && e.expires > performance.now()
      ? { found: true, value: e.value }
      : { found: false, value: null };
  }

  /** Keeps the value 15 s (5 s when empty); past 1024 entries, up to 256 expired entries are dropped. */
  private remember<T>(key: string, value: T, positive: boolean): T {
    const now = performance.now();
    this.cache.set(key, { value, expires: now + (positive ? TTL_MS : NEGATIVE_TTL_MS) });
    if (this.cache.size > CACHE_MAX) {
      const expired = [...this.cache].filter(([, e]) => e.expires <= now).slice(0, 256);
      for (const [k] of expired) this.cache.delete(k);
    }
    return value;
  }

  /** The 200 reply whose `ok` is true (any object when `requireOk` is false), else `null` (logged by path only: never the request or the token); `status` receives the HTTP code. */
  private async callCore(
    httpMethod: "GET" | "POST",
    path: string,
    params?: Record<string, string | number>,
    body?: Dict,
    account?: SignedAccount,
    timeoutMs = this.timeoutMs,
    status?: { code: number },
    requireOk = true,
  ): Promise<Dict | null> {
    if (!this.enabled) return null;
    try {
      const url = new URL(this.appUrl + path);
      for (const [k, v] of Object.entries(params ?? {})) url.searchParams.set(k, String(v));
      const r = await request(url, {
        method: httpMethod,
        headers: {
          authorization: `Bearer ${this.token}`,
          ...(account ? { [IDENTITY_HEADER]: sign(creerIdentite(account), this.token) } : {}),
          ...(body ? { "content-type": "application/json" } : {}),
        },
        body: body ? stringifyExactInts(body) : null,
        signal: AbortSignal.timeout(timeoutMs),
        ...(this.agent ? { dispatcher: this.agent } : {}),
      });
      const text = await r.body.text();
      if (status) status.code = r.statusCode;
      if (r.statusCode !== 200) {
        this.journal.warn(`[toolhost.client] ${httpMethod} ${path} → ${r.statusCode}`);
        return null;
      }
      const data: unknown = JSON.parse(text);
      return estDict(data) && (!requireOk || data["ok"] === true) ? data : null;
    } catch (e) {
      this.journal.warn(`[toolhost.client] ${httpMethod} ${path} unreachable: ${decrire(e)}`);
      return null;
    }
  }

  /** Account bound to a tool token (`ept_…`). */
  async introspectToken(token: string): Promise<IntrospectedToken | null> {
    if (!token) return null;
    const key = "tok:" + token;
    const c = this.lookup(key);
    if (c.found) return c.value as IntrospectedToken | null;
    const d = await this.callCore("POST", "/api/internal/tokens/introspect", undefined, { token: token });
    const account = readReply(introspectReplySchema, d);
    return this.remember(key, account, account !== null);
  }

  /** Reply of the core about an account, a refusal (`ok: false`) included; `null` when it does not answer 200 (`status` receives the HTTP code). */
  private askIdentity(
    params: Record<string, string | number>,
    status?: { code: number },
  ): Promise<Dict | null> {
    const { timeoutMs } = this;
    return this.callCore(
      "GET",
      "/api/internal/identity",
      params,
      undefined,
      undefined,
      timeoutMs,
      status,
      false,
    );
  }

  /** Identity of the account and refusal of the core (unknown or suspended account, 200 reply `ok: false`); a silent core is not a refusal. */
  private async readIdentity(
    username: string,
  ): Promise<{ identity: RemoteIdentity | null; refused: boolean }> {
    const key = "id:" + username;
    const c = this.lookup(key);
    if (c.found) return c.value as { identity: RemoteIdentity | null; refused: boolean };
    const d = await this.askIdentity({ username });
    const refused = d !== null && d["ok"] !== true;
    const identity = refused ? null : readReply(identityReplySchema, d);
    return this.remember(key, { identity, refused }, identity !== null || refused);
  }

  async identityForUsername(username: string): Promise<RemoteIdentity | null> {
    if (!username) return null;
    return (await this.readIdentity(username)).identity;
  }

  /** The core says this account does not exist or is suspended; false when the core does not answer. */
  async isAccountRefused(username: string): Promise<boolean> {
    if (!username || !this.enabled) return false;
    return (await this.readIdentity(username)).refused;
  }

  /** What the core says of an account now, never cached here: `null` when it refuses the account, `undefined` when it does not answer about it. */
  async accountOf(userId: number): Promise<RemoteIdentity | null | undefined> {
    const d = await this.askIdentity({ user_id: userId });
    if (d !== null && d["ok"] !== true) return null;
    const account = readReply(identityReplySchema, d);
    return account?.user_id === userId ? account : undefined;
  }

  /** Network profile of an account now, with the same `null` and `undefined`. */
  async networkProfileOf(userId: number): Promise<string | null | undefined> {
    const account = await this.accountOf(userId);
    // A silent core changes nothing: what it said last holds as long as the profile does.
    if (account) this.asked.set(userId, account.connections_asked ?? "all");
    return account && account.network_profile_id;
  }

  /** Some connections of this account may have to be asked about. */
  asksConnections(userId: number): boolean {
    return this.asked.get(userId) !== "none";
  }

  /** The user, their rules or their answer let the sandbox of an account join a destination its profile allows; a silent core refuses. */
  async destinationApproved(userId: number, d: AskedDestination & { terminal: boolean }): Promise<boolean> {
    const asked = this.asked.get(userId);
    if (asked === "none" || (asked === "local" && !d.local)) return true;
    const reply = await this.callCore(
      "POST",
      "/api/internal/network/approval",
      undefined,
      { user_id: userId, ...d },
      undefined,
      APPROVAL_TIMEOUT_MS,
    );
    return readReply(approvalReplySchema, reply)?.approved === true;
  }

  /** `{username, token, host}` of the signed envelope's account, with the conversation and sub-agent of the call (vault policy): SECRET, never logged nor kept beyond the short TTL, cached per signed account and caller. */
  async gitCredential(account: SignedAccount, remoteUrl: string): Promise<GitCredential | null> {
    const signed = gitAccount(account);
    if (signed === null || !remoteUrl) return null;
    const key = `git:${callerKey(signed, remoteUrl)}`;
    const c = this.lookup(key);
    if (c.found) return c.value as GitCredential | null;
    const d = await this.callCore(
      "GET",
      "/api/internal/git/credential",
      { remote_url: remoteUrl },
      undefined,
      signed,
    );
    const reply = d === null ? null : d["credential"];
    const credential = reply === null || reply === undefined ? null : parseGitCredential(reply);
    return this.remember(key, credential, credential !== null);
  }

  /** Scopes of the git accounts of the signed account (Git rule "accounts"): host, path (`""`: the whole host), exact case; throws when the core does not give them. */
  async connectorScopes(account: SignedAccount): Promise<GitScope[]> {
    if (account.user_id <= 0 || !account.username) return [];
    const signed = { user_id: Math.trunc(account.user_id), username: account.username };
    const key = `scopes:${JSON.stringify([signed.user_id, signed.username])}`;
    const c = this.lookup(key);
    if (c.found) return [...((c.value as GitScope[] | null) ?? [])];
    const d = await this.callCore("GET", "/api/internal/git/connector-hosts", undefined, undefined, signed);
    const scopes = readReply(connectorScopesReplySchema, d)?.scopes;
    if (scopes === undefined) throw new Error("git accounts unavailable");
    const validScopes = readEach(connectorScopeSchema, scopes, "callback: unreadable scope skipped");
    return [...this.remember(key, validScopes, validScopes.length > 0)];
  }

  /** `sandbox_quota_mb` of the account: `null` without override (or without core); silent core: last known value, else `undefined`. */
  async accountQuota(uid: number): Promise<number | null | undefined> {
    if (!uid || !this.enabled) return null;
    const id = Math.trunc(uid);
    const key = `quota:${id}`;
    const c = this.lookup(key);
    if (c.found) return c.value as number | null;
    const d = await this.callCore("GET", "/api/internal/sandbox/quota", { user_id: id });
    let q: number | null;
    try {
      if (d === null) throw new Error("core muet");
      const r = quotaReplySchema.safeParse(d);
      if (!r.success) throw new Error(r.error.issues[0]?.path.join(".") || "(reply)");
      q = r.data.quota_mb === null || r.data.quota_mb === undefined ? null : Math.trunc(r.data.quota_mb);
    } catch (e) {
      // a silent core was already logged by the call
      if (d !== null) warnThrottled("callback: reading the quota response", redactedCause(e));
      return this.knownQuotas.has(id) ? this.knownQuotas.get(id) : undefined;
    }
    this.knownQuotas.delete(id);
    this.knownQuotas.set(id, q);
    if (this.knownQuotas.size > CACHE_MAX)
      this.knownQuotas.delete(this.knownQuotas.keys().next().value as number);
    return this.remember(key, q, q !== null && q !== 0);
  }

  /** `save_git_credential` by the core for `account` (signed envelope): credential typed by the human at the editor clone, written to the vault for the repo host and the chosen scope (`scope`: org or repo path, `""` the whole host, absent: chosen by the core); never kept or logged here; true when saved. */
  async saveGitCredential(
    account: SignedAccount,
    target: string,
    user: string,
    token: string,
    scope?: string | null,
  ): Promise<boolean> {
    if (account.user_id <= 0 || !account.username || !token) return false;
    const d = await this.callCore(
      "POST",
      "/api/internal/git/credential",
      undefined,
      {
        target: target,
        username: user,
        token: token,
        origine: "editeur",
        ...(typeof scope === "string" ? { scope: scope } : {}),
      },
      account,
      CREDENTIAL_TIMEOUT_MS,
    );
    const saved = readReply(savedCredentialReplySchema, d);
    return saved !== null && saved.saved && (saved.connector_id ?? 0) > 0;
  }

  /** `import_legacy_git_credentials` by the core for `account` (signed envelope): connectors created, `-1` when the import failed, `IMPORT_KEPT` when hosts were refused (file kept in both cases). */
  async importLegacy(account: SignedAccount, data: Buffer): Promise<number> {
    if (account.user_id <= 0 || !account.username) return -1;
    const d = await this.callCore(
      "POST",
      "/api/internal/git/legacy-credentials",
      undefined,
      { data_b64: data.toString("base64") },
      account,
    );
    const report = readReply(legacyImportReplySchema, d);
    if (report === null || report.created < 0) return -1;
    return (report.refused ?? 0) > 0 ? IMPORT_KEPT : report.created;
  }

  /** PR opened by the core for `account` (`/api/internal/git/pr`): outcome `{outcome, …}`, `rejected` when the core refuses the request (4xx); `null`: core unreachable. The PR API token never leaves main. */
  async openPr(
    account: SignedAccount,
    pr: { remote_url: string; head: string; base: string; title: string; body: string; draft: boolean },
  ): Promise<PrOutcome | null> {
    const status = { code: 0 };
    const d = await this.callCore(
      "POST",
      "/api/internal/git/pr",
      undefined,
      { ...pr },
      account,
      PR_TIMEOUT_MS,
      status,
    );
    if (d === null && status.code >= 400 && status.code < 500)
      return { outcome: "rejected", status: status.code };
    return readReply(pullRequestReplySchema, d)?.result ?? null;
  }

  /** `POST /api/internal/jobs` for `account` (before launch): registration, or refusal `{ok:false, error, …}` returned as is; `null`: core unreachable or failing (`status`: HTTP code). */
  registerJob(account: SignedAccount, body: Dict, status?: { code: number }): Promise<Dict | null> {
    return this.callCore(
      "POST",
      "/api/internal/jobs",
      undefined,
      body,
      account,
      this.timeoutMs,
      status,
      false,
    );
  }

  /** `POST /api/internal/jobs/state`: launch confirmed (`running`, pid) or refused (`failed`); reply returned as is, `null`: core unreachable. */
  reportJobState(
    account: SignedAccount,
    body: { job_id: string; state: "running" | "failed"; pid?: number | null; error?: string },
  ): Promise<Dict | null> {
    return this.callCore(
      "POST",
      "/api/internal/jobs/state",
      undefined,
      { ...body },
      account,
      this.timeoutMs,
      undefined,
      false,
    );
  }

  /** `POST /api/internal/jobs/delivered`: the job events are carried by the tool result (no wake-up); `null`: core unreachable. */
  markJobDelivered(account: SignedAccount, jobId: string): Promise<Dict | null> {
    return this.callCore(
      "POST",
      "/api/internal/jobs/delivered",
      undefined,
      { job_id: jobId },
      account,
      this.timeoutMs,
      undefined,
      false,
    );
  }

  /** `POST /api/internal/jobs/events`: batch relayed by the watch; acknowledgement `{acked_seq, accepted, rejected}`, `null`: not acknowledged (`status`: HTTP code). */
  relayJobEvents(
    account: SignedAccount,
    events: readonly Dict[],
    lastSeq: number,
    status?: { code: number },
  ): Promise<Dict | null> {
    return this.callCore(
      "POST",
      "/api/internal/jobs/events",
      undefined,
      { events: [...events], last_seq: lastSeq },
      account,
      this.timeoutMs,
      status,
    );
  }

  /** `GET /api/internal/jobs?chat_id=`: jobs of the conversation of `account` (the whole account without `chatId`); `null`: core unreachable. */
  async accountJobs(account: SignedAccount, chatId: string | null): Promise<Dict | null> {
    const d = await this.callCore(
      "GET",
      "/api/internal/jobs",
      chatId === null ? undefined : { chat_id: chatId },
      undefined,
      account,
      this.timeoutMs,
      undefined,
      false,
    );
    return d !== null && Array.isArray(d["jobs"]) ? d : null;
  }

  /** Request signed for `account` whose reply is returned with its status, error body included (`{detail, code}`); `null`: core unreachable or unreadable reply; nothing of the body is logged. */
  private async exchange(
    path: string,
    body: Dict,
    account: SignedCall,
    timeoutMs = this.timeoutMs,
  ): Promise<{ status: number; data: Dict } | null> {
    if (!this.enabled) return null;
    try {
      const r = await request(new URL(this.appUrl + path), {
        method: "POST",
        headers: {
          authorization: `Bearer ${this.token}`,
          [IDENTITY_HEADER]: sign(creerIdentite(account), this.token),
          "content-type": "application/json",
        },
        body: stringifyExactInts(body),
        signal: AbortSignal.timeout(timeoutMs),
        ...(this.agent ? { dispatcher: this.agent } : {}),
      });
      const text = await r.body.text();
      if (r.statusCode !== 200) this.journal.warn(`[toolhost.client] POST ${path} → ${r.statusCode}`);
      let data: unknown;
      try {
        data = JSON.parse(text);
      } catch (e) {
        if (!(e instanceof SyntaxError)) throw e;
        warnThrottled("callback: the core response is not JSON", redactedCause(e));
        return null;
      }
      return estDict(data) ? { status: r.statusCode, data } : null;
    } catch (e) {
      this.journal.warn(`[toolhost.client] POST ${path} unreachable: ${decrire(e)}`);
      return null;
    }
  }

  /** Reply of a vault callback: value read, coded refusal of the core, or `null` (core unreachable). */
  private async vaultCallback<T>(
    path: string,
    body: Dict,
    account: SignedCall,
    read: (d: Dict) => T | null,
  ): Promise<VaultReply<T>> {
    const r = await this.exchange(path, body, account);
    if (r === null) return null;
    if (r.status === 200) {
      const v = read(r.data);
      return v === null ? null : { ok: true, valeur: v };
    }
    const code = r.data["code"];
    const detail = r.data["detail"];
    return {
      ok: false,
      statut: r.status,
      code: typeof code === "string" && code ? code : "secret_unavailable",
      message: typeof detail === "string" ? detail : "The vault refused the request.",
    };
  }

  /** `POST /api/internal/secrets/resolve`: value of a secret for the conversation of `call` (SECRET: never logged or kept). */
  resolveSecret(
    call: SignedCall,
    query: { usage: "web-login" | "http-auth"; origin: string; name?: string | null },
  ): Promise<VaultReply<ResolvedSecret>> {
    return this.vaultCallback("/api/internal/secrets/resolve", { ...query }, call, (d) =>
      readReply(resolvedSecretReplySchema, d),
    );
  }

  /** `POST /api/internal/secrets/match`: secrets attached to the conversation of `call` that cover `origin` (no value), or the named secret. */
  matchingSecrets(
    call: SignedCall,
    query: { origin: string; name?: string | null },
  ): Promise<VaultReply<ApplicableSecret[]>> {
    return this.vaultCallback("/api/internal/secrets/match", { ...query }, call, (d) => {
      const secrets = readReply(secretsListReplySchema, d)?.secrets;
      return secrets === undefined
        ? null
        : readEach(applicableSecretSchema, secrets, "callback: unreadable secret skipped");
    });
  }

  /** `POST /api/internal/secrets/tripwire`: secure session closed by the service; the core detaches the secret from the conversation of `call` and logs the refusal; true when it was attached. */
  tripwire(call: SignedCall, name: string): Promise<VaultReply<boolean>> {
    return this.vaultCallback(
      "/api/internal/secrets/tripwire",
      { name },
      call,
      (d) => readReply(tripwireReplySchema, d)?.detached ?? null,
    );
  }

  /** `POST /api/internal/secrets/import-ax` for `account`: one outcome per row (`imported`, `exists`, `skipped`, `failed`); `null`: not acknowledged. */
  async importAx(account: SignedAccount, rows: readonly HandedAxRow[]): Promise<IssueAx[] | null> {
    const r = await this.exchange(
      "/api/internal/secrets/import-ax",
      { rows: rows.map((l) => ({ ...l })) },
      { ...account, chat_id: "" },
      IMPORT_TIMEOUT_MS,
    );
    const res = r?.status === 200 ? readReply(axImportReplySchema, r.data)?.results : undefined;
    if (res === undefined || res.length !== rows.length) return null;
    return res.map(
      (x) =>
        readOne(axImportLineSchema, x, "callback: unreadable AX import line") ?? {
          status: "failed",
          reason: "",
          name: "",
        },
    );
  }

  /** Account of a name (`/api/internal/identity`, `canonical`: the only account of this canonical form when the exact name is missing): known, unknown to the core, or core unreachable; never cached. */
  async accountByName(
    username: string,
    canonical = false,
  ): Promise<{ etat: "connu"; compte: SignedAccount } | { etat: "inconnu" } | { etat: "injoignable" }> {
    const status = { code: 0 };
    const d = await this.askIdentity(canonical ? { username, canonical: "1" } : { username }, status);
    if (d === null) return status.code === 400 ? { etat: "inconnu" } : { etat: "injoignable" };
    if (d["ok"] !== true) return { etat: "inconnu" };
    const account = accountReplySchema.safeParse(d);
    return account.success && account.data.user_id > 0 && account.data.username !== ""
      ? { etat: "connu", compte: account.data }
      : { etat: "injoignable" };
  }

  /** Pinned anchor `{auto_id, role, center}` of `account` for (target, query), else `null`; never cached. */
  async anchor(account: SignedAccount, target: string, query: string): Promise<Dict | null> {
    const d = await this.callCore(
      "GET",
      "/api/internal/desktop/anchor",
      { target: target, query: query },
      undefined,
      account,
    );
    const a = d === null ? null : d["anchor"];
    return estDict(a) ? a : null;
  }

  async saveAnchor(account: SignedAccount, target: string, query: string, anchor: Dict): Promise<boolean> {
    const body = { target: target, query: query, ...anchor };
    return (await this.callCore("POST", "/api/internal/desktop/anchor", undefined, body, account)) !== null;
  }
}

/** Account of an envelope signed by the host for a callback on behalf of a user; conversation and sub-agent of the tool call, when there is one. */
export type SignedAccount = CallbackAccount;

/** Account of a git token read, caller included; `null` without id or name. */
function gitAccount(account: SignedAccount): SignedAccount | null {
  if (account.user_id <= 0 || !account.username) return null;
  return {
    user_id: Math.trunc(account.user_id),
    username: account.username,
    ...(account.chat_id ? { chat_id: account.chat_id } : {}),
    ...(account.subagent ? { subagent: account.subagent } : {}),
  };
}

/** Cache key of a git read: signed account, conversation and sub-agent, repo; a parent's entry never serves a sub-agent. */
function callerKey(signed: SignedAccount, remoteUrl: string): string {
  const sa = signed.subagent ? sousAgentEnDict(signed.subagent) : null;
  return JSON.stringify([signed.user_id, signed.username, signed.chat_id ?? "", sa, remoteUrl]);
}

/** Envelope of a tool call to the vault: account, conversation (`root#task-…` for a sub-agent) and sub-agent of the call. */
export interface SignedCall extends SignedAccount {
  readonly chat_id: string;
  readonly subagent?: SousAgentHote | null;
}

/** Value returned by the vault, coded refusal (`secret_*`, English message from the core), or `null`: core unreachable. */
export type VaultReply<T> =
  | { readonly ok: true; readonly valeur: T }
  | { readonly ok: false; readonly statut: number; readonly code: string; readonly message: string }
  | null;

/** Secret resolved for the host: SECRET, neither logged nor kept beyond the call. */
export type ResolvedSecret = Readonly<z.infer<typeof resolvedSecretReplySchema>>;

/** Secret applicable to an origin (no value): origins of its scope and sub-agent policy to bind the session. */
export interface ApplicableSecret {
  readonly name: string;
  readonly kind: "web-login" | "http-auth";
  readonly username: string | null;
  readonly origins: readonly string[];
  readonly tls: "strict" | "insecure";
  readonly subagents: boolean;
}

/** Row of `ax_credentials` handed to the core, password as stored (Fernet token included: the core decrypts it). */
export interface HandedAxRow {
  readonly site: string;
  readonly username: string;
  readonly password: string;
}

/** Outcome of a row imported by the core. */
export type IssueAx = Readonly<z.infer<typeof axImportLineSchema>>;

/** `d` read by `schema`; `null` when the reply is missing, and (traced by the issue paths, never the content) when it does not fit. */
function readReply<T>(schema: z.ZodType<T>, d: unknown): T | null {
  return d === null || d === undefined ? null : readOne(schema, d, "callback: malformed response");
}

/** Client of the core and its HTTP agent; the sandbox network asks it for the profile of each account and for its connections (`hasTerminal`: the user has one open). */
export function connectCore(
  tc: ToolhostConfig,
  journal: Journal,
  hasTerminal: (uid: number) => boolean,
  connectTimeoutMs = 5_000,
): { agent: Agent; callback: CallbackClient } {
  const agent = new Agent({
    connect: { timeout: connectTimeoutMs },
    headersTimeout: 0,
    bodyTimeout: 0,
    keepAliveTimeout: 4_000,
  });
  const callback = new CallbackClient({ appUrl: tc.app_url, jeton: tc.token, journal, agent });
  if (callback.enabled) {
    setProfileSource((uid) => callback.networkProfileOf(uid));
    setNetworkApproval({
      asks: (uid) => callback.asksConnections(uid),
      approved: (uid, d) =>
        callback.destinationApproved(uid, { ...d, terminal: d.by === "shell" && hasTerminal(uid) }),
    });
  }
  return { agent, callback };
}
