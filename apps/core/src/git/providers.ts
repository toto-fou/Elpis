// SPDX-License-Identifier: MIT
/** apps/core/src/git/providers.ts — git providers (GitHub, GitLab, Bitbucket Cloud and Server, Gitea, generic): connection test, repositories an account applies to, pull request opening, compare URL, user name given to git, and the type of an unknown server. */
import { encodeUtf8Strict, trimEndChars } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { forgeApi, isLocalServer, pathCovers } from "@elpis/common/repo-url";
import type { RepoUrl } from "@elpis/common/repo-url";

import {
  bodyText,
  nextPage,
  pullRequestsOff,
  readApiReply,
  readCreatedPr,
  readItems,
  readOpenPrs,
  readRepos,
  readUser,
  readWorkspaces,
  refusalMessage,
} from "./provider-reply-schema";
import type { ApiReply, ForgeKind, PullRequest, RepoSummary } from "./provider-reply-schema";

/** Options of a call, in keyword order. */
export interface CallOptions {
  readonly method?: "POST";
  readonly body?: Dict;
  readonly headers: Record<string, string>;
}

/** Injected JSON client: `{ok, status, body, more?, error?}`, never throws. */
export type Http = (url: string, options: CallOptions) => Promise<Dict>;

/** What the API of a forge is called with. */
export interface ApiAccount {
  readonly apiBase: string;
  readonly token: string;
  readonly username: string;
}

/** Arguments of a pull request creation (owner = project key for Bitbucket Server). */
export interface PrRequest extends ApiAccount {
  readonly owner: string;
  readonly repo: string;
  readonly head: string;
  readonly base: string;
  readonly title: string;
  readonly body: string;
  readonly draft: boolean;
}

/** Arguments of a compare URL (`web`: address of the forge's pages). */
export interface Comparison {
  readonly web: string;
  readonly owner: string;
  readonly repo: string;
  readonly head: string;
  readonly base: string;
}

type Failure = { ok: false; error: string; error_code?: string; status?: number | null };
/** Result of the connection test: the name of the account (empty when the service does not tell it), or the failure of the call. */
type ConnectionResult = { ok: true; login: string } | Failure;
/** Result of the repository listing (`error` with a list: what it lacks). */
export type ListResult = { ok: true; repos: RepoSummary[]; error?: string } | (Failure & { repos: [] });
/** Result of a pull request creation: the pull request, or why none was opened (`body`: the text of the service's reply). */
export type PrResult =
  | { ok: true; pr_url: string | null; pr_number: number | null; draft: boolean; already_open?: true }
  | (Failure & { error_code: string; body?: string });

export interface Provider {
  readonly providerType: string;
  /** Test of an account limited to `scope`, as `listRepos` takes it. */
  testConnection(http: Http, account: ApiAccount, scope: string): Promise<ConnectionResult>;
  /** Whether a server has this API: 2 when it knows the credentials, 1 when it refuses them in its own terms, else 0. */
  recognizes(http: Http, account: ApiAccount): Promise<0 | 1 | 2>;
  /** Repositories of a scope: an organization or a repository as the forge names it, empty for all those of the account. */
  listRepos(http: Http, account: ApiAccount, scope: string): Promise<ListResult>;
  createPr(http: Http, d: PrRequest): Promise<PrResult>;
  compareUrl(c: Comparison): string;
}

/** What differs from one API to the other: addresses relative to the API, headers, fields. */
interface ForgeApi {
  readonly kind: ForgeKind;
  readonly headers: (token: string, username: string) => Record<string, string>;
  readonly me: string;
  /** Name of the account in the reply of `me`; `null` when it is not the one of this API. */
  readonly login: (body: unknown, username: string) => string | null;
  /** Lists of a scope, the next one tried when the forge refuses the first or does not know it; without a query, a repository alone. */
  readonly lists: (scope: string) => readonly string[];
  /** Address the pull requests are created at, query of the open ones of the head branch, body of a creation. */
  readonly pulls: (d: PrRequest) => { path: string; open: string; payload: Dict };
  readonly errorCode: string;
  readonly compareUrl: (c: Comparison) => string;
}

