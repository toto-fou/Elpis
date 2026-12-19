// SPDX-License-Identifier: MIT
/** apps/core/src/git/routes.ts — `/api/git/connectors*`: the user's git accounts and their scope (the whole host, an organization or a repository), token write-only in the "Secrets" vault, test and repositories server-side under the SSRF guard. */
import { HttpError, safeSlice } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { readRepoUrl, readScope, serverKey, typedPath } from "@elpis/common/repo-url";
import { schemaCorpsConnecteurGit, schemaCorpsMajConnecteurGit } from "@elpis/contracts";
import type { CodeErreurSecret } from "@elpis/contracts";
import type { Base } from "@elpis/db";
import type { auditEvent } from "@elpis/security";
import type { Resolveur } from "@elpis/security";
import { scopeCovers } from "@elpis/sandbox/shared";
import type { GitScope } from "@elpis/sandbox/shared";
import type { FastifyRequest } from "fastify";

import {
  connectorToken,
  createConnector,
  deleteConnector,
  getConnector,
  listConnectors,
  ScopeTaken,
  updateConnector,
  userContext,
} from "./connectors";
import type { ConnectorFields, GitContext } from "./connectors";
import type { ConnectorRow } from "./connector-row-schema";
import { gitGuard } from "./guard";
import { apiBaseOf, getProvider, pathOnForge, PROVIDER_TYPES } from "./providers";
import { profileServers, serverAllowed } from "./rule";
import type { ApiAccount, Http, ListResult, Provider } from "./providers";
import { httpJson, NOT_TLS, NOT_TRUSTED, TLS_REFUSED } from "./http";
import type { HttpOptions } from "./http";
import { auditerRequete, ipDeRequete } from "../audit-log/auditer";
import type { Famille } from "../routes";
import { refusDeCle } from "../secrets/erreurs";
import { utilisateur } from "../accounts/routes";
import { intParam, parseBody, parseParams } from "@elpis/http";
import type { CoreModule } from "../core-module";

const MAX = 200;
const EDITABLE_FIELDS = ["provider_type", "host", "api_base", "label", "username"] as const;

interface GitDeps {
  readonly base: Base;
  /** JSON client of the git APIs (default: `httpJson`). */
  readonly http?: (url: string, options: HttpOptions) => Promise<Dict>;
  /** DNS resolution of the SSRF guard (default: system). */
  readonly resoudre?: Resolveur;
  readonly audit?: typeof auditEvent;
}

/** Absent or `null` is "", blanks trimmed, at most `n` code points. */
function clean(s: string | null | undefined, n = MAX): string {
  return safeSlice((s ?? "").trim(), 0, n);
}

function cid(req: FastifyRequest): number {
  return parseParams(req, { path: { cid: intParam() } }).path.cid;
}

/** What a call to the API of an account needs: its provider, its token, a client limited to its host. */
interface ApiCall {
  readonly prov: Provider;
  readonly account: ApiAccount;
  readonly http: Http;
}

/** Call to the API of an account, or why it is not made: no API, an address the SSRF guard refuses (only the REGISTERED host leaves the public network, never towards loopback or link-local), no usable token. */
async function apiCall(
  dep: GitDeps,
  row: ConnectorRow,
  context: GitContext,
): Promise<ApiCall | { error: string }> {
  const apiBase = apiBaseOf(row.provider_type, row.host, row.api_base);
  if (!apiBase || row.provider_type === "generic") return { error: "no_api" };
  const resolution = dep.resoudre ? { resoudre: dep.resoudre } : {};
  const guarded = { allowSchemes: ["https"], allowHosts: [row.host], ...resolution };
  const { motif } = await gitGuard(apiBase, guarded);
  if (motif) return { error: `blocked: ${motif}` };
  const token = await connectorToken(dep.base, row, context);
  if (!token) return { error: "no usable token: enter it again" };
  const options = { ssrfAllowHosts: [row.host], ssrfAllowSchemes: ["https"], ...resolution };
  const client = dep.http ?? httpJson;
  return {
    prov: getProvider(row.provider_type),
    account: { apiBase, token, username: row.username },
    http: (url, o) => client(url, { ...options, headers: o.headers }),
  };
}

/** Vault refusals rendered in plain words on the Git accounts page; the other codes keep their status and message. */
const VAULT_REFUSALS: Readonly<Partial<Record<CodeErreurSecret, readonly [number, string]>>> = {
  secret_key_unavailable: [503, "Vault key unavailable on this server: token not saved (./elpis doctor)."],
  secret_undecryptable: [409, "Token unreadable with the vault's current key: enter it again."],
  secret_value_invalid: [400, "Invalid token: 16,384 characters at most."],
  secret_scope_invalid: [400, "Invalid host or scope for a Git account."],
  secret_value_required: [
    400,
    "Enter the token again: it was given for another server, or for a narrower scope.",
  ],
  secret_limit: [409, "Too many secrets for this account: delete some in Settings › Secrets."],
};

