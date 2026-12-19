// SPDX-License-Identifier: MIT
/** apps/core/src/git/routes.ts — `/api/git/connectors*`: the user's git accounts and their scope (the whole host, an organization or a repository), token write-only in the "Secrets" vault, test and repositories server-side under the SSRF guard. */
import { HttpError, urlsplit, safeSlice } from "@elpis/common";
import type { Dict } from "@elpis/common";
import {
  schemaCorpsAnalyseUrlGit,
  schemaCorpsConnecteurGit,
  schemaCorpsMajConnecteurGit,
} from "@elpis/contracts";
import type { CodeErreurSecret } from "@elpis/contracts";
import type { Base } from "@elpis/db";
import type { auditEvent } from "@elpis/security";
import type { Resolveur } from "@elpis/security";
import { gitServerKey } from "@elpis/sandbox/shared";
import type { FastifyRequest } from "fastify";
import { z } from "zod";

import {
  connectorToken,
  createConnector,
  deleteConnector,
  getConnector,
  listConnectors,
  pathForType,
  PROVIDER_TYPES,
  repoPathOfUrl,
  ScopeTaken,
  updateConnector,
  userContext,
} from "./connectors";
import type { ConnectorFields, GitContext } from "./connectors";
import type { ConnectorRow } from "./connector-row-schema";
import { defaultProviderType, detectProvider, normalizeHost } from "./detection";
import { gitGuard } from "./guard";
import { getProvider } from "./providers";
import { profileServers, serverAllowed } from "./rule";
import type { Http, Provider } from "./providers";
import { httpJson } from "./http";
import type { HttpOptions } from "./http";
import { auditerRequete, ipDeRequete } from "../audit-log/auditer";
import type { Famille } from "../routes";
import { refusDeCle } from "../secrets/erreurs";
import { cheminCouvre, cheminDepot } from "../secrets/portee";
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

/** SSRF guard shared by the test and the repositories: only the REGISTERED host leaves the public network, never towards loopback or link-local; unresolved, refused before any request. */
async function prepare(
  dep: GitDeps,
  row: ConnectorRow,
): Promise<{ prov: Provider; apiBase: string; reason: string | null; http: Http }> {
  const prov = getProvider(row.provider_type);
  const apiBase = prov.apiBase(row.host, row.api_base || "");
  const resolution = dep.resoudre ? { resoudre: dep.resoudre } : {};
  const options = { ssrfAllowHosts: [row.host], ssrfAllowSchemes: ["https"], ...resolution };
  const reason = apiBase
    ? (await gitGuard(apiBase, { allowSchemes: ["https"], allowHosts: [row.host], ...resolution })).motif
    : null;
  const client = dep.http ?? httpJson;
  return { prov, apiBase, reason, http: (url, o) => client(url, { ...options, headers: o.headers }) };
}

/** `http` or `https` scheme of the pasted URL, `https` by default or if `urlsplit` throws. */
function httpScheme(url: string): string {
  try {
    const s = (urlsplit(url).scheme || "").toLowerCase();
    return s === "http" ? s : "https";
  } catch (e) {
    if (e instanceof RangeError) return "https";
    throw e;
  }
}

function setIfAbsent(d: Dict, key: string, value: unknown): void {
  if (!Object.hasOwn(d, key)) d[key] = value;
}

/** Vault refusals rendered in plain words on the Git accounts page; the other codes keep their status and message. */
const VAULT_REFUSALS: Readonly<Partial<Record<CodeErreurSecret, readonly [number, string]>>> = {
  secret_key_unavailable: [503, "Vault key unavailable on this server: token not saved (./elpis doctor)."],
  secret_undecryptable: [409, "Token unreadable with the vault's current key: enter it again."],
  secret_value_invalid: [400, "Invalid token: 16,384 characters at most."],
  secret_scope_invalid: [400, "Invalid host or scope for a Git account."],
  secret_value_required: [400, "Enter the token again to widen the account's scope."],
  secret_limit: [409, "Too many secrets for this account: delete some in Settings › Secrets."],
};

/** Entered scope (`organization` or `organization/repository`, absent or empty: the whole host), normalized, never truncated; unreadable or too long: 400. */
function enteredScope(raw: string | null | undefined): string {
  if (raw === null || raw === undefined) return "";
  const path = raw.length <= 300 ? cheminDepot(raw) : null;
  if (path === null)
    throw new HttpError(400, "Invalid scope: an organization or organization/repository, without spaces.");
  return path;
}

/** The two spellings of a repository in a provider's list: its clone address, else its full name (an item that is no object, or a field that is no text, is absent). */
const repoRefSchema = z.object({ clone_url: z.unknown().optional(), full_name: z.unknown().optional() });

/** The path of a repository of a provider's list: by its clone address, else its full name; `null` with neither. */
function repoPath(d: unknown): string | null {
  const ref = repoRefSchema.safeParse(d);
  if (!ref.success) return null;
  const { clone_url: url, full_name: name } = ref.data;
  return (
    (typeof url === "string" ? repoPathOfUrl(url) : null) ??
    (typeof name === "string" ? cheminDepot(name) || null : null)
  );
}

/** Repositories of a list that the account's scope covers (by clone address, else full name), compared per its type. */
function coveredRepos(repos: unknown, l: ConnectorRow): unknown {
  const path = l.path ?? "";
  if (!path || !Array.isArray(repos)) return repos;
  return repos.filter((d) => {
    const read = repoPath(d);
    return cheminCouvre(path, read === null ? null : pathForType(read, l.provider_type));
  });
}

