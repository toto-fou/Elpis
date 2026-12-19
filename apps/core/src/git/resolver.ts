// SPDX-License-Identifier: MIT
/** apps/core/src/git/resolver.ts — git credentials typed in the editor, stored in the vault for the repository's host, and import of the old `.git-credentials.json`. */
import { hostname, urlsplit, warnThrottled } from "@elpis/common";
import type { Base } from "@elpis/db";

import { cheminCouvre, cheminDepot, hoteExact } from "../secrets/portee";
import type { Acteur } from "../secrets/stockage";
import {
  awaitsVerification,
  coveringAccount,
  createConnector,
  findForHost,
  joinedHost,
  pathForType,
  PROVIDER_TYPES,
  repoPathOfUrl,
  updateConnector,
} from "./connectors";
import type { ConnectorRow } from "./connector-row-schema";
import { defaultProviderType, detectProvider, normalizeHost } from "./detection";
import { parseLegacyEntry, parseLegacyFile } from "./legacy-credentials-schema";

const CANONICAL_HOST: Readonly<Record<string, string>> = {
  github: "github.com",
  gitlab: "gitlab.com",
  bitbucket: "bitbucket.org",
};

/** Lowercase host and detected provider of a repo URL or bare `host[:port]`; for a URL, the host git joins, else `""`. */
function hostAndProvider(target: string): [string, string] {
  const info = detectProvider(target || "");
  if (info?.host) return [joinedHost(target, info.host.toLowerCase()), info.provider];
  return [(normalizeHost(target) || "").toLowerCase(), "unknown"];
}

/** Scope where to store credentials typed at clone, in the URL's case: the requested one if it covers the repository; else the one of the account with a path that covers it, the whole host if no account has one, or the repository's parent when an account already holds the whole host; `null` (nothing is stored) when the repository is unreadable and the whole host already has its account, never replaced by default. */
export function enteredCredentialsScope(
  accounts: readonly ConnectorRow[],
  path: string | null,
  requested?: string | null,
): string | null {
  const prefix = (segments: number): string => (path ?? "").split("/").slice(0, segments).join("/");
  const wanted = typeof requested === "string" ? cheminDepot(requested) : null;
  if (wanted === "") return "";
  if (wanted !== null && cheminCouvre(wanted.toLowerCase(), path === null ? null : path.toLowerCase()))
    return prefix(wanted.split("/").length);
  if (path === null) return accounts.some((c) => c.path === "") ? null : "";
  const covering = coveringAccount(accounts, path);
  if (covering === undefined) return "";
  return prefix(covering.path ? covering.path.split("/").length : path.split("/").length - 1);
}

/** Git account of the retained scope (`enteredCredentialsScope`) refreshed (token in the vault, username given), else created (given type, detected, or gitea) (editor clone); its id, `null` without token or host, when nothing is to be stored, or when the account of this scope awaits verification. */
export async function saveGitCredential(
  base: Base,
  uid: number,
  target: string,
  username: string,
  token: string,
  providerType: string,
  actor: Acteur,
  scope?: string | null,
): Promise<number | null> {
  if (!(uid && token && token.trim())) return null;
  const [host, detected] = hostAndProvider(target);
  if (!host) return null;
  const trimmed = token.trim();
  const { accounts, unreadable } = await findForHost(base, uid, host);
  if (unreadable > 0) return null;
  const path = enteredCredentialsScope(accounts, repoPathOfUrl(target), scope);
  if (path === null) return null;
  const existing = accounts.find((c) => c.path === pathForType(path, c.provider_type));
  if (existing !== undefined) {
    // Account imported from the sandbox, to verify: its type and API come from the agent, an entry at clone does not validate it.
    if (await awaitsVerification(base, existing)) return null;
    await updateConnector(base, uid, existing.id, { token: trimmed, username: username || null }, actor);
    return existing.id;
  }
  let type = (providerType || "").toLowerCase().trim();
  if (!PROVIDER_TYPES.includes(type)) {
    const det = defaultProviderType(detected);
    type = det !== "generic" ? det : "gitea";
  }
  return createConnector(
    base,
    uid,
    type,
    host,
    { token: trimmed, path, username: username || "", label: "auto" },
    actor,
  );
}

/** Git accounts created from the old sandbox file (which the agent can write), tokens in the vault to verify by the user (`unverified`, source `sandbox-file`): none serves before; an already present host is kept, a host not `admitted` counted by `onRefused`; `-1` if the import fails (file kept). */
export async function importLegacyGitCredentials(
  base: Base,
  uid: number,
  data: Buffer,
  actor: Acteur,
  options: { admitted?: (host: string) => Promise<boolean>; onRefused?: () => void } = {},
): Promise<number> {
  if (!uid) return 0;
  let entries: unknown;
  try {
    entries = JSON.parse(new TextDecoder("utf-8", { ignoreBOM: true }).decode(data));
  } catch (e) {
    if (e instanceof SyntaxError) return 0;
    throw e;
  }
  const file = parseLegacyFile(entries);
  if (file === null) return 0;
  try {
    // Every entry is read before any account is created: one that is refused leaves nothing created.
    const parsed = Object.keys(file).map((key) => [key, parseLegacyEntry(file[key])] as const);
    let created = 0;
    for (const [key, entry] of parsed) {
      if (entry === null) continue;
      const { token, url } = entry;
      if (!token) continue;
      const provider = key.toLowerCase();
      const host = url
        ? (hostname(urlsplit(url)) ?? "").toLowerCase()
        : Object.hasOwn(CANONICAL_HOST, provider)
          ? (CANONICAL_HOST[provider] as string)
          : "";
      if (!host || hoteExact(host) === null) continue;
      const existing = await findForHost(base, uid, host);
      if (existing.accounts.length > 0 || existing.unreadable > 0) continue;
      if (options.admitted && !(await options.admitted(host))) {
        options.onRefused?.();
        continue;
      }
      await createConnector(
        base,
        uid,
        defaultProviderType(provider),
        host,
        {
          token,
          username: entry.user,
          label: "imported",
          source: "sandbox-file",
        },
        actor,
      );
      created += 1;
    }
    return created;
  } catch (e) {
    warnThrottled("[git] sandbox file import", e);
    return -1;
  }
}
