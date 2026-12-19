// SPDX-License-Identifier: MIT
/** apps/core/src/git/providers.ts — git providers (GitHub, GitLab, Bitbucket Cloud and Server, Gitea, generic): API address, connection test, accessible repositories, pull request opening and compare URL. */
import { adresseIpOuNul, encodeUtf8Strict, estGlobaleIp, trimEndChars } from "@elpis/common";
import type { Dict } from "@elpis/common";

import {
  bodyText,
  readApiReply,
  readBitbucketCloudRepos,
  readBitbucketServerRepos,
  readCreatedPr,
  readGithubRepos,
  readGitlabRepos,
  readOpenPrs,
  readUser,
} from "./provider-reply-schema";
import type { ApiReply, PrKind, PullRequest, RepoSummary } from "./provider-reply-schema";

/** Options of a call, in keyword order. */
export interface CallOptions {
  readonly method?: "POST";
  readonly body?: Dict;
  readonly headers: Record<string, string>;
}

/** Injected JSON client: `{ok, status, body, error?}`, never throws. */
export type Http = (url: string, options: CallOptions) => Promise<Dict>;

/** Arguments of a pull request creation (owner = project key for Bitbucket Server). */
export interface PrRequest {
  readonly apiBase: string;
  readonly token: string;
  readonly username: string;
  readonly owner: string;
  readonly repo: string;
  readonly head: string;
  readonly base: string;
  readonly title: string;
  readonly body: string;
  readonly draft: boolean;
}

/** Arguments of a compare URL. */
export interface Comparison {
  readonly host: string;
  readonly owner: string;
  readonly repo: string;
  readonly head: string;
  readonly base: string;
}

/** Result of the connection test: the account's login, or the failure of the call. */
type ConnectionResult =
  { ok: true; login: string | null } | { ok: false; error: string; status?: number | null };

/** Result of the repository listing. */
type ListResult =
  | { ok: true; repos: RepoSummary[] }
  | { ok: false; error: string; status: number | null; repos: [] }
  | { ok: false; error_code: string; error: string; repos: [] };

/** Result of a pull request creation: the pull request, or why none was opened (`body`: the text of the service's reply). */
export type PrResult =
  | { ok: true; pr_url: string | null; pr_number: number | null; already_open?: true }
  | { ok: false; error_code: string; error: string; status?: number | null; body?: string };

export interface Provider {
  readonly providerType: string;
  apiBase(host: string, override?: string): string;
  testConnection(http: Http, apiBase: string, token: string, username: string): Promise<ConnectionResult>;
  listRepos(http: Http, apiBase: string, token: string, username: string): Promise<ListResult>;
  createPr(http: Http, d: PrRequest): Promise<PrResult>;
  compareUrl(c: Comparison): string;
}

const INTERNAL_SUFFIXES = [".local", ".internal", ".lan", ".home", ".corp", ".intranet"];

/** `Basic base64("user:token")` in UTF-8 (a half pair throws). */
function basicAuthHeader(user: string, token: string): string {
  return "Basic " + encodeUtf8Strict(`${user}:${token}`).toString("base64");
}

function withoutTrailingSlash(s: string): string {
  return trimEndChars(s, "/");
}

/** Gitea host: non-global IP, `localhost` or internal suffix, port and IPv6 brackets removed. */
export function hostIsPrivate(host: string): boolean {
  const hp = (host || "").trim();
  let h: string;
  if (hp.startsWith("[")) h = hp.includes("]") ? hp.slice(1, hp.indexOf("]")) : hp.slice(1);
  else h = hp.split(":")[0] ?? "";
  h = h.trim().toLowerCase();
  if (!h) return false;
  const ip = adresseIpOuNul(h);
  if (ip !== null) return !estGlobaleIp(ip);
  return h === "localhost" || INTERNAL_SUFFIXES.some((s) => h.endsWith(s));
}

/** The connection test failed: the client's error text (or `auth_failed`) and the HTTP status. */
function connectionFailure(r: ApiReply): ConnectionResult {
  return { ok: false, error: r.error ?? "auth_failed", status: r.status };
}

/** The listing failed: as `connectionFailure`, with an empty list. */
function listFailure(r: ApiReply): ListResult {
  return { ok: false, error: r.error ?? "auth_failed", status: r.status, repos: [] };
}

/** A pull request call failed: the raw reply summarised (`error` defaults to `unknown`, `body` is the text the service sent). */
function apiFailure(errorCode: string, r: ApiReply): PrResult {
  return {
    ok: false,
    error_code: errorCode,
    error: r.error ?? "unknown",
    status: r.status,
    body: bodyText(r),
  };
}

