// SPDX-License-Identifier: MIT
/** apps/core/src/git/provider-reply-schema.ts — what the git provider adapters read of the replies of hosting services (MESSAGE with RELAYED content). The envelope our client builds and the fields that decide something are typed; a field of the wrong type reads as absent with one throttled trace naming its path; lists are read item by item and an unreadable item is skipped; addresses and texts are only forwarded, never followed here. */
import { readEach, warnThrottled } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { readRepoUrl } from "@elpis/common/repo-url";
import { z } from "zod";

const LIST = z.array(z.unknown());
const anObject = z.record(z.string(), z.unknown());

/** One throttled trace naming the path of a field that has the wrong type (never its value). */
function unreadable(where: string): void {
  warnThrottled(`[git] forge reply: unreadable field ${where}`, new Error("unexpected type"));
}

/** A field read with `schema`: `absent` when it is missing or `null`, `wrong` (with a trace) when it has another type. */
function field<T, A>(schema: z.ZodType<T>, where: string, absent: A, wrong: T | A = absent) {
  return z
    .unknown()
    .optional()
    .transform((value): T | A => {
      if (value === undefined || value === null) return absent;
      const r = schema.safeParse(value);
      if (r.success) return r.data;
      unreadable(where);
      return wrong;
    });
}
const text = (where: string) => field(z.string(), where, null);
const integer = (where: string) => field(z.int(), where, null);
const flag = (where: string, wrong = false) => field(z.boolean(), where, false, wrong);

/** The reply of our JSON client (or of a stub): `ok` is true only for a boolean `true`; `status` is the HTTP status; `error` is the client's text; `body` is whatever the service sent; `more`: it announces another page. */
const apiReplySchema = z.object({
  ok: flag("reply.ok"),
  status: integer("reply.status"),
  error: text("reply.error"),
  body: z.unknown().optional(),
  more: flag("reply.more"),
});
export type ApiReply = z.infer<typeof apiReplySchema>;

/** The envelope of a reply; a malformed field reads as absent, so a malformed reply is "not ok" and never refused. */
export function readApiReply(reply: Dict): ApiReply {
  return apiReplySchema.parse(reply);
}

/** The text of a failed reply that is shown to the user and the model: only a text body, anything else is not echoed. */
export function bodyText(reply: ApiReply): string {
  return typeof reply.body === "string" ? reply.body : "";
}

const REFUSAL =
  /"(?:message|error_description)"\s*:\s*("(?:[^"\\\p{Cc}]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*")/u;

/** What the service itself says of a refusal: the first message of its JSON reply, which can be cut; empty without one. */
export function refusalMessage(reply: ApiReply): string {
  return z.string().parse(JSON.parse(REFUSAL.exec(bodyText(reply))?.[1] ?? '""'));
}

const userSchema = z.object({
  login: text("user.login"),
  username: text("user.username"),
  nickname: text("user.nickname"),
});

/** The account a token belongs to (`login` for GitHub and Gitea, `username` for GitLab, `username` or else `nickname` for Bitbucket Cloud), without a name when the body is not a JSON object. */
export function readUser(body: unknown): z.infer<typeof userSchema> {
  return userSchema.parse(anObject.safeParse(body).data ?? {});
}

/** A repository as listed to the user, its clone address without the user name some forges write in it. */
export type RepoSummary = {
  full_name: string | null;
  clone_url: string;
  private: boolean;
  description: string;
  updated_at: string | null;
  web_url: string | null;
};

/** A repository without a readable clone address is not listed; the key order is the one the page receives. */
function summary(r: Omit<RepoSummary, "clone_url"> & { clone_url: string | null }): RepoSummary | null {
  const address = readRepoUrl(r.clone_url ?? "");
  if (r.clone_url && address === null) unreadable("repository clone address");
  return address && { ...r, clone_url: address.url };
}

const githubRepoSchema = z
  .object({
    full_name: text("repository.full_name"),
    clone_url: text("repository.clone_url"),
    private: flag("repository.private", true),
    description: field(z.string(), "repository.description", ""),
    updated_at: text("repository.updated_at"),
    html_url: text("repository.html_url"),
  })
  .transform(({ html_url: web_url, ...r }) => summary({ ...r, web_url }));

const gitlabRepoSchema = z
  .object({
    path_with_namespace: text("project.path_with_namespace"),
    http_url_to_repo: text("project.http_url_to_repo"),
    // Not every version tells it in a list: untold is not private.
    visibility: field(z.string(), "project.visibility", "public", ""),
    description: field(z.string(), "project.description", ""),
    last_activity_at: text("project.last_activity_at"),
    web_url: text("project.web_url"),
  })
  .transform((r) =>
    summary({
      full_name: r.path_with_namespace,
      clone_url: r.http_url_to_repo,
      private: r.visibility !== "public",
      description: r.description,
      updated_at: r.last_activity_at,
      web_url: r.web_url,
    }),
  );

