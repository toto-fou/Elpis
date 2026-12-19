// SPDX-License-Identifier: MIT
/** apps/core/src/git/pr.ts — pull request opening for the tool host (PR block of `git_submit`): account credential resolved by host, repository and branches checked before the API, api_base guarded as `criticalOnly`, call by the hardened client under a deadline, fallback URL; the API token never leaves main. */
import { safeSlice, Utf8EncodeError } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { forgeOfHost, readRepoUrl, webAddress } from "@elpis/common/repo-url";
import type { Base } from "@elpis/db";
import { GIT_REMOTE_SCHEMES } from "@elpis/security";
import type { Resolveur } from "@elpis/security";

import { resolveGitCredential } from "./connectors";
import type { GitContext, GitCredential } from "./connectors";
import { gitGuard } from "./guard";
import { httpJson } from "./http";
import { forgeFolder, getProvider, pathOnForge } from "./providers";
import type { Http, PrResult } from "./providers";

/** What the host sends: remote repository, branches, title, body, draft; never a credential. */
interface HostPrRequest {
  readonly remote_url: string;
  readonly head: string;
  readonly base: string;
  readonly title: string;
  readonly body: string;
  readonly draft: boolean;
}

/** Text of an exception, prefixed `unexpected: ` unless it is an address or text refusal. */
function errorMessage(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e);
  const refusal = e instanceof Utf8EncodeError || e instanceof RangeError;
  return refusal ? text : `unexpected: ${text}`;
}

// Branch without a character that would change the path or the query of the API.
const BRANCH = /^[A-Za-z0-9_./-]+$/u;
// Deadline of the call to the PR APIs, under the host's timeout (60 s).
const DEADLINE_MS = 45_000;

/** Branch name without `..` nor a leading dash or slash. */
function isSafeBranch(x: string): boolean {
  return x.length <= 255 && BRANCH.test(x) && !/^[-/]/u.test(x) && !x.includes("..") && !x.includes("//");
}

/** api_base reduced to the host, without the credentials of a `scheme://user:secret@host` input. */
function withoutCredentials(url: string): string {
  return url.replace(/^([A-Za-z][A-Za-z0-9+.-]*:\/\/)[^/?#]*@/u, "$1***@");
}

/** PR outcome (`outcome`: fallback, blocked_api_base, no_api, failed, opened, error), messages composed by the host; generic connector → `no_api` directly. */
export async function openPrForHost(
  base: Base,
  uid: number,
  d: HostPrRequest,
  o: {
    /** Token read from the vault: actor and conversation of the signed envelope. */
    readonly context: GitContext;
    readonly resoudre?: Resolveur;
    readonly report?: (e: unknown) => void;
    readonly deadlineMs?: number;
  },
): Promise<Dict> {
  try {
    const address = readRepoUrl(webAddress(d.remote_url));
    const unsafe = {
      outcome: "error",
      message: "unsafe_pr_target",
      hint: `Pushed, but origin (${address?.repo ?? ""}) or the branches (${d.head} → ${d.base}) contain characters refused by the PR API: open the PR manually.`,
    };
    if (address === null) return unsafe;
    const { host } = address;
    let cred: GitCredential | null = null;
    try {
      cred = await resolveGitCredential(base, uid, d.remote_url, o.context);
    } catch (e) {
      o.report?.(e);
    }
    const type = cred?.provider_type ?? forgeOfHost(host) ?? "unknown";
    const apiBase = cred?.api_base ?? "";
    const folder = forgeFolder(type, apiBase);
    const [owner = "", ...names] = pathOnForge(type, apiBase, address.repo).split("/");
    const target = { owner, repo: names.join("/"), head: d.head, base: d.base };
    const f = getProvider(type);
    const fallback = f.compareUrl({ ...target, web: `${address.scheme}://${host}${folder && `/${folder}`}` });
    if (!cred?.token) return { outcome: "fallback", provider: type, host, fallback_url: fallback };
    if (f.providerType === "generic")
      return { outcome: "no_api", provider_type: type, fallback_url: fallback };
    const safe = address.path !== null && isSafeBranch(d.head) && isSafeBranch(d.base);
    if (!safe || names.length === 0 || (names.length > 1 && type !== "gitlab")) return unsafe;
    const allowed = [host];
    const resolution = o.resoudre ? { resoudre: o.resoudre } : {};
    const verdict = await gitGuard(apiBase, {
      allowSchemes: GIT_REMOTE_SCHEMES,
      allowHosts: allowed,
      criticalOnly: true,
      ...resolution,
    });
    if (verdict.motif)
      return {
        outcome: "blocked_api_base",
        api_base: withoutCredentials(apiBase),
        reason: verdict.motif,
        fallback_url: fallback,
      };
    const http: Http = (url, a) =>
      httpJson(url, {
        ...a,
        ssrfAllowHosts: allowed,
        ssrfAllowSchemes: ["https", "http"],
        ssrfCriticalOnly: true,
        ...resolution,
      });
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<PrResult>((done) => {
      timer = setTimeout(
        () =>
          done({
            ok: false,
            error_code: "pr_api_timeout",
            error: `Timeout: the PR API did not answer within ${Math.round((o.deadlineMs ?? DEADLINE_MS) / 1000)}s`,
            status: null,
          }),
        o.deadlineMs ?? DEADLINE_MS,
      );
    });
    const { token, username } = cred;
    const { title, body, draft } = d;
    const call = f.createPr(http, { ...target, apiBase, token, username, title, body, draft });
    const r = await Promise.race([call, deadline]).finally(() => clearTimeout(timer));
    if (!r.ok && r.error_code === "no_api")
      return { outcome: "no_api", provider_type: type, fallback_url: fallback };
    if (!r.ok)
      return {
        outcome: "failed",
        error_code: r.error_code,
        error: r.error,
        status: r.status ?? null,
        api_response: safeSlice(r.body ?? "", 0, 400),
        fallback_url: fallback,
      };
    return {
      outcome: "opened",
      provider_type: type,
      pr_url: r.pr_url,
      pr_number: r.pr_number,
      already_open: r.already_open ?? false,
    };
  } catch (e) {
    return { outcome: "error", message: errorMessage(e) };
  }
}
