// SPDX-License-Identifier: MIT
/** apps/core/src/git/fournisseurs.ts — fournisseurs git (GitHub, GitLab, Bitbucket Cloud et Server, Gitea, générique) : adresse d'API, test de connexion, dépôts accessibles, ouverture de PR et URL de comparaison (shared_infra/git/providers/). */
import { adresseIpOuNul, encoderUtf8Py, estGlobaleIp, quotePy, trimEndChars } from "@elpis/common";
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

/** Options d'un appel (`http_json(url, method=…, body=…, headers=…)`), dans l'ordre des mots-clés du Python. */
export interface OptionsAppel {
  readonly method?: "POST";
  readonly body?: Dict;
  readonly headers: Record<string, string>;
}

/** Client JSON injecté (`http_json`) : `{ok, status, body, error?}`, ne lève jamais. */
export type Http = (url: string, options: OptionsAppel) => Promise<Dict>;

/** Arguments de `create_pr` (owner = clé de projet pour Bitbucket Server). */
export interface DemandePr {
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

/** Arguments de `compare_url`. */
export interface Comparaison {
  readonly host: string;
  readonly owner: string;
  readonly repo: string;
  readonly head: string;
  readonly base: string;
}

/** Result of the connection test: the account's login, or the failure of the call. */
export type ConnectionResult =
  { ok: true; login: string | null } | { ok: false; error: string; status?: number | null };

/** Result of the repository listing. */
export type ListResult =
  | { ok: true; repos: RepoSummary[] }
  | { ok: false; error: string; status: number | null; repos: [] }
  | { ok: false; error_code: string; error: string; repos: [] };

/** Result of a pull request creation: the pull request, or why none was opened (`body`: the text of the service's reply). */
export type PrResult =
  | { ok: true; pr_url: string | null; pr_number: number | null; already_open?: true }
  | { ok: false; error_code: string; error: string; status?: number | null; body?: string };

export interface Fournisseur {
  readonly providerType: string;
  apiBase(host: string, override?: string): string;
  testConnection(http: Http, apiBase: string, token: string, username: string): Promise<ConnectionResult>;
  listRepos(http: Http, apiBase: string, token: string, username: string): Promise<ListResult>;
  createPr(http: Http, d: DemandePr): Promise<PrResult>;
  compareUrl(c: Comparaison): string;
}

const SUFFIXES_INTERNES = [".local", ".internal", ".lan", ".home", ".corp", ".intranet"];

/** `basic_auth_header` : `Basic base64("user:jeton")` en UTF-8 (une demi-paire lève). */
export function basicAuthHeader(user: string, token: string): string {
  return "Basic " + encoderUtf8Py(`${user}:${token}`).toString("base64");
}

function sansBarreFinale(s: string): string {
  return trimEndChars(s, "/");
}

/** `_host_is_private` (Gitea) : IP non globale, `localhost` ou suffixe interne, port et crochets IPv6 retirés. */
export function hostIsPrivate(host: string): boolean {
  const hp = (host || "").trim();
  let h: string;
  if (hp.startsWith("[")) h = hp.includes("]") ? hp.slice(1, hp.indexOf("]")) : hp.slice(1);
  else h = hp.split(":")[0] ?? "";
  h = h.trim().toLowerCase();
  if (!h) return false;
  const ip = adresseIpOuNul(h);
  if (ip !== null) return !estGlobaleIp(ip);
  return h === "localhost" || SUFFIXES_INTERNES.some((s) => h.endsWith(s));
}

/** The connection test failed: the client's error text (or `auth_failed`) and the HTTP status. */
function echec(r: ApiReply): ConnectionResult {
  return { ok: false, error: r.error ?? "auth_failed", status: r.status };
}

/** The listing failed: as `echec`, with an empty list. */
function listFailure(r: ApiReply): ListResult {
  return { ok: false, error: r.error ?? "auth_failed", status: r.status, repos: [] };
}

/** A pull request call failed: the raw reply summarised (`error` defaults to `unknown`, `body` is the text the service sent). */
function erreurApi(codeErreur: string, r: ApiReply): PrResult {
  return {
    ok: false,
    error_code: codeErreur,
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

async function listeGithub(http: Http, url: string, entetes: Record<string, string>): Promise<ListResult> {
  const r = readApiReply(await http(url, { headers: entetes }));
  const repos = r.ok ? readGithubRepos(r.body) : null;
  return repos === null ? listFailure(r) : { ok: true, repos };
}

const github: Fournisseur = {
  providerType: "github",
  apiBase(host, override = "") {
    if (override) return sansBarreFinale(override);
    return (host || "github.com").toLowerCase() === "github.com"
      ? "https://api.github.com"
      : `https://${host}/api/v3`;
  },
  async testConnection(http, apiBase, token) {
    const r = readApiReply(await http(`${apiBase}/user`, { headers: entetesGithub(token) }));
    const user = r.ok ? readUser(r.body) : null;
    return user === null ? echec(r) : { ok: true, login: user.login };
  },
  listRepos(http, apiBase, token) {
    return listeGithub(
      http,
      `${apiBase}/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member`,
      entetesGithub(token),
    );
  },
  async createPr(http, d) {
    const hdr = entetesGithub(d.token);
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
    return pr ? createdResult(pr) : erreurApi("github_api_error", r2);
  },
  compareUrl: (c) => `https://${c.host}/${c.owner}/${c.repo}/compare/${c.base}...${c.head}?expand=1`,
};

function entetesGithub(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}`, "X-GitHub-Api-Version": "2022-11-28" };
}

const gitlab: Fournisseur = {
  providerType: "gitlab",
  apiBase(host, override = "") {
    return override ? sansBarreFinale(override) : `https://${host}/api/v4`;
  },
  async testConnection(http, apiBase, token) {
    const r = readApiReply(await http(`${apiBase}/user`, { headers: { "PRIVATE-TOKEN": token } }));
    const user = r.ok ? readUser(r.body) : null;
    return user === null ? echec(r) : { ok: true, login: user.username };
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
    const projet = quotePy(`${d.owner}/${d.repo}`, "");
    const r1 = readApiReply(
      await http(
        `${d.apiBase}/projects/${projet}/merge_requests?source_branch=${d.head}&target_branch=${d.base}&state=opened`,
        { headers: hdr },
      ),
    );
    const open = alreadyOpen("gitlab", r1);
    if (open) return openResult(open);
    const brouillon = /^(?:draft:|wip:)/u.test(d.title.toLowerCase());
    const payload = {
      title: d.draft && !brouillon ? `Draft: ${d.title}` : d.title,
      description: d.body,
      source_branch: d.head,
      target_branch: d.base,
    };
    const r2 = readApiReply(
      await http(`${d.apiBase}/projects/${projet}/merge_requests`, {
        method: "POST",
        body: payload,
        headers: hdr,
      }),
    );
    const mr = createdPr("gitlab", r2);
    return mr ? createdResult(mr) : erreurApi("gitlab_api_error", r2);
  },
  compareUrl: (c) => `https://${c.host}/${c.owner}/${c.repo}/-/compare/${c.base}...${c.head}`,
};

/** `_PR_DISABLED` : Gitea répond 404 sur `/pulls` quand l'unité « Pull Requests » du dépôt est désactivée. */
function prDesactivees(): PrResult {
  return {
    ok: false,
    error_code: "pull_requests_disabled",
    error:
      'Pull Requests are DISABLED on this Gitea repository. Enable them: repository → Settings → "Units" tab (or Advanced) → check "Pull Requests", then retry.',
    status: 404,
  };
}

function entetesGitea(username: string, token: string): Record<string, string> {
  return { Authorization: basicAuthHeader(username || token, username ? token : "") };
}

const gitea: Fournisseur = {
  providerType: "gitea",
  apiBase(host, override = "") {
    if (override) return sansBarreFinale(override);
    return `${hostIsPrivate(host) ? "http" : "https"}://${host}/api/v1`;
  },
  async testConnection(http, apiBase, token, username) {
    const r = readApiReply(await http(`${apiBase}/user`, { headers: entetesGitea(username, token) }));
    const user = r.ok ? readUser(r.body) : null;
    return user === null ? echec(r) : { ok: true, login: user.login };
  },
  listRepos(http, apiBase, token, username) {
    return listeGithub(http, `${apiBase}/user/repos?limit=50`, entetesGitea(username, token));
  },
  async createPr(http, d) {
    const hdr = entetesGitea(d.username, d.token);
    const r1 = readApiReply(
      await http(`${d.apiBase}/repos/${d.owner}/${d.repo}/pulls?state=open`, { headers: hdr }),
    );
    if (r1.status === 404) return prDesactivees();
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
    if (r2.status === 404) return prDesactivees();
    return erreurApi("gitea_api_error", r2);
  },
  compareUrl: (c) => `https://${c.host}/${c.owner}/${c.repo}/compare/${c.base}...${c.head}`,
};

function entetesBitbucket(username: string, token: string): Record<string, string> {
  return { Authorization: basicAuthHeader(username || "x-token-auth", token) };
}

const bitbucketCloud: Fournisseur = {
  providerType: "bitbucket-cloud",
  apiBase(_host, override = "") {
    return override ? sansBarreFinale(override) : "https://api.bitbucket.org/2.0";
  },
  async testConnection(http, apiBase, token, username) {
    const r = readApiReply(await http(`${apiBase}/user`, { headers: entetesBitbucket(username, token) }));
    const user = r.ok ? readUser(r.body) : null;
    return user === null ? echec(r) : { ok: true, login: user.username || user.nickname };
  },
  async listRepos(http, apiBase, token, username) {
    const r = readApiReply(
      await http(`${apiBase}/repositories?role=member&pagelen=100&sort=-updated_on`, {
        headers: entetesBitbucket(username, token),
      }),
    );
    const repos = r.ok ? readBitbucketCloudRepos(r.body) : null;
    return repos === null ? listFailure(r) : { ok: true, repos };
  },
  async createPr(http, d) {
    const hdr = entetesBitbucket(d.username, d.token);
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
    return pr ? createdResult(pr) : erreurApi("bitbucket_api_error", r2);
  },
  compareUrl: (c) =>
    `https://${c.host}/${c.owner}/${c.repo}/pull-requests/new?source=${c.head}&dest=${c.base}`,
};

const bitbucketServer: Fournisseur = {
  providerType: "bitbucket-server",
  apiBase(host, override = "") {
    return override ? sansBarreFinale(override) : `https://${host}/rest/api/1.0`;
  },
  async testConnection(http, apiBase, token, username) {
    const r = readApiReply(
      await http(`${apiBase}/projects?limit=1`, { headers: { Authorization: `Bearer ${token}` } }),
    );
    return r.ok ? { ok: true, login: username || null } : echec(r);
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
    const liste = readApiReply(
      await http(
        `${d.apiBase}/projects/${d.owner}/repos/${d.repo}/pull-requests?state=OPEN&direction=OUTGOING`,
        { headers: hdr },
      ),
    );
    const open = alreadyOpen("bitbucket-server", liste, (pr) => pr.from === d.head && pr.to === d.base);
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
    return pr ? createdResult(pr) : erreurApi("bitbucket_server_api_error", r2);
  },
  compareUrl: (c) =>
    `https://${c.host}/projects/${c.owner}/repos/${c.repo}/compare/commits?sourceBranch=refs/heads/${c.head}&targetBranch=refs/heads/${c.base}`,
};

const generique: Fournisseur = {
  providerType: "generic",
  apiBase(_host, override = "") {
    return override ? sansBarreFinale(override) : "";
  },
  testConnection() {
    return Promise.resolve({ ok: false, error: "no_api" });
  },
  listRepos() {
    return Promise.resolve({
      ok: false,
      error_code: "no_api",
      error: "provider sans API de listing",
      repos: [],
    });
  },
  createPr() {
    return Promise.resolve({
      ok: false,
      error_code: "no_api",
      error: "provider sans API de PR (ouverture manuelle requise)",
    });
  },
  compareUrl: () => "",
};

const FOURNISSEURS: readonly Fournisseur[] = [
  github,
  gitlab,
  bitbucketCloud,
  bitbucketServer,
  gitea,
  generique,
];
const REGISTRE: ReadonlyMap<string, Fournisseur> = new Map(FOURNISSEURS.map((f) => [f.providerType, f]));
const DETECTE_VERS_COMPARAISON: ReadonlyMap<string, string> = new Map([
  ["github", "github"],
  ["gitlab", "gitlab"],
  ["bitbucket", "bitbucket-cloud"],
]);

/** `get_provider` : fournisseur du type (insensible à la casse), générique à défaut. */
export function getProvider(providerType: string | null | undefined): Fournisseur {
  return REGISTRE.get((providerType || "").toLowerCase()) ?? generique;
}

export function providerTypes(): string[] {
  return FOURNISSEURS.map((f) => f.providerType);
}

/** `compare_url_for` : URL web de repli (sans jeton) ; le type du connecteur prime sur l'hébergeur détecté ; `""` si aucun ne s'applique. */
export function compareUrlFor(detecte: string, c: Comparaison, providerType = ""): string {
  const cle = (providerType || "").toLowerCase();
  let f = cle ? REGISTRE.get(cle) : undefined;
  if (f === undefined) {
    const type = DETECTE_VERS_COMPARAISON.get((detecte || "").toLowerCase());
    f = type ? REGISTRE.get(type) : undefined;
  }
  return f === undefined ? "" : f.compareUrl(c);
}
