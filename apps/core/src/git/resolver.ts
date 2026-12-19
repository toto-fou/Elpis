// SPDX-License-Identifier: MIT
/** apps/core/src/git/resolver.ts — git credentials typed in the editor, stored in the vault for the repository's host, and import of the old `.git-credentials.json`. */
import { warnThrottled } from "@elpis/common";
import {
  coveringAccount,
  credentialScope,
  forgeOfHost,
  pathForType,
  readRepoUrl,
  readScope,
} from "@elpis/common/repo-url";
import type { Base } from "@elpis/db";

import { hoteExact } from "../secrets/portee";
import type { Acteur } from "../secrets/stockage";
import {
  awaitsVerification,
  createConnector,
  findForHost,
  PROVIDER_TYPES,
  updateConnector,
} from "./connectors";
import { parseLegacyEntry, parseLegacyFile } from "./legacy-credentials-schema";

/** Server and account type of the names the old file gives. */
const LEGACY_FORGES: Readonly<Record<string, readonly [string, string]>> = {
  github: ["github.com", "github"],
  gitlab: ["gitlab.com", "gitlab"],
  bitbucket: ["bitbucket.org", "bitbucket-cloud"],
};

/** Git account of the retained scope (`credentialScope`) refreshed (token in the vault, username given), else created (given type, detected, or gitea) (editor clone); its id, `null` without token or host, when nothing is to be stored, or when the account of this scope awaits verification. */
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
  const trimmed = token.trim();
  const r = readRepoUrl(target);
  if (!uid || !trimmed || !r?.repo) return null;
  const { accounts, unreadable } = await findForHost(base, uid, r);
  if (unreadable > 0) return null;
  const path = credentialScope(accounts, r, scope);
  if (path === null) return null;
  const existing = accounts.find((c) => c.path === pathForType(path, c.provider_type));
  if (existing !== undefined) {
    // Account imported from the sandbox, to verify: its type and API come from the agent, an entry at clone does not validate it.
    if (await awaitsVerification(base, existing)) return null;
    await updateConnector(base, uid, existing.id, { token: trimmed, username: username || null }, actor);
    return existing.id;
  }
  const given = providerType.toLowerCase();
  const type = PROVIDER_TYPES.includes(given)
    ? given
    : (coveringAccount(accounts, r)?.provider_type ?? forgeOfHost(r.host) ?? "gitea");
  return createConnector(
    base,
    uid,
    type,
    r.host,
    { token: trimmed, path, username: username || "", label: "auto" },
    actor,
  );
}

/** Git accounts created from the old sandbox file (which the agent can write), tokens in the vault to verify by the user (`unverified`, source `sandbox-file`): none serves before; an already present host is kept, an address that cannot be read or a host not `admitted` counted by `onRefused`; `-1` if the import fails (file kept). */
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
      const name = key.toLowerCase();
      const [server, type] = (Object.hasOwn(LEGACY_FORGES, name) && LEGACY_FORGES[name]) || ["", "generic"];
      const host = url ? readScope(url)?.host : server;
      if (!host || hoteExact(host) === null) {
        if (url) options.onRefused?.();
        continue;
      }
      const existing = await findForHost(base, uid, { scheme: "https", host });
      if (existing.accounts.length > 0 || existing.unreadable > 0) continue;
      if (options.admitted && !(await options.admitted(host))) {
        options.onRefused?.();
        continue;
      }
      await createConnector(
        base,
        uid,
        type,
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