/** Entered scope (`organization` or `organization/repository`, absent or empty: the whole host), normalized, never truncated; unreadable or too long: 400. */
function enteredScope(raw: string | null | undefined): string {
  const path = typedPath(raw ?? "");
  if (path === null)
    throw new HttpError(400, "Invalid scope: an organization or organization/repository, without spaces.");
  return path;
}

/** Repositories of a list that the account's scope covers, and one of the servers the administrator chose (`null`: every server); their address is on the server of the account, a forge may tell another (`localhost` in a container). */
function servedRepos(
  list: ListResult,
  l: ConnectorRow,
  apiBase: string,
  servers: readonly GitScope[] | null,
): ListResult["repos"] {
  const own = { host: l.host, path: l.path ?? "", exact: l.provider_type === "generic" };
  const scheme = apiBase.startsWith(`http://${l.host}/`) ? "http" : "https";
  const host = serverKey(l.host, scheme);
  return list.repos.flatMap((d) => {
    const path = readRepoUrl(d.clone_url)?.path ?? null;
    const r = { scheme, host, path } as const;
    const served = scopeCovers(own, r) && (servers === null || servers.some((s) => scopeCovers(s, r)));
    return served
      ? [{ ...d, clone_url: d.clone_url.replace(/^[^/]+\/\/[^/]+/u, `${scheme}://${host}`) }]
      : [];
  });
}

/** Git account refused on a server the profile's rule does not allow (the relay would not go there). */
async function requireAllowedServer(base: Base, uid: number, host: string): Promise<void> {
  if (!(await serverAllowed(base, uid, host)))
    throw new HttpError(403, "This Git server is not allowed for your account. Ask your administrator.");
}

/** Write to the vault; a vault refusal or a scope already taken becomes an `HttpError` the interface can read. */
async function withVault<T>(f: () => Promise<T>): Promise<T> {
  try {
    return await f();
  } catch (e) {
    if (e instanceof ScopeTaken)
      throw new HttpError(
        409,
        `Another account already applies to ${e.path ? `${e.host}/${e.path}` : `all of ${e.host}`}.`,
      );
    const r = refusDeCle(e);
    if (r === null) throw e;
    const [status, message] = VAULT_REFUSALS[r.code] ?? [r.statut, r.message];
    throw new HttpError(status, message);
  }
}

/** What to check after a failed test. */
function hint(status: number | null, error: string, apiBase: string): string | null {
  if (status === 401 || status === 403)
    return "401/403: credentials refused by the API. For GitLab/GitHub a Personal Access Token is REQUIRED (the password does not work for the API). For Gitea, check the login/password, or use a token if 2FA is on.";
  if (error.includes(NOT_TRUSTED))
    return "The certificate of this server is not trusted here: ask your administrator to add its authority.";
  if (error.includes(TLS_REFUSED)) return "The https of this server is faulty: ask its administrator.";
  if (error.includes(NOT_TLS))
    return `${apiBase} does not answer in https: if this server is in http, write its URL with http://.`;
  if (!status) return `No response from ${apiBase}: wrong host or port, or service unreachable from the app.`;
  if (status === 404) return "404: api_base probably wrong (check the /api/v1, /api/v4… path).";
  return status < 300 ? "Check the type of the account and its API address." : null;
}