const hrefSchema = z.object({ href: text("link.href") }).transform((l) => l.href);
const cloneLinkSchema = z.object({ name: text("link.name"), href: text("link.href") });

/** The address of the first clone link named `scheme` (any case), `null` when it has none; the first match decides even when its address is empty. */
const cloneAddress = (scheme: string) =>
  field(LIST, "links.clone", []).transform((raw) => {
    const links = readEach(cloneLinkSchema, raw, "[git] forge reply: clone link skipped");
    return links.find((l) => l.name?.toLowerCase() === scheme)?.href ?? null;
  });

/** The address of the first link of a list of links; `null` when the list is empty or absent or its first element is not a link. */
const firstHref = field(LIST, "links.self", []).transform((items) => {
  if (items.length === 0) return null;
  const first = hrefSchema.safeParse(items[0]);
  if (!first.success) unreadable("links.self.0");
  return first.data ?? null;
});

const cloudLinksSchema = z.object({
  clone: cloneAddress("https"),
  html: field(hrefSchema, "links.html", null),
});
const cloudRepoSchema = z
  .object({
    full_name: text("repository.full_name"),
    is_private: flag("repository.is_private", true),
    description: field(z.string(), "repository.description", ""),
    updated_on: text("repository.updated_on"),
    links: field(cloudLinksSchema, "repository.links", null),
  })
  .transform((r) =>
    summary({
      full_name: r.full_name,
      clone_url: r.links?.clone ?? null,
      private: r.is_private,
      description: r.description,
      updated_at: r.updated_on,
      web_url: r.links?.html ?? null,
    }),
  );

const projectKeySchema = z.object({ key: text("project.key") }).transform((p) => p.key);
const serverRepoSchema = z
  .object({
    slug: text("repository.slug"),
    name: text("repository.name"),
    project: field(projectKeySchema, "repository.project", null),
    public: flag("repository.public"),
    description: field(z.string(), "repository.description", ""),
    links: field(z.object({ clone: cloneAddress("http"), self: firstHref }), "repository.links", null),
  })
  .transform((r) => {
    const slug = r.slug || r.name || "";
    return summary({
      full_name: r.project ? `${r.project}/${slug}` : slug,
      clone_url: r.links?.clone ?? null,
      private: !r.public,
      description: r.description,
      updated_at: null,
      web_url: r.links?.self ?? null,
    });
  });

export type ForgeKind = "github" | "gitlab" | "gitea" | "bitbucket-cloud" | "bitbucket-server";
const REPO_SCHEMAS: Readonly<Record<ForgeKind, z.ZodType<RepoSummary | null>>> = {
  github: githubRepoSchema,
  gitlab: gitlabRepoSchema,
  gitea: githubRepoSchema,
  "bitbucket-cloud": cloudRepoSchema,
  "bitbucket-server": serverRepoSchema,
};

/** The items of a reply: a JSON list, or the `values` of a Bitbucket page; `null` for anything else. */
export function readItems(body: unknown, what: string): unknown[] | null {
  const items = Array.isArray(body) ? body : anObject.safeParse(body).data?.["values"];
  if (Array.isArray(items)) return items;
  unreadable(what);
  return null;
}

/** The repositories of a reply; an item that is not an object, or a repository without a clone address, is not listed; `null` when the body is not a list. */
export function readRepos(kind: ForgeKind, body: unknown): RepoSummary[] | null {
  const items = readItems(body, "repositories");
  if (items === null) return null;
  return readEach(REPO_SCHEMAS[kind], items, "[git] forge reply: repository skipped").filter(
    (r) => r !== null,
  );
}

const workspaceSchema = z
  .object({ workspace: z.object({ slug: z.string() }) })
  .transform((m) => m.workspace.slug);

/** Names of the Bitbucket workspaces a token reaches; `null` when the body is not a list. */
export function readWorkspaces(body: unknown): string[] | null {
  const items = readItems(body, "workspaces");
  return items && readEach(workspaceSchema, items, "[git] forge reply: workspace skipped");
}

const pageSchema = z.object({ next: z.unknown().optional(), nextPageStart: z.unknown().optional() });