/** The pull request a creation reply carries (`null` when the call failed or the body is not an object). */
function createdPr(kind: PrKind, r: ApiReply): PullRequest | null {
  return r.ok ? readCreatedPr(kind, r.body) : null;
}

/** An already open pull request that `accept` takes, from the first listing reply. */
function alreadyOpen(
  kind: PrKind,
  r: ApiReply,
  accept: (pr: PullRequest) => boolean = () => true,
): PullRequest | undefined {
  return r.ok ? readOpenPrs(kind, r.body).find(accept) : undefined;
}

function openResult(pr: PullRequest): PrResult {
  return { ok: true, pr_url: pr.url, pr_number: pr.number, already_open: true };
}

function createdResult(pr: PullRequest): PrResult {
  return { ok: true, pr_url: pr.url, pr_number: pr.number };
}

async function listGithubRepos(
  http: Http,
  url: string,
  headers: Record<string, string>,
): Promise<ListResult> {
  const r = readApiReply(await http(url, { headers }));
  const repos = r.ok ? readGithubRepos(r.body) : null;
  return repos === null ? listFailure(r) : { ok: true, repos };
}

const github: Provider = {
  providerType: "github",
  apiBase(host, override = "") {
    if (override) return withoutTrailingSlash(override);
    return (host || "github.com").toLowerCase() === "github.com"
      ? "https://api.github.com"
      : `https://${host}/api/v3`;
  },
  async testConnection(http, apiBase, token) {
    const r = readApiReply(await http(`${apiBase}/user`, { headers: githubHeaders(token) }));
    const user = r.ok ? readUser(r.body) : null;
    return user === null ? connectionFailure(r) : { ok: true, login: user.login };
  },
  listRepos(http, apiBase, token) {
    return listGithubRepos(
      http,
      `${apiBase}/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member`,
      githubHeaders(token),
    );
  },
  async createPr(http, d) {
    const hdr = githubHeaders(d.token);
    const r1 = readApiReply(
      await http(
        `${d.apiBase}/repos/${d.owner}/${d.repo}/pulls?head=${d.owner}:${d.head}&base=${d.base}&state=open`,
        { headers: hdr },
      ),
    );
    const open = alreadyOpen("github", r1);
    if (open) return openResult(open);
    const payload = { title: d.title, body: d.body, head: d.head, base: d.base, draft: d.draft };
    const r2 = readApiReply(
      await http(`${d.apiBase}/repos/${d.owner}/${d.repo}/pulls`, {
        method: "POST",
        body: payload,
        headers: hdr,
      }),
    );
    const pr = createdPr("github", r2);
    return pr ? createdResult(pr) : apiFailure("github_api_error", r2);
  },
  compareUrl: (c) => `https://${c.host}/${c.owner}/${c.repo}/compare/${c.base}...${c.head}?expand=1`,
};

function githubHeaders(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}`, "X-GitHub-Api-Version": "2022-11-28" };
}

const gitlab: Provider = {
  providerType: "gitlab",
  apiBase(host, override = "") {
    return override ? withoutTrailingSlash(override) : `https://${host}/api/v4`;
  },
  async testConnection(http, apiBase, token) {
    const r = readApiReply(await http(`${apiBase}/user`, { headers: { "PRIVATE-TOKEN": token } }));
    const user = r.ok ? readUser(r.body) : null;
    return user === null ? connectionFailure(r) : { ok: true, login: user.username };
  },
  async listRepos(http, apiBase, token) {
    const r = readApiReply(
      await http(`${apiBase}/projects?membership=true&simple=true&per_page=100&order_by=last_activity_at`, {
        headers: { "PRIVATE-TOKEN": token },
      }),
    );
    const repos = r.ok ? readGitlabRepos(r.body) : null;
    return repos === null ? listFailure(r) : { ok: true, repos };
  },
  async createPr(http, d) {
    const hdr = { "PRIVATE-TOKEN": d.token };
    const project = encodeURIComponent(`${d.owner}/${d.repo}`);
    const r1 = readApiReply(
      await http(
        `${d.apiBase}/projects/${project}/merge_requests?source_branch=${d.head}&target_branch=${d.base}&state=opened`,
        { headers: hdr },
      ),
    );
    const open = alreadyOpen("gitlab", r1);
    if (open) return openResult(open);
    const alreadyDraft = /^(?:draft:|wip:)/u.test(d.title.toLowerCase());
    const payload = {
      title: d.draft && !alreadyDraft ? `Draft: ${d.title}` : d.title,
      description: d.body,
      source_branch: d.head,
      target_branch: d.base,
    };
    const r2 = readApiReply(
      await http(`${d.apiBase}/projects/${project}/merge_requests`, {
        method: "POST",
        body: payload,
        headers: hdr,
      }),
    );
    const mr = createdPr("gitlab", r2);
    return mr ? createdResult(mr) : apiFailure("gitlab_api_error", r2);
  },
  compareUrl: (c) => `https://${c.host}/${c.owner}/${c.repo}/-/compare/${c.base}...${c.head}`,
};

