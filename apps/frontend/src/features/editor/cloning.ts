// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/cloning.ts — clone window: what the typed address says (host, repo, git account, folder, credential scopes) and access-refusal detection. */

import {
  coveringAccount,
  credentialScope,
  pathForType,
  readRepoUrl,
  serverKey,
} from "@elpis/common/repo-url";
import type { RepoUrl } from "@elpis/common/repo-url";

import { t } from "../../platform/i18n";
import { accountTarget, isPrivateHost, scopeLevels } from "../../utils/git-scope";

/** What the window reads from a git account. */
export interface CloneAccount {
  readonly id: string | number;
  readonly host: string;
  readonly path: string | null;
  readonly provider_type?: string | undefined;
  readonly api_base?: string | undefined;
  readonly label?: string | undefined;
  readonly has_token?: boolean | undefined;
  readonly to_verify?: boolean | undefined;
  readonly last_used?: unknown;
}

/** Repo access for the typed address: nothing typed, non-http(s) address, git account the server will use (usable, without token, or with an imported token to verify: it tries no other), or no account; `cleartext`: http address, so what leaves is not encrypted. */
type AccessClone =
  | { readonly state: "empty" }
  | { readonly state: "invalid" }
  | (RepoAccess & {
      readonly state: "account" | "no-token" | "to-verify";
      readonly account: CloneAccount;
    })
  | (RepoAccess & { readonly state: "none" });
type RepoAccess = Pick<RepoUrl, "scheme" | "host" | "path"> & {
  readonly origin: string;
  readonly cleartext: boolean;
  /** Typed credentials can be saved: never those sent in the clear to a public server. */
  readonly savable: boolean;
};

/** Accounts that have a scope: the ones the server considers for a repo. */
function boundedAccounts<C extends CloneAccount>(accounts: readonly C[] | null | undefined): C[] {
  return (accounts ?? []).filter((c) => c.path !== null);
}

/** Accounts whose repos can be listed: a scope and a readable token. */
export function usableAccounts<C extends CloneAccount>(accounts: readonly C[] | null | undefined): C[] {
  return boundedAccounts(accounts).filter((c) => c.has_token !== false);
}

/** Accounts whose repos the window offers: usable, and of a type that can list them (`generic` has no API). */
export function listableAccounts<C extends CloneAccount>(accounts: readonly C[] | null | undefined): C[] {
  return usableAccounts(accounts).filter((c) => c.provider_type !== "generic");
}

/** Server of a repo (`scheme://host[:port]`), as credentials are typed for it; `""` for an unreadable address. */
export function repoOrigin(url: string): string {
  const r = readRepoUrl(url);
  return r === null ? "" : `${r.scheme}://${r.host}`;
}

export function cloneAccess(url: string, accounts: readonly CloneAccount[] | null | undefined): AccessClone {
  if (!url.trim()) return { state: "empty" };
  const repo = readRepoUrl(url);
  if (repo === null) return { state: "invalid" };
  const { scheme, host, path } = repo;
  const account = coveringAccount(accounts ?? [], repo);
  // Over http, the server only lets a stored token leave for a local-network host, or if the account API is itself http.
  const plainRefused =
    scheme === "http" && !isPrivateHost(host) && !(account?.api_base ?? "").startsWith("http://");
  const origin = repoOrigin(url);
  const common = { scheme, host, path, origin, cleartext: scheme === "http", savable: !plainRefused };
  if (account === undefined || plainRefused) return { state: "none", ...common };
  const state = account.to_verify ? "to-verify" : account.has_token === false ? "no-token" : "account";
  return { state, ...common, account };
}

/** Account name as shown: what it applies to, then its label. */
export function accountName(c: CloneAccount): string {
  return accountTarget(c) + (c.label ? ` · ${c.label}` : "");
}

/** What the window reads from the typed address, as the server will accept it or not: nothing, an SSH address (only http(s) is reached), credentials in the address, an address it refuses, an address still without host or repo, or the host and repo. */
type AddressReading =
  | { readonly state: "empty" | "ssh" | "credentials" | "invalid" | "incomplete" }
  | { readonly state: "read"; readonly host: string; readonly repoPath: string };

export function readAddress(url: string): AddressReading {
  const trimmed = url.trim();
  if (!trimmed) return { state: "empty" };
  if (/^(?:ssh:\/\/|[\w.-]+@[\w.-]+:)/iu.test(trimmed)) return { state: "ssh" };
  const r = readRepoUrl(trimmed);
  if (r === null) {
    const start = trimmed.toLowerCase();
    return { state: ["https://", "http://"].some((x) => x.startsWith(start)) ? "incomplete" : "invalid" };
  }
  if (r.credentials) return { state: "credentials" };
  return r.repo ? { state: "read", host: r.host, repoPath: r.repo } : { state: "incomplete" };
}