export function createGitFamily(dep: GitDeps): Famille {
  const base = dep.base;
  const record = (req: FastifyRequest, uid: number, action: string, details: Dict): void =>
    dep.audit
      ? dep.audit({
          userId: uid,
          username: req.utilisateur?.username ?? null,
          action,
          details,
          ip: ipDeRequete(req),
        })
      : auditerRequete(req, action, details, { userId: uid });
  const actor = (req: FastifyRequest, uid: number): GitContext["acteur"] => ({
    userId: uid,
    username: req.utilisateur?.username ?? null,
    ip: ipDeRequete(req),
  });
  const route = (
    method: "GET" | "POST" | "PUT" | "DELETE",
    path: string,
    handler: Famille["routes"][number]["traiter"],
  ) => ({
    methode: method,
    chemin: path,
    processus: ["main"] as const,
    acces: "session" as const,
    traiter: handler,
  });
  return {
    nom: "git",
    routes: [
      route("GET", "/api/git/connectors", async (req) => {
        const uid = utilisateur(req);
        return { connectors: await listConnectors(base, uid), provider_types: PROVIDER_TYPES };
      }),
      route("POST", "/api/git/connectors", async (req) => {
        const uid = utilisateur(req);
        const data = parseBody(req, schemaCorpsConnecteurGit);
        const type = clean(data.provider_type);
        const host = readScope(clean(data.host, 400))?.host;
        const token = data.token.trim();
        if (!PROVIDER_TYPES.includes(type))
          throw new HttpError(
            400,
            `invalid provider_type (one of [${PROVIDER_TYPES.map((t) => `'${t}'`).join(", ")}])`,
          );
        if (!host) throw new HttpError(400, "host required (e.g. github.com, gitlab.acme.internal)");
        if (!token) throw new HttpError(400, "token required");
        await requireAllowedServer(base, uid, host);
        const id = await withVault(() =>
          createConnector(
            base,
            uid,
            type,
            host,
            {
              token,
              path: enteredScope(data.path),
              apiBase: clean(data.api_base, 400),
              label: clean(data.label),
              username: clean(data.username),
            },
            actor(req, uid),
          ),
        );
        record(req, uid, "git.connector.create", { connector_id: id, provider_type: type, host });
        return { ok: true, id };
      }),
      route("PUT", "/api/git/connectors/:cid", async (req) => {
        const uid = utilisateur(req);
        const id = cid(req);
        const data = parseBody(req, schemaCorpsMajConnecteurGit);
        const fields: ConnectorFields = {};
        for (const k of EDITABLE_FIELDS)
          if (data[k] !== undefined) fields[k] = clean(data[k], k === "api_base" || k === "host" ? 400 : MAX);
        const { provider_type: type, host } = fields;
        if (type !== undefined && !PROVIDER_TYPES.includes(type ?? ""))
          throw new HttpError(400, "invalid provider_type");
        if (host !== undefined) {
          fields.host = readScope(host ?? "")?.host ?? "";
          if (!fields.host) throw new HttpError(400, "host required (e.g. github.com, gitlab.acme.internal)");
          await requireAllowedServer(base, uid, fields.host);
        }
        if (data.path !== undefined && data.path !== null) fields.path = enteredScope(data.path);
        const token = (data.token ?? "").trim();
        if (token) fields.token = token;
        if (!(await withVault(() => updateConnector(base, uid, id, fields, actor(req, uid)))))
          throw new HttpError(404, "Account not found or nothing to change");
        record(req, uid, "git.connector.update", { connector_id: id });
        return { ok: true };
      }),
      route("DELETE", "/api/git/connectors/:cid", async (req) => {
        const uid = utilisateur(req);
        const id = cid(req);
        if (!(await withVault(() => deleteConnector(base, uid, id, actor(req, uid)))))
          throw new HttpError(404, "Account not found");
        record(req, uid, "git.connector.delete", { connector_id: id });
        return { ok: true };
      }),
      route("GET", "/api/git/connectors/:cid/repos", async (req) => {
        const uid = utilisateur(req);
        const id = cid(req);
        const row = await getConnector(base, uid, id);
        if (!row) throw new HttpError(404, "Account not found");
        const call = await apiCall(dep, row, userContext(actor(req, uid)));
        if ("error" in call) return { ok: false, error: call.error, repos: [] };
        const { prov, account, http } = call;
        const scope = pathOnForge(row.provider_type, account.apiBase, row.path ?? "");
        const list = await prov.listRepos(http, account, scope);
        const repos = servedRepos(list, row, account.apiBase, await profileServers(base, uid));
        record(req, uid, "git.connector.list_repos", { connector_id: id, ok: list.ok, count: repos.length });
        return { ...list, host: row.host, repos };
      }),
      route("POST", "/api/git/connectors/:cid/test", async (req) => {
        const uid = utilisateur(req);
        const id = cid(req);
        const row = await getConnector(base, uid, id);
        if (!row) throw new HttpError(404, "Account not found");
        const call = await apiCall(dep, row, userContext(actor(req, uid)));
        if ("error" in call) return { ok: false, error: call.error };
        const { apiBase } = call.account;
        const scope = pathOnForge(row.provider_type, apiBase, row.path ?? "");
        const test = await call.prov.testConnection(call.http, call.account, scope);
        const status = test.ok ? null : (test.status ?? null);
        const advice = test.ok ? null : hint(status, test.error, apiBase);
        record(req, uid, "git.connector.test", { connector_id: id, ok: test.ok, status });
        return { ...test, host: row.host, api_base: apiBase, ...(advice === null ? {} : { hint: advice }) };
      }),
    ],
  };
}

export const module: CoreModule = {
  name: "git",
  routes: (ctx) => createGitFamily({ base: ctx.base }),
};