/** Gitea answers 404 on `/pulls` when the repository's "Pull Requests" unit is disabled. */
function pullRequestsDisabled(): PrResult {
  return {
    ok: false,
    error_code: "pull_requests_disabled",
    error:
      'Pull Requests are DISABLED on this Gitea repository. Enable them: repository → Settings → "Units" tab (or Advanced) → check "Pull Requests", then retry.',
    status: 404,
  };
}

function giteaHeaders(username: string, token: string): Record<string, string> {
  return { Authorization: basicAuthHeader(username || token, username ? token : "") };
}

const gitea: Provider = {
  providerType: "gitea",
  apiBase(host, override = "") {
    if (override) return withoutTrailingSlash(override);
    return `${hostIsPrivate(host) ? "http" : "https"}://${host}/api/v1`;
  },
  async testConnection(http, apiBase, token, username) {
    const r = readApiReply(await http(`${apiBase}/user`, { headers: giteaHeaders(username, token) }));
    const user = r.ok ? readUser(r.body) : null;
    return user === null ? connectionFailure(r) : { ok: true, login: user.login };
  },
  listRepos(http, apiBase, token, username) {
    return listGithubRepos(http, `${apiBase}/user/repos?limit=50`, giteaHeaders(username, token));
  },
  async createPr(http, d) {
    const hdr = giteaHeaders(d.username, d.token);
    const r1 = readApiReply(
      await http(`${d.apiBase}/repos/${d.owner}/${d.repo}/pulls?state=open`, { headers: hdr }),
    );
    if (r1.status === 404) return pullRequestsDisabled();
    const open = alreadyOpen("gitea", r1, (pr) => pr.from === d.head && pr.to === d.base);
    if (open) return openResult(open);
    const payload = { title: d.title, body: d.body, head: d.head, base: d.base };
    const r2 = readApiReply(
      await http(`${d.apiBase}/repos/${d.owner}/${d.repo}/pulls`, {
        method: "POST",
        body: payload,
        headers: hdr,
      }),
    );
    const pr = createdPr("gitea", r2);
    if (pr) return createdResult(pr);
    if (r2.status === 404) return pullRequestsDisabled();
    return apiFailure("gitea_api_error", r2);
  },
  compareUrl: (c) => `https://${c.host}/${c.owner}/${c.repo}/compare/${c.base}...${c.head}`,
};

function bitbucketHeaders(username: string, token: string): Record<string, string> {
  return { Authorization: basicAuthHeader(username || "x-token-auth", token) };
}

const bitbucketCloud: Provider = {
  providerType: "bitbucket-cloud",
  apiBase(_host, override = "") {
    return override ? withoutTrailingSlash(override) : "https://api.bitbucket.org/2.0";
  },
  async testConnection(http, apiBase, token, username) {
    const r = readApiReply(await http(`${apiBase}/user`, { headers: bitbucketHeaders(username, token) }));
    const user = r.ok ? readUser(r.body) : null;
    return user === null ? connectionFailure(r) : { ok: true, login: user.username || user.nickname };
  },
  async listRepos(http, apiBase, token, username) {
    const r = readApiReply(
      await http(`${apiBase}/repositories?role=member&pagelen=100&sort=-updated_on`, {
        headers: bitbucketHeaders(username, token),
      }),
    );
    const repos = r.ok ? readBitbucketCloudRepos(r.body) : null;
    return repos === null ? listFailure(r) : { ok: true, repos };
  },
  async createPr(http, d) {
    const hdr = bitbucketHeaders(d.username, d.token);
    const r1 = readApiReply(
      await http(`${d.apiBase}/repositories/${d.owner}/${d.repo}/pullrequests?state=OPEN`, {
        headers: hdr,
      }),
    );
    const open = alreadyOpen("bitbucket-cloud", r1, (pr) => pr.from === d.head && pr.to === d.base);
    if (open) return openResult(open);
    const payload = {
      title: d.title,
      description: d.body,
      source: { branch: { name: d.head } },
      destination: { branch: { name: d.base } },
    };
    const r2 = readApiReply(
      await http(`${d.apiBase}/repositories/${d.owner}/${d.repo}/pullrequests`, {
        method: "POST",
        body: payload,
        headers: hdr,
      }),
    );
    const pr = createdPr("bitbucket-cloud", r2);
    return pr ? createdResult(pr) : apiFailure("bitbucket_api_error", r2);
  },
  compareUrl: (c) =>
    `https://${c.host}/${c.owner}/${c.repo}/pull-requests/new?source=${c.head}&dest=${c.base}`,
};