const PAGES_MAX = 10;
const NOT_ITS_API = "unexpected reply: not the API of this type of service";

/** `Basic base64("user:token")` in UTF-8 (a half pair throws). */
function basicAuthHeader(user: string, token: string): string {
  return "Basic " + encodeUtf8Strict(`${user}:${token}`).toString("base64");
}

/** Branch name in an address, its slashes kept. */
export const branchInUrl = (name: string): string => encodeURIComponent(name).replaceAll("%2F", "/");

/** Title of a pull request, with the mark that makes it a draft on the forges where a title does: each has its own. */
const titled = (mark: string, { draft, title }: PrRequest): string =>
  draft && !title.toLowerCase().startsWith(`${mark.toLowerCase()}:`) ? `${mark}: ${title}` : title;

/** Why a call gave nothing usable: the client's error text and what the service says of it, or a reply this API never makes. */
function failureOf(r: ApiReply): Failure {
  const error = r.error ?? (r.ok ? NOT_ITS_API : "auth_failed");
  const said = refusalMessage(r);
  return { ok: false, error: said ? `${error} (${said})` : error, status: r.status };
}

type Call = (path: string, payload?: Dict) => Promise<ApiReply>;

const opened = ({ url: pr_url, number: pr_number, draft }: PullRequest) =>
  ({ ok: true, pr_url, pr_number, draft }) as const;

/** Calls of an account to its API, with the headers of the forge. */
function caller(f: ForgeApi, http: Http, { apiBase, token, username }: ApiAccount): Call {
  const headers = f.headers(token, username);
  return async (path, body) =>
    readApiReply(
      await http(apiBase + path, { ...(body === undefined ? {} : { method: "POST", body }), headers }),
    );
}

/** Items of a list, page after page (`PAGES_MAX` at most); a page that fails fails the list. The next page is asked by its number: an address given by the forge is never followed. */
async function everyItem<T>(
  call: Call,
  path: string,
  read: (body: unknown) => T[] | null,
): Promise<T[] | ApiReply> {
  const items: T[] = [];
  let next: string | null = "";
  for (let n = 1; next !== null && n <= PAGES_MAX; n++) {
    const r = await call(path + next);
    const page = r.ok ? read(r.body) : null;
    if (page === null) return r;
    items.push(...page);
    next = nextPage(r, n + 1);
  }
  return items;
}

/** Provider of a forge that has an API. */
function provider(f: ForgeApi): Provider {
  return {
    providerType: f.kind,
    compareUrl: f.compareUrl,
    async testConnection(http, account, scope) {
      const r = await caller(f, http, account)(f.me);
      const login = r.ok ? f.login(r.body, account.username) : null;
      if (login !== null) return { ok: true, login };
      // A token limited to repositories cannot read the profile: their list tells whether it works.
      const works = r.status === 403 && (await this.listRepos(http, account, scope)).ok;
      return works ? { ok: true, login: account.username } : failureOf(r);
    },
    async recognizes(http, account) {
      const r = await caller(f, http, account)(f.me);
      if (r.ok) return f.login(r.body, account.username) === null ? 0 : 2;
      return (r.status === 401 || r.status === 403) && refusalMessage(r) ? 1 : 0;
    },
    async listRepos(http, account, scope) {
      const call = caller(f, http, account);
      let failure: Failure | null = null;
      for (const path of f.lists(scope)) {
        const repos = await everyItem(call, path, (body) => {
          if (path.includes("?")) return readRepos(f.kind, body);
          const alone = readRepos(f.kind, [body]);
          return alone?.length ? alone : null;
        });
        if (Array.isArray(repos)) {
          const own = repos.filter((r) =>
            pathCovers(scope.toLowerCase(), r.full_name?.toLowerCase() ?? null),
          );
          // After a refusal, a wider list without any of them is no answer.
          const narrow = path.includes(`/${encodeURIComponent(scope)}/`);
          if (own.length || failure === null || narrow) return { ok: true, repos: own };
          continue;
        }
        failure ??= failureOf(repos);
        if (repos.status !== 403 && repos.status !== 404) break;
      }
      return { ...(failure ?? { ok: false, error: NOT_ITS_API }), repos: [] };
    },
    async createPr(http, d) {
      const call = caller(f, http, d);
      const { path, open, payload } = f.pulls(d);
      const listed = await call(path + open);
      const existing = (listed.ok ? readOpenPrs(f.kind, listed.body) : []).find(
        ({ from, to }) => from?.branch === d.head && to?.branch === d.base && from.repo === to.repo,
      );
      if (existing) return { ...opened(existing), already_open: true };
      const r = await call(path, payload);
      const pr = r.ok ? readCreatedPr(f.kind, r.body) : null;
      if (pr) return opened(pr);
      return { ...failureOf(r), error_code: f.errorCode, body: bodyText(r) };
    },
  };
}

