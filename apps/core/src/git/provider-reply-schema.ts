// SPDX-License-Identifier: MIT
/** apps/core/src/git/provider-reply-schema.ts — what the git provider adapters read of the replies of hosting services (MESSAGE with RELAYED content). The envelope our client builds and the fields that decide something are typed; a field of the wrong type reads as absent with one throttled trace naming its path; lists are read item by item and an unreadable item is skipped; addresses and texts are only forwarded, never followed here. */
import { warnThrottled } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { z } from "zod";

const TEXT = z.string();
const FLAG = z.boolean();
const INTEGER = z.int();
/** A field the reader looks at: any value, or none (an absent key). */
const FIELD = z.unknown().optional();
const LIST = z.array(z.unknown());
const anObject = z.record(z.string(), z.unknown());

/** One throttled trace naming the path of a field that has the wrong type (never its value). */
function unreadable(where: string): void {
  warnThrottled(`[git] forge reply: unreadable field ${where}`, new Error("unexpected type"));
}

/** `value` read with `schema`; `fallback` when it is absent or `null`, and (with a trace) when it has another type. */
function soft<T>(schema: z.ZodType<T>, value: unknown, fallback: T, where: string): T {
  if (value === undefined || value === null) return fallback;
  const r = schema.safeParse(value);
  if (r.success) return r.data;
  unreadable(where);
  return fallback;
}

/** A boolean: `absent` when missing or `null`, `wrong` (the restrictive reading) for another type, which is traced. */
function flag(value: unknown, absent: boolean, wrong: boolean, where: string): boolean {
  if (value === undefined || value === null) return absent;
  const r = FLAG.safeParse(value);
  if (r.success) return r.data;
  unreadable(where);
  return wrong;
}

const text = (value: unknown, where: string): string | null => soft<string | null>(TEXT, value, null, where);

/** The items of `items` that match `schema`; one that does not is skipped with a trace naming its fields. */
function readItems<T>(schema: z.ZodType<T>, items: readonly unknown[], what: string): T[] {
  const out: T[] = [];
  for (const item of items) {
    const r = schema.safeParse(item);
    if (r.success) out.push(r.data);
    else
      warnThrottled(
        `[git] forge reply: ${what} skipped`,
        new Error(r.error.issues.map((i) => i.path.join(".") || "(item)").join(",")),
      );
  }
  return out;
}

/** The reply of our JSON client (or of a stub): `ok` is true only for a boolean `true`; `status` is the HTTP status; `error` is the client's text; `body` is whatever the service sent. */
const apiReplySchema = z.object({ ok: FIELD, status: FIELD, error: FIELD, body: FIELD }).transform((r) => ({
  ok: flag(r.ok, false, false, "reply.ok"),
  status: soft<number | null>(INTEGER, r.status, null, "reply.status"),
  error: text(r.error, "reply.error"),
  body: r.body,
}));
export type ApiReply = z.infer<typeof apiReplySchema>;

/** The envelope of a reply; a malformed field reads as absent, so a malformed reply is "not ok" and never refused. */
export function readApiReply(reply: Dict): ApiReply {
  return apiReplySchema.parse(reply);
}

/** The text of a failed reply that is shown to the user and the model: only a text body, anything else is not echoed. */
export function bodyText(reply: ApiReply): string {
  return typeof reply.body === "string" ? reply.body : "";
}

const userSchema = z.object({ login: FIELD, username: FIELD, nickname: FIELD }).transform((u) => ({
  login: text(u.login, "user.login"),
  username: text(u.username, "user.username"),
  nickname: text(u.nickname, "user.nickname"),
}));

/** The account a token belongs to (`login` for GitHub and Gitea, `username` for GitLab, `username` or else `nickname` for Bitbucket Cloud); `null` when the body is not a JSON object. */
export function readUser(body: unknown): z.infer<typeof userSchema> | null {
  return anObject.safeParse(body).success ? userSchema.parse(body) : null;
}