/** Query of page `n`, after the one read: announced by a `Link` header (`more`), by `next` (Bitbucket Cloud, which names it) or by `nextPageStart` (Bitbucket Server); `null` on the last page. */
export function nextPage(r: ApiReply, n: number): string | null {
  const page = Array.isArray(r.body) ? undefined : pageSchema.safeParse(r.body).data;
  if (typeof page?.nextPageStart === "number") return `&start=${page.nextPageStart}`;
  const named = /[?&]page=([^&#]+)/u.exec(typeof page?.next === "string" ? page.next : "")?.[1];
  return r.more || page?.next ? `&page=${named ?? n}` : null;
}

/** The repository of a Gitea reply says its pull requests are disabled. */
export function pullRequestsOff(body: unknown): boolean {
  return anObject.safeParse(body).data?.["has_pull_requests"] === false;
}

/** An end of a pull request: its branch, and what tells its repository from another one. */
type End = { branch: string | null; repo: string | number | null };

/** A pull request (merge request): its address for the user, its number, whether it is a draft, and what it goes from and to (a fork can have a branch of the same name). */
export type PullRequest = {
  url: string | null;
  number: number | null;
  draft: boolean;
  from: End | null;
  to: End | null;
};

/** A draft, as GitHub, GitLab or Gitea tells it; their older versions, by its title alone. */
const draftOf = (r: { draft: boolean | null; title: string }): boolean =>
  r.draft ?? /^(?:draft|wip):/iu.test(r.title);
const DRAFT = { draft: field(z.boolean(), "pull.draft", null), title: field(z.string(), "pull.title", "") };

const gitlabPrSchema = z
  .object({
    ...DRAFT,
    web_url: text("merge_request.web_url"),
    iid: integer("merge_request.iid"),
    source_branch: text("merge_request.source_branch"),
    target_branch: text("merge_request.target_branch"),
    source_project_id: integer("merge_request.source_project_id"),
    target_project_id: integer("merge_request.target_project_id"),
  })
  .transform((r) => ({
    url: r.web_url,
    number: r.iid,
    draft: draftOf(r),
    from: { branch: r.source_branch, repo: r.source_project_id },
    to: { branch: r.target_branch, repo: r.target_project_id },
  }));

const fullNameSchema = z.object({ full_name: text("repository.full_name") }).transform((r) => r.full_name);
const refSchema = z
  .object({ ref: text("branch.ref"), repo: field(fullNameSchema, "branch.repo", null) })
  .transform((r) => ({ branch: r.ref, repo: r.repo }));
const githubPrSchema = z
  .object({
    ...DRAFT,
    html_url: text("pull.html_url"),
    number: integer("pull.number"),
    head: field(refSchema, "pull.head", null),
    base: field(refSchema, "pull.base", null),
  })
  .transform((r) => ({ url: r.html_url, number: r.number, draft: draftOf(r), from: r.head, to: r.base }));

const branchNameSchema = z.object({ name: text("branch.name") }).transform((b) => b.name);
const branchSchema = z
  .object({
    branch: field(branchNameSchema, "branch", null),
    repository: field(fullNameSchema, "branch.repository", null),
  })
  .transform((r) => ({ branch: r.branch, repo: r.repository }));
const htmlLinkSchema = z.object({ html: field(hrefSchema, "links.html", null) }).transform((l) => l.html);
const cloudPrSchema = z
  .object({
    ...DRAFT,
    links: field(htmlLinkSchema, "pull.links", null),
    id: integer("pull.id"),
    source: field(branchSchema, "pull.source", null),
    destination: field(branchSchema, "pull.destination", null),
  })
  .transform((r) => ({
    url: r.links,
    number: r.id,
    draft: r.draft === true,
    from: r.source,
    to: r.destination,
  }));

const idSchema = z.object({ id: integer("repository.id") }).transform((r) => r.id);
const displayIdSchema = z
  .object({ displayId: text("ref.displayId"), repository: field(idSchema, "ref.repository", null) })
  .transform((r) => ({ branch: r.displayId, repo: r.repository }));
const selfLinkSchema = z.object({ self: firstHref }).transform((l) => l.self);
const serverPrSchema = z
  .object({
    ...DRAFT,
    links: field(selfLinkSchema, "pull.links", null),
    id: integer("pull.id"),
    fromRef: field(displayIdSchema, "pull.fromRef", null),
    toRef: field(displayIdSchema, "pull.toRef", null),
  })
  .transform((r) => ({ url: r.links, number: r.id, draft: r.draft === true, from: r.fromRef, to: r.toRef }));

const PR_SCHEMAS: Readonly<Record<ForgeKind, z.ZodType<PullRequest>>> = {
  github: githubPrSchema,
  gitlab: gitlabPrSchema,
  gitea: githubPrSchema,
  "bitbucket-cloud": cloudPrSchema,
  "bitbucket-server": serverPrSchema,
};

/** The open pull requests a listing returns, in order; a body that is not a list yields none, and so does an item that is not an object. */
export function readOpenPrs(kind: ForgeKind, body: unknown): PullRequest[] {
  const items = readItems(body, "pull requests") ?? [];
  return readEach(PR_SCHEMAS[kind], items, "[git] forge reply: pull request skipped");
}

/** The pull request a creation returned; `null` when the body has neither its address nor its number. */
export function readCreatedPr(kind: ForgeKind, body: unknown): PullRequest | null {
  const pr = anObject.safeParse(body).success ? PR_SCHEMAS[kind].parse(body) : null;
  return pr && (pr.url || pr.number !== null) ? pr : null;
}