const github = provider({
  kind: "github",
  errorCode: "github_api_error",
  headers: (token) => ({ Authorization: `Bearer ${token}`, "X-GitHub-Api-Version": "2022-11-28" }),
  me: "/user",
  login: (body) => readUser(body).login,
  lists(scope) {
    const all = "/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member";
    if (scope.includes("/")) return [`/repos/${scope}`];
    // A user is no organization: theirs are among those of the account.
    return scope ? [`/orgs/${scope}/repos?per_page=100&sort=updated`, all] : [all];
  },
  pulls: ({ owner, repo, head, base, title, body, draft }) => ({
    path: `/repos/${owner}/${repo}/pulls`,
    open: `?head=${owner}:${branchInUrl(head)}&base=${branchInUrl(base)}&state=open`,
    payload: { title, body, head, base, draft },
  }),
  compareUrl: (c) => `${c.web}/${c.owner}/${c.repo}/compare/${c.base}...${c.head}?expand=1`,
});

const gitlab = provider({
  kind: "gitlab",
  errorCode: "gitlab_api_error",
  headers: (token) => ({ "PRIVATE-TOKEN": token }),
  me: "/user",
  login: (body) => readUser(body).username,
  lists(scope) {
    const how = "simple=true&per_page=100&order_by=last_activity_at";
    if (!scope) return [`/projects?membership=true&${how}`];
    const id = encodeURIComponent(scope);
    const group = `/groups/${id}/projects?include_subgroups=true&${how}`;
    return [group, scope.includes("/") ? `/projects/${id}` : `/users/${id}/projects?${how}`];
  },
  pulls: (d) => ({
    path: `/projects/${encodeURIComponent(`${d.owner}/${d.repo}`)}/merge_requests`,
    open: `?source_branch=${branchInUrl(d.head)}&target_branch=${branchInUrl(d.base)}&state=opened`,
    payload: {
      title: titled("Draft", d),
      description: d.body,
      source_branch: d.head,
      target_branch: d.base,
    },
  }),
  compareUrl: (c) => `${c.web}/${c.owner}/${c.repo}/-/compare/${c.base}...${c.head}`,
});

const GITEA: ForgeApi = {
  kind: "gitea",
  errorCode: "gitea_api_error",
  headers: (token, username) => ({
    Authorization: basicAuthHeader(username || token, username ? token : ""),
  }),
  me: "/user",
  login: (body) => readUser(body).login,
  lists(scope) {
    if (scope.includes("/")) return [`/repos/${scope}`];
    // The last one also holds the repositories shared with the account in an organization it is not in.
    const owned = scope ? [`/orgs/${scope}/repos`, `/users/${scope}/repos`] : [];
    return [...owned, "/user/repos"].map((path) => `${path}?limit=50`);
  },
  // The branch has just been pushed: its pull request is among the latest updated.
  pulls: (d) => ({
    path: `/repos/${d.owner}/${d.repo}/pulls`,
    open: "?state=open&sort=recentupdate&limit=50",
    payload: { title: titled("WIP", d), body: d.body, head: d.head, base: d.base },
  }),
  compareUrl: (c) => `${c.web}/${c.owner}/${c.repo}/compare/${c.base}...${c.head}`,
};