/** A repository as listed to the user: the clone address is what a token will be given to, it is only forwarded here (the clone itself is checked when it is made). */
export type RepoSummary = {
  full_name: string | null;
  clone_url: string;
  private: boolean;
  description: string;
  updated_at: string | null;
  web_url: string | null;
};

/** A repository without a clone address is not listed; the key order is the one the page receives. */
function summary(r: {
  full_name: string | null;
  clone_url: string | null;
  private: boolean;
  description: string;
  updated_at: string | null;
  web_url: string | null;
}): RepoSummary | null {
  return r.clone_url
    ? {
        full_name: r.full_name,
        clone_url: r.clone_url,
        private: r.private,
        description: r.description,
        updated_at: r.updated_at,
        web_url: r.web_url,
      }
    : null;
}

const githubRepoSchema = z
  .object({
    full_name: FIELD,
    clone_url: FIELD,
    private: FIELD,
    description: FIELD,
    updated_at: FIELD,
    html_url: FIELD,
  })
  .transform((r) =>
    summary({
      full_name: text(r.full_name, "repository.full_name"),
      clone_url: text(r.clone_url, "repository.clone_url"),
      private: flag(r.private, false, true, "repository.private"),
      description: soft(TEXT, r.description, "", "repository.description"),
      updated_at: text(r.updated_at, "repository.updated_at"),
      web_url: text(r.html_url, "repository.html_url"),
    }),
  );

const gitlabRepoSchema = z
  .object({
    path_with_namespace: FIELD,
    http_url_to_repo: FIELD,
    visibility: FIELD,
    description: FIELD,
    last_activity_at: FIELD,
    web_url: FIELD,
  })
  .transform((r) =>
    summary({
      full_name: text(r.path_with_namespace, "project.path_with_namespace"),
      clone_url: text(r.http_url_to_repo, "project.http_url_to_repo"),
      private: text(r.visibility, "project.visibility") !== "public",
      description: soft(TEXT, r.description, "", "project.description"),
      updated_at: text(r.last_activity_at, "project.last_activity_at"),
      web_url: text(r.web_url, "project.web_url"),
    }),
  );

const hrefSchema = z.object({ href: FIELD }).transform((l) => text(l.href, "link.href"));
const cloneLinkSchema = z
  .object({ name: FIELD, href: FIELD })
  .transform((l) => ({ name: text(l.name, "link.name"), href: text(l.href, "link.href") }));

/** The clone links of a repository (the entries that are not links are skipped). */
function cloneLinks(raw: unknown): z.infer<typeof cloneLinkSchema>[] {
  return readItems(cloneLinkSchema, soft<unknown[]>(LIST, raw, [], "links.clone"), "clone link");
}

/** The address of the first clone link named `scheme` (any case), `null` when it has none; the first match decides even when its address is empty. */
function cloneAddress(links: readonly z.infer<typeof cloneLinkSchema>[], scheme: string): string | null {
  const found = links.find((l) => l.name !== null && l.name.toLowerCase() === scheme);
  return found?.href ?? null;
}

/** The address of the first link of a list of links; `null` when the list is empty or absent or its first element is not a link. */
function firstHref(raw: unknown, where: string): string | null {
  const items = soft<unknown[]>(LIST, raw, [], where);
  if (items.length === 0) return null;
  const first = hrefSchema.safeParse(items[0]);
  if (first.success) return first.data;
  unreadable(`${where}.0`);
  return null;
}

/** The object `raw` read with `schema`, `fallback` when absent or not an object (a trace for the latter). */
const nested = <T>(schema: z.ZodType<T>, raw: unknown, fallback: T, where: string): T =>
  soft(schema, raw, fallback, where);

const hrefOnly = z.object({ href: FIELD }).transform((h) => text(h.href, "link.href"));

