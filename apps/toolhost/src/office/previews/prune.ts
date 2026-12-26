// SPDX-License-Identifier: MIT
/** apps/toolhost/src/office/previews/prune.ts — the cache of the previews kept within its age and its sizes, the least recently used gone first; a file being made is left alone. */
import { lstat, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";

import { warnThrottled } from "@elpis/common";
import { configFile } from "@elpis/config";

import { fallbackUnlessAbsent, redactedCause, warnUnlessAbsent } from "../../redacted-cause";
import { cacheRoot, KEY_RE, MANIFEST, userCacheDir } from "./cache";
import { inTurn, isBusy } from "./turns";

const MB = 1024 * 1024;
const DAY_S = 86_400;
const HOUR_S = 3600;
/** Least time between two prunes of an account by the previews it makes. */
const PRUNE_INTERVAL_MS = 300_000;

interface Entry {
  readonly usedAt: number;
  readonly size: number;
  readonly path: string;
}

const namesIn = (folder: string): Promise<string[]> =>
  readdir(folder).catch(fallbackUnlessAbsent("office: listing a cache folder", []));

/** When a file or a folder was last changed, in seconds; null when it is gone. */
const changedAt = (name: string): Promise<number | null> =>
  stat(name).then(
    ({ mtimeMs }) => mtimeMs / 1000,
    fallbackUnlessAbsent("office: reading a cache date", null),
  );

async function sizeOf(folder: string): Promise<number> {
  const entries = await readdir(folder, { withFileTypes: true, recursive: true }).catch(
    fallbackUnlessAbsent("office: measuring a cache folder", []),
  );
  let total = 0;
  for (const entry of entries)
    if (!entry.isDirectory())
      try {
        total += (await lstat(path.join(entry.parentPath, entry.name))).size;
      } catch (error) {
        warnUnlessAbsent("office: measuring a cache file", error);
      }
  return total;
}

/** The previews of an account, dated by their manifest, else by their folder. */
async function entriesOf(account: string): Promise<Entry[]> {
  const entries: Entry[] = [];
  for (const name of await namesIn(account)) {
    if (!KEY_RE.test(name)) continue;
    const folder = path.join(account, name);
    const usedAt = (await changedAt(path.join(folder, MANIFEST))) ?? (await changedAt(folder));
    if (usedAt !== null) entries.push({ usedAt, size: await sizeOf(folder), path: folder });
  }
  return entries;
}

/** Removes a folder; false when it could not be. */
async function remove(folder: string): Promise<boolean> {
  try {
    await rm(folder, { recursive: true, force: true });
    return true;
  } catch (error) {
    warnThrottled("office: removing a cache folder", redactedCause(error));
    return false;
  }
}

/** Removes the previews used before `before`, then the oldest ones until the others fit in `most` bytes. */
async function shrink(entries: readonly Entry[], most: number, before: number): Promise<number> {
  let total = entries.reduce((sum, { size }) => sum + size, 0);
  let removed = 0;
  for (const { usedAt, size, path: folder } of entries.toSorted((a, b) => a.usedAt - b.usedAt)) {
    if (usedAt >= before && total <= most) break;
    const key = path.basename(folder);
    if (isBusy(key) || !(await inTurn(`key-${key}`, () => remove(folder)))) continue;
    total -= size;
    removed += 1;
  }
  return removed;
}

async function pruneAccount(account: string, now: number): Promise<number> {
  let removed = 0;
  for (const name of await namesIn(account)) {
    if (!name.startsWith(".tmp-")) continue;
    const folder = path.join(account, name);
    const since = await changedAt(folder);
    if (since !== null && now - since > HOUR_S && (await remove(folder))) removed += 1;
  }
  const { cache_user_mb, cache_ttl_days } = configFile().office_preview;
  return removed + (await shrink(await entriesOf(account), cache_user_mb * MB, now - cache_ttl_days * DAY_S));
}

/** Prunes every account, then the whole cache; says how many folders went. */
export async function pruneCache(now = Date.now() / 1000): Promise<number> {
  let users: string;
  try {
    users = path.join(cacheRoot(), "u");
  } catch (error) {
    warnThrottled("office: locating the cache root", redactedCause(error));
    return 0;
  }
  const accounts = (await namesIn(users)).map((name) => path.join(users, name));
  let removed = 0;
  for (const account of accounts) removed += await pruneAccount(account, now);
  const all = (await Promise.all(accounts.map(entriesOf))).flat();
  return removed + (await shrink(all, configFile().office_preview.cache_mb * MB, -Infinity));
}

const lastPrune = new Map<string, number>();

/** Prunes the account that just made a preview, unless it was done lately. */
export async function maybePruneUser(userDir: string): Promise<void> {
  const now = performance.now();
  if (now - (lastPrune.get(userDir) ?? -Infinity) < PRUNE_INTERVAL_MS) return;
  lastPrune.set(userDir, now);
  try {
    await pruneAccount(userCacheDir(userDir), Date.now() / 1000);
  } catch (error) {
    warnThrottled("office: pruning the previews of an account", redactedCause(error));
  }
}

/** Tests: the prune of an account can run again at once. */
export function resetPruneTimes(): void {
  lastPrune.clear();
}