/** Gitea answers 404 for a repository it does not show as for one whose pull requests are disabled: the repository tells which. */
const gitea: Provider = {
  ...provider(GITEA),
  async createPr(http, d) {
    const r = await provider(GITEA).createPr(http, d);
    if (r.ok || r.status !== 404) return r;
    const repo = await caller(GITEA, http, d)(`/repos/${d.owner}/${d.repo}`);
    if (!repo.ok || !pullRequestsOff(repo.body)) return r;
    return {
      ok: false,
      error_code: "pull_requests_disabled",
      error:
        'Pull Requests are DISABLED on this Gitea repository. Enable them: repository → Settings → "Units" tab (or Advanced) → check "Pull Requests", then retry.',
      status: 404,
    };
  },
};

const BITBUCKET_CLOUD: ForgeApi = {
  kind: "bitbucket-cloud",
  errorCode: "bitbucket_api_error",
  headers: (token) => ({ Authorization: `Bearer ${token}` }),
  me: "/user",
  login: (body) => readUser(body).username || readUser(body).nickname,
  lists: (scope) => [
    scope.includes("/") ? `/repositories/${scope}` : `/repositories/${scope}?pagelen=100&sort=-updated_on`,
  ],
  pulls: ({ owner, repo, head, base, title, body, draft }) => ({
    path: `/repositories/${owner}/${repo}/pullrequests`,
    open: `?state=OPEN&q=${encodeURIComponent(`source.branch.name=${JSON.stringify(head)} AND destination.branch.name=${JSON.stringify(base)}`)}`,
    payload: {
      title,
      description: body,
      draft,
      source: { branch: { name: head } },
      destination: { branch: { name: base } },
    },
  }),
  compareUrl: (c) => `${c.web}/${c.owner}/${c.repo}/pull-requests/new?source=${c.head}&dest=${c.base}`,
};

/** Bitbucket Cloud lists the repositories of one workspace at a time: without a scope, those of each workspace of the account. */
const bitbucketCloud: Provider = {
  ...provider(BITBUCKET_CLOUD),
  async listRepos(http, account, scope) {
    const { listRepos } = provider(BITBUCKET_CLOUD);
    if (scope) return listRepos(http, account, scope);
    const call = caller(BITBUCKET_CLOUD, http, account);
    const names = await everyItem(call, "/user/workspaces?pagelen=100", readWorkspaces);
    if (!Array.isArray(names)) return { ...failureOf(names), repos: [] };
    const lists = await Promise.all(names.map((n) => listRepos(http, account, n)));
    const refused = lists.flatMap((l, i) => (l.ok ? [] : [{ ...l, error: `${names[i]}: ${l.error}` }]));
    if (refused[0] && refused.length === lists.length) return refused[0];
    const error = refused.map((l) => l.error).join("; ");
    return { ok: true, repos: lists.flatMap((l) => l.repos), ...(error ? { error } : {}) };
  },
};

const bitbucketServer = provider({
  kind: "bitbucket-server",
  errorCode: "bitbucket_server_api_error",
  headers: (token) => ({ Authorization: `Bearer ${token}` }),
  me: "/projects?limit=1",
  login: (body, username) => (readItems(body, "projects") === null ? null : username),
  lists(scope) {
    const [key = "", slug = ""] = scope.split("/");
    if (slug) return [`/projects/${key}/repos/${slug}`];
    return [`${key && `/projects/${key}`}/repos?limit=100`];
  },
  pulls: ({ owner, repo, head, base, title, body, draft }) => ({
    path: `/projects/${owner}/repos/${repo}/pull-requests`,
    open: `?state=OPEN&direction=OUTGOING&at=refs/heads/${branchInUrl(head)}`,
    payload: {
      title,
      description: body,
      // Only its recent versions know drafts.
      ...(draft ? { draft } : {}),
      fromRef: { id: `refs/heads/${head}` },
      toRef: { id: `refs/heads/${base}` },
    },
  }),
  compareUrl: (c) =>
    `${c.web}/projects/${c.owner}/repos/${c.repo}/compare/commits?sourceBranch=refs/heads/${c.head}&targetBranch=refs/heads/${c.base}`,
});