const cloudLinksSchema = z
  .object({ clone: FIELD, html: FIELD })
  .transform((l) => ({ clone: cloneLinks(l.clone), html: nested(hrefOnly, l.html, null, "links.html") }));
const cloudRepoSchema = z
  .object({
    full_name: FIELD,
    is_private: FIELD,
    description: FIELD,
    updated_on: FIELD,
    links: FIELD,
  })
  .transform((r) => {
    const links = nested(cloudLinksSchema, r.links, { clone: [], html: null }, "repository.links");
    return summary({
      full_name: text(r.full_name, "repository.full_name"),
      clone_url: cloneAddress(links.clone, "https"),
      private: flag(r.is_private, false, true, "repository.is_private"),
      description: soft(TEXT, r.description, "", "repository.description"),
      updated_at: text(r.updated_on, "repository.updated_on"),
      web_url: links.html,
    });
  });

const projectKeySchema = z.object({ key: FIELD }).transform((p) => text(p.key, "project.key"));
const serverLinksSchema = z
  .object({ clone: FIELD, self: FIELD })
  .transform((l) => ({ clone: cloneLinks(l.clone), self: firstHref(l.self, "links.self") }));
const serverRepoSchema = z
  .object({
    slug: FIELD,
    name: FIELD,
    project: FIELD,
    public: FIELD,
    description: FIELD,
    links: FIELD,
  })
  .transform((r) => {
    const links = nested(serverLinksSchema, r.links, { clone: [], self: null }, "repository.links");
    const key = nested(projectKeySchema, r.project, null, "repository.project");
    const slug = text(r.slug, "repository.slug") || text(r.name, "repository.name") || "";
    return summary({
      full_name: key ? `${key}/${slug}` : slug,
      clone_url: cloneAddress(links.clone, "http"),
      private: !flag(r.public, false, false, "repository.public"),
      description: soft(TEXT, r.description, "", "repository.description"),
      updated_at: null,
      web_url: links.self,
    });
  });

/** The listed repositories of a list of items, one reader per service; an item that is not an object, or a repository without a clone address, is not listed. */
function reposOf(schema: z.ZodType<RepoSummary | null>, items: readonly unknown[]): RepoSummary[] {
  return readItems(schema, items, "repository").flatMap((r) => (r === null ? [] : [r]));
}

/** GitHub and Gitea answer a JSON list of repositories; `null` when the body is not a list. */
export function readGithubRepos(body: unknown): RepoSummary[] | null {
  return Array.isArray(body) ? reposOf(githubRepoSchema, body) : null;
}

/** GitLab answers a JSON list of projects; `null` when the body is not a list. */
export function readGitlabRepos(body: unknown): RepoSummary[] | null {
  return Array.isArray(body) ? reposOf(gitlabRepoSchema, body) : null;
}

/** The `values` of a Bitbucket page: absent or `null` is an empty page; `null` when the body is not an object or `values` is not a list. */
function pageValues(body: unknown, what: string): unknown[] | null {
  const page = anObject.safeParse(body);
  if (!page.success) return null;
  const values = page.data["values"];
  if (values === undefined || values === null) return [];
  if (Array.isArray(values)) return values;
  unreadable(`${what}.values`);
  return null;
}

/** Bitbucket Cloud answers a page of repositories. */
export function readBitbucketCloudRepos(body: unknown): RepoSummary[] | null {
  const values = pageValues(body, "repositories");
  return values === null ? null : reposOf(cloudRepoSchema, values);
}

/** Bitbucket Server answers a page of repositories. */
export function readBitbucketServerRepos(body: unknown): RepoSummary[] | null {
  const values = pageValues(body, "repositories");
  return values === null ? null : reposOf(serverRepoSchema, values);
}

/** A pull request (merge request): its address for the user, its number, and the branches it goes from and to (for the services that list them). */
export type PullRequest = {
  url: string | null;
  number: number | null;
  from: string | null;
  to: string | null;
};