/** Example address for the field: on the host of the last account used, in its organization if it has one; without an account, a fictitious forge. */
export function exampleAddress(accounts: readonly CloneAccount[] | null | undefined): string {
  const c = lastUsed(usableAccounts(accounts));
  if (c === null) return t("editor:clone.example_default");
  const schema = (c.api_base ?? "").startsWith("http://") ? "http" : "https";
  const owner = c.path ? (c.path.split("/")[0] ?? "") : t("editor:clone.example_owner");
  return t("editor:clone.example_account", { scheme: schema, host: c.host, owner });
}

/** Folder the clone creates from the address (last segment without `.git`, as the server does); `""` without a readable address. */
export function cloneFolder(url: string): string {
  return readRepoUrl(url)?.repo.split("/").at(-1) ?? "";
}

/** Scope where typed credentials can be stored: its value, its label, the account it would update, and `closed` when that account awaits verification (the server stores nothing there). */
interface ScopeChoice {
  readonly value: string;
  readonly label: string;
  readonly replaces: string | null;
  readonly closed: boolean;
}

/** Scopes where typed credentials can be stored for this repo, from the whole host down to the repo, and the one the server would take by default; `defaultScope` `null`: it would store nothing (repo at an unreadable address on a host that has an account, credentials sent in the clear to a public host), they then serve only this clone. */
export function credentialScopes(
  access: AccessClone,
  accounts: readonly CloneAccount[] | null | undefined,
): { choices: ScopeChoice[]; defaultScope: string | null } {
  if (access.state === "empty" || access.state === "invalid") return { choices: [], defaultScope: null };
  const bounded = boundedAccounts(accounts).filter((c) => serverKey(c.host, access.scheme) === access.host);
  const choices = scopeLevels(access.path).map((n) => {
    const existing = bounded.find((c) => c.path === pathForType(n, c.provider_type));
    return {
      value: n,
      label: accountTarget({ host: access.host, path: n }),
      replaces: existing ? accountName(existing) : null,
      closed: existing?.to_verify === true,
    };
  });
  const fallback = access.savable ? credentialScope(bounded, access) : null;
  // Default scope closed (account to verify): the nearest open one, most specific first.
  const rank = choices.findIndex((c) => c.value === fallback);
  if (fallback === null || rank < 0 || !choices[rank]?.closed) return { choices, defaultScope: fallback };
  const open = [...choices.slice(rank + 1), ...choices.slice(0, rank).reverse()].find((c) => !c.closed);
  return { choices, defaultScope: open?.value ?? null };
}

/** Last used of an account list; `null` if it is empty. */
function lastUsed<C extends CloneAccount>(accounts: readonly C[]): C | null {
  const usage = (c: CloneAccount): number => (typeof c.last_used === "number" ? c.last_used : 0);
  return accounts.reduce<C | null>((a, c) => (a === null || usage(c) > usage(a) ? c : a), null);
}

/** Account whose repos are offered on opening: the only one that can list them, else the last used; `null` without such an account. */
export function proposedAccount<C extends CloneAccount>(accounts: readonly C[] | null | undefined): C | null {
  return lastUsed(listableAccounts(accounts));
}

/** What git or a forge writes when credentials are missing or refused (in the sandbox, git cannot ask for them: "could not read Username"). */
const ACCESS_REFUSALS: readonly RegExp[] = [
  /authentication failed/iu,
  /could not read (?:username|password)/iu,
  /terminal prompts disabled/iu,
  /(?:invalid|bad) credentials/iu,
  /invalid username or password/iu,
  /access denied/iu,
  /^remote: unauthori[sz]ed/iu,
  /(?:returned error:|\bHTTP(?:\/[\d.]+)?) 40[13]\b/iu,
];

/** Error lines of git output: neither progress ("Enumerating objects: 403") nor a repo name not found says a refusal. */
function errorLines(message: string): string[] {
  return message
    .split(/[\r\n]+/u)
    .map((l) => l.trim())
    .filter((l) => l && !/objects:|\d+%|not found/iu.test(l));
}

/** Server a git refusal names (`fatal: Authentication failed for 'https://forge.lan/a.git/'`); `null` without one. */
export function refusingServer(message: string): string | null {
  return /'(https?:\/\/[^/'\s]+)/iu.exec(message)?.[1] ?? null;
}

/** Failure due to missing or refused credentials (not a relay refusal, 409): typing them may fix it. */
export function isAccessRefusal(status: number, message: string): boolean {
  return status !== 409 && errorLines(message).some((l) => ACCESS_REFUSALS.some((m) => m.test(l)));
}