const generic: Provider = {
  providerType: "generic",
  testConnection: () => Promise.resolve({ ok: false, error: "no_api" }),
  recognizes: () => Promise.resolve(0),
  listRepos: () => Promise.resolve({ ok: false, error: "no_api", repos: [] }),
  createPr: () => Promise.resolve({ ok: false, error_code: "no_api", error: "no_api" }),
  compareUrl: () => "",
};

const PROVIDERS: readonly Provider[] = [github, gitlab, bitbucketCloud, bitbucketServer, gitea, generic];
export const PROVIDER_TYPES: readonly string[] = PROVIDERS.map((f) => f.providerType);

/** Provider of the type (case-insensitive), generic by default. */
export function getProvider(providerType: string | null | undefined): Provider {
  return PROVIDERS.find((f) => f.providerType === (providerType || "").toLowerCase()) ?? generic;
}

/** Type of an unknown server: the only forge whose API knows the credentials, else the only one whose API refuses them (a token limited to repositories cannot read the profile); `generic` without one. */
export async function forgeBehind(
  http: Http,
  server: Pick<RepoUrl, "scheme" | "host">,
  token: string,
  username: string,
): Promise<string> {
  const candidates = [gitlab, gitea, github, bitbucketServer];
  const answers = await Promise.all(
    candidates.map((f) => f.recognizes(http, { apiBase: forgeApi(f.providerType, server), token, username })),
  );
  const best = Math.max(1, ...answers);
  const [found, other] = candidates.filter((_, i) => answers[i] === best);
  return found && !other ? found.providerType : "generic";
}

/** API an account of this type calls: the address given, else the usual one of its server (over http for a Gitea at a local address, not for a name without a dot). */
export function apiBaseOf(type: string, host: string, given = ""): string {
  const local = isLocalServer(host) && /[.[]|^localhost(?::|$)/iu.test(host);
  const scheme = type === "gitea" && local ? "http" : "https";
  return given ? trimEndChars(given, "/") : forgeApi(type, { scheme, host });
}

/** Folder of its server a forge is installed in, as the address of its API tells it (`gitlab` for `https://corp/gitlab/api/v4`); empty at the root. */
export function forgeFolder(type: string, apiBase: string): string {
  const usual = forgeApi(type, { scheme: "https", host: "h" });
  if (!usual || !URL.canParse(apiBase)) return "";
  const [end, path] = [new URL(usual).pathname, new URL(apiBase).pathname];
  return path.endsWith(end) ? path.slice(1, -end.length) : "";
}

/** Path of a repository or an organization as its forge names it: without the folder of the forge, nor the `scm/` of the addresses of Bitbucket Server. */
export function pathOnForge(type: string, apiBase: string, path: string): string {
  const prefixes = [forgeFolder(type, apiBase), type === "bitbucket-server" ? "scm" : ""].filter(Boolean);
  return prefixes.reduce(
    (p, x) => (`${p}/`.toLowerCase().startsWith(`${x}/`.toLowerCase()) ? p.slice(x.length + 1) : p),
    path,
  );
}

/** User name git gives with the token of an account: Bitbucket has one for its tokens, the other services ignore it or take the one of the account. */
export function gitUser(type: string, username: string): string {
  if (type === "bitbucket-cloud") return "x-token-auth";
  return username || (type === "bitbucket-server" ? "x-token-auth" : "");
}