const bitbucketServer: Provider = {
  providerType: "bitbucket-server",
  apiBase(host, override = "") {
    return override ? withoutTrailingSlash(override) : `https://${host}/rest/api/1.0`;
  },
  async testConnection(http, apiBase, token, username) {
    const r = readApiReply(
      await http(`${apiBase}/projects?limit=1`, { headers: { Authorization: `Bearer ${token}` } }),
    );
    return r.ok ? { ok: true, login: username || null } : connectionFailure(r);
  },
  async listRepos(http, apiBase, token) {
    const r = readApiReply(
      await http(`${apiBase}/repos?limit=100`, { headers: { Authorization: `Bearer ${token}` } }),
    );
    const repos = r.ok ? readBitbucketServerRepos(r.body) : null;
    return repos === null ? listFailure(r) : { ok: true, repos };
  },
  async createPr(http, d) {
    const hdr = { Authorization: `Bearer ${d.token}` };
    const list = readApiReply(
      await http(
        `${d.apiBase}/projects/${d.owner}/repos/${d.repo}/pull-requests?state=OPEN&direction=OUTGOING`,
        { headers: hdr },
      ),
    );
    const open = alreadyOpen("bitbucket-server", list, (pr) => pr.from === d.head && pr.to === d.base);
    if (open) return openResult(open);
    const payload = {
      title: d.title,
      description: d.body,
      fromRef: { id: `refs/heads/${d.head}` },
      toRef: { id: `refs/heads/${d.base}` },
    };
    const r2 = readApiReply(
      await http(`${d.apiBase}/projects/${d.owner}/repos/${d.repo}/pull-requests`, {
        method: "POST",
        body: payload,
        headers: hdr,
      }),
    );
    const pr = createdPr("bitbucket-server", r2);
    return pr ? createdResult(pr) : apiFailure("bitbucket_server_api_error", r2);
  },
  compareUrl: (c) =>
    `https://${c.host}/projects/${c.owner}/repos/${c.repo}/compare/commits?sourceBranch=refs/heads/${c.head}&targetBranch=refs/heads/${c.base}`,
};

const generic: Provider = {
  providerType: "generic",
  apiBase(_host, override = "") {
    return override ? withoutTrailingSlash(override) : "";
  },
  testConnection() {
    return Promise.resolve({ ok: false, error: "no_api" });
  },
  listRepos() {
    return Promise.resolve({
      ok: false,
      error_code: "no_api",
      error: "provider has no listing API",
      repos: [],
    });
  },
  createPr() {
    return Promise.resolve({
      ok: false,
      error_code: "no_api",
      error: "provider has no PR API (manual opening required)",
    });
  },
  compareUrl: () => "",
};

const PROVIDERS: readonly Provider[] = [github, gitlab, bitbucketCloud, bitbucketServer, gitea, generic];
const REGISTRY: ReadonlyMap<string, Provider> = new Map(PROVIDERS.map((f) => [f.providerType, f]));
const DETECTED_TO_COMPARISON: ReadonlyMap<string, string> = new Map([
  ["github", "github"],
  ["gitlab", "gitlab"],
  ["bitbucket", "bitbucket-cloud"],
]);

/** Provider of the type (case-insensitive), generic by default. */
export function getProvider(providerType: string | null | undefined): Provider {
  return REGISTRY.get((providerType || "").toLowerCase()) ?? generic;
}

export function providerTypes(): string[] {
  return PROVIDERS.map((f) => f.providerType);
}

/** Fallback web URL (no token); the connector's type takes precedence over the detected host; `""` when none applies. */
export function compareUrlFor(detected: string, c: Comparison, providerType = ""): string {
  const key = (providerType || "").toLowerCase();
  let f = key ? REGISTRY.get(key) : undefined;
  if (f === undefined) {
    const type = DETECTED_TO_COMPARISON.get((detected || "").toLowerCase());
    f = type ? REGISTRY.get(type) : undefined;
  }
  return f === undefined ? "" : f.compareUrl(c);
}