const integer = (value: unknown, where: string): number | null =>
  soft<number | null>(INTEGER, value, null, where);

const refSchema = z.object({ ref: FIELD }).transform((r) => text(r.ref, "branch.ref"));
const githubPrSchema = z.object({ html_url: FIELD, number: FIELD }).transform((r): PullRequest => ({
  url: text(r.html_url, "pull.html_url"),
  number: integer(r.number, "pull.number"),
  from: null,
  to: null,
}));

const gitlabPrSchema = z.object({ web_url: FIELD, iid: FIELD }).transform((r): PullRequest => ({
  url: text(r.web_url, "merge_request.web_url"),
  number: integer(r.iid, "merge_request.iid"),
  from: null,
  to: null,
}));

const giteaPrSchema = z
  .object({ head: FIELD, base: FIELD, html_url: FIELD, number: FIELD })
  .transform((r): PullRequest => ({
    url: text(r.html_url, "pull.html_url"),
    number: integer(r.number, "pull.number"),
    from: nested(refSchema, r.head, null, "pull.head"),
    to: nested(refSchema, r.base, null, "pull.base"),
  }));

const branchNameSchema = z.object({ name: FIELD }).transform((n) => text(n.name, "branch.name"));
const branchSchema = z
  .object({ branch: FIELD })
  .transform((b) => nested(branchNameSchema, b.branch, null, "branch"));
const htmlLinkSchema = z
  .object({ html: FIELD })
  .transform((l) => nested(hrefOnly, l.html, null, "links.html"));
const cloudPrSchema = z
  .object({ source: FIELD, destination: FIELD, links: FIELD, id: FIELD })
  .transform((r): PullRequest => ({
    url: nested(htmlLinkSchema, r.links, null, "pull.links"),
    number: integer(r.id, "pull.id"),
    from: nested(branchSchema, r.source, null, "pull.source"),
    to: nested(branchSchema, r.destination, null, "pull.destination"),
  }));

const displayIdSchema = z.object({ displayId: FIELD }).transform((r) => text(r.displayId, "ref.displayId"));
const selfLinkSchema = z.object({ self: FIELD }).transform((l) => firstHref(l.self, "links.self"));
const serverPrSchema = z
  .object({ fromRef: FIELD, toRef: FIELD, links: FIELD, id: FIELD })
  .transform((r): PullRequest => ({
    url: nested(selfLinkSchema, r.links, null, "pull.links"),
    number: integer(r.id, "pull.id"),
    from: nested(displayIdSchema, r.fromRef, null, "pull.fromRef"),
    to: nested(displayIdSchema, r.toRef, null, "pull.toRef"),
  }));

export type PrKind = "github" | "gitlab" | "gitea" | "bitbucket-cloud" | "bitbucket-server";
const PR_SCHEMAS: Readonly<Record<PrKind, z.ZodType<PullRequest>>> = {
  github: githubPrSchema,
  gitlab: gitlabPrSchema,
  gitea: giteaPrSchema,
  "bitbucket-cloud": cloudPrSchema,
  "bitbucket-server": serverPrSchema,
};

/** The open pull requests a listing returns, in order; a body that is not a list (a page for Bitbucket) yields none, and so does an item that is not an object. */
export function readOpenPrs(kind: PrKind, body: unknown): PullRequest[] {
  const paged = kind === "bitbucket-cloud" || kind === "bitbucket-server";
  const items = paged ? pageValues(body, "pull requests") : Array.isArray(body) ? body : null;
  return items === null ? [] : readItems(PR_SCHEMAS[kind], items, "pull request");
}

/** The pull request a creation returned; `null` when the body is not a JSON object. */
export function readCreatedPr(kind: PrKind, body: unknown): PullRequest | null {
  return anObject.safeParse(body).success ? PR_SCHEMAS[kind].parse(body) : null;
}