/** Git account refused on a server the profile's rule does not allow (the relay would not go there). */
async function requireAllowedServer(base: Base, uid: number, host: string): Promise<void> {
  if (!(await serverAllowed(base, uid, host)))
    throw new HttpError(403, "This Git server is not allowed for your account. Ask your administrator.");
}

/** Repositories of a list that the chosen servers cover for the account's host (parent or equal path, with its case). */
function allowedRepos(
  repos: unknown,
  l: ConnectorRow,
  servers: readonly { host: string; path: string }[],
): unknown {
  const scopes = servers.filter((s) => gitServerKey(s.host) === gitServerKey(l.host)).map((s) => s.path);
  if (!Array.isArray(repos)) return repos;
  return repos.filter((d) => {
    const read = repoPath(d);
    return scopes.some((p) => cheminCouvre(p, read));
  });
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

function hint(res: Dict, apiBase: string): string | null {
  const st = Object.hasOwn(res, "status") ? res["status"] : null;
  if (st === 401 || st === 403)
    return "401/403: credentials refused by the API. For GitLab/GitHub a Personal Access Token is REQUIRED (the password does not work for the API). For Gitea, check the login/password, or use a token if 2FA is on.";
  if (st === 0 || st === null || st === undefined || st === false)
    return `No response from ${apiBase}: wrong host/scheme/port (Gitea over HTTP? api_base must be http://host:port/api/v1) or service unreachable from the app.`;
  if (st === 404) return "404: api_base probably wrong (check the /api/v1, /api/v4… path).";
  return null;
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
        return { connectors: await listConnectors(base, uid), provider_types: [...PROVIDER_TYPES] };
      }),
      route("POST", "/api/git/connectors/parse", (req) => {
        utilisateur(req);
        const data = parseBody(req, schemaCorpsAnalyseUrlGit);
        const url = clean(data.url, 500);
        if (!url) return { ok: false };
        const info = detectProvider(url);
        const host = (info?.host || normalizeHost(url) || "").toLowerCase();
        if (!host) return { ok: false };
        const scheme = httpScheme(url);
        const detected = defaultProviderType(info?.provider ?? "");
        const type = clean(data.provider_type) || detected;
        let apiBase = getProvider(type).apiBase(host, "");
        if (scheme === "http" && apiBase && apiBase.includes(`://${host}`))
          apiBase = apiBase.replace("https://", "http://");
        return {
          ok: true,
          host,
          path: pathForType(repoPathOfUrl(url) ?? "", type),
          detected_provider_type: detected,
          api_base: apiBase,
          scheme,
        };
      }),
      route("POST", "/api/git/connectors", async (req) => {
        const uid = utilisateur(req);
        const data = parseBody(req, schemaCorpsConnecteurGit);
        const type = clean(data.provider_type);
        const host = normalizeHost(clean(data.host, 400));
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
        for (const k of EDITABLE_FIELDS) {
          if (data[k] === undefined) continue;
          const v = clean(data[k], k === "api_base" ? 400 : MAX);
          fields[k] = k === "host" ? normalizeHost(v) : v;
        }
        if (fields.provider_type && !PROVIDER_TYPES.includes(fields.provider_type))
          throw new HttpError(400, "invalid provider_type");
        if (fields.host) await requireAllowedServer(base, uid, fields.host);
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
        const { prov, apiBase, reason, http } = await prepare(dep, row);
        if (!apiBase) return { ok: false, error: "no_api", repos: [] };
        if (reason) return { ok: false, error: `blocked: ${reason}`, repos: [] };
        const token = await connectorToken(base, row, userContext(actor(req, uid)));
        const res: Dict = { ...(await prov.listRepos(http, apiBase, token, row.username || "")) };
        setIfAbsent(res, "host", row.host);
        setIfAbsent(res, "repos", []);
        res["repos"] = coveredRepos(res["repos"], row);
        const servers = await profileServers(base, uid);
        if (servers !== null) res["repos"] = allowedRepos(res["repos"], row, servers);
        const repos = res["repos"];
        record(req, uid, "git.connector.list_repos", {
          connector_id: id,
          ok: res["ok"] === true,
          count: Array.isArray(repos) ? repos.length : 0,
        });
        return res;
      }),
      route("POST", "/api/git/connectors/:cid/test", async (req) => {
        const uid = utilisateur(req);
        const id = cid(req);
        const row = await getConnector(base, uid, id);
        if (!row) throw new HttpError(404, "Account not found");
        const { prov, apiBase, reason, http } = await prepare(dep, row);
        if (!apiBase) return { ok: false, error: "no_api" };
        if (reason) return { ok: false, error: `blocked: ${reason}` };
        const token = await connectorToken(base, row, userContext(actor(req, uid)));
        const res: Dict = { ...(await prov.testConnection(http, apiBase, token, row.username || "")) };
        setIfAbsent(res, "host", row.host);
        setIfAbsent(res, "api_base", apiBase);
        if (res["ok"] !== true) {
          const h = hint(res, apiBase);
          if (h !== null) res["hint"] = h;
        }
        record(req, uid, "git.connector.test", {
          connector_id: id,
          ok: res["ok"] === true,
          status: Object.hasOwn(res, "status") ? res["status"] : null,
        });
        return res;
      }),
    ],
  };
}

export const module: CoreModule = {
  name: "git",
  routes: (ctx) => createGitFamily({ base: ctx.base }),
};
