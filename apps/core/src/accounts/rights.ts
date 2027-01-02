// SPDX-License-Identifier: MIT
/** apps/core/src/accounts/rights.ts — the rules of the rights (`access_rules`, and config.json for those it keeps) and what they give an account, read again as soon as one changes. */
import { mkdirSync, statSync } from "node:fs";
import { dirname } from "node:path";

import { bestEffortDetached, HttpError, parseStoredJson, warnThrottled } from "@elpis/common";
import { configFile, desktopTargetsOf } from "@elpis/config";
import type { ConfigFile } from "@elpis/config";
import { EVERY, EVERYONE, resolveRight, RIGHTS, rightsSchema } from "@elpis/contracts";
import type { AccountRules, Right, Rights, Rules, RulesByHolder } from "@elpis/contracts";
import type { Base, Executeur } from "@elpis/db";
import { chargerConfigBac, resolveNetworkProfileIdFromSettings } from "@elpis/sandbox/shared";
import { z } from "zod";

import { journal } from "../journal";
import { t } from "../language";
import { advanceStamp, runtimePath } from "../runtime-files";

const log = journal("rights");

// ── Rules as they are stored ────────────────────────────────────────────────

/** What a rule that cannot be read gives: nothing; its quota is that of everyone. */
const CLOSED: Omit<Rights, "disk"> = {
  engines: [],
  manage_models: false,
  images: false,
  routines: false,
  network: "isolated",
  machines: [],
  model_choice: false,
  own_keys: [],
  office: false,
};

const closed = (right: Right) => (ctx: { error: { issues: readonly { message: string }[] } }) => {
  warnThrottled(`[rights] stored rule unreadable, closed: ${right}`, ctx.error.issues[0]?.message, log);
  return (CLOSED as Rules)[right];
};
const storedSchema = z.object(
  Object.fromEntries(
    RIGHTS.map((right) => {
      const kind: z.ZodType = rightsSchema.shape[right];
      return [right, kind.optional().catch(closed(right))];
    }),
  ),
) as unknown as z.ZodType<Rules>;

/** Rules of a stored text; one that does not read is closed, all of them when the text is no list of rules. */
function readRules(text: unknown): Rules {
  if (text === null || text === undefined) return {};
  try {
    return storedSchema.parse(parseStoredJson(String(text)));
  } catch (e) {
    warnThrottled("[rights] stored rules unreadable, all closed", e, log);
    return CLOSED;
  }
}

/** Rights of everyone: config.json keeps the last six, the table the others. */
export function everyoneRights(file: ConfigFile, stored: Rules = {}): Rights {
  const machines = desktopTargetsOf(file);
  const open = machines.filter((machine) => machine.access !== "list");
  return {
    engines: [EVERY],
    manage_models: true,
    network: "",
    model_choice: true,
    ...stored,
    images: file.image.groups.length === 0,
    routines: file.routines.groups.length === 0,
    disk: Math.max(0, file.app.sandbox_quota_mb),
    machines: open.length === machines.length ? [EVERY] : open.map((machine) => machine.name),
    own_keys: file.llm.allowed_provider_types,
    office: file.features["office_preview"] ?? true,
  };
}

/** Rules of a group; one that config.json names among the only groups allowed a feature has it. */
const groupRules = (file: ConfigFile, id: number, stored: Rules): Rules => ({
  ...(file.image.groups.includes(id) && { images: true }),
  ...(file.routines.groups.includes(id) && { routines: true }),
  ...stored,
});

/** Rules of an account; one that config.json names among the users of a machine drives it, with those open to everyone. */
function ownRules(file: ConfigFile, username: string, stored: Rules): Rules {
  const machines = desktopTargetsOf(file);
  if (!machines.some((machine) => machine.access === "list" && machine.allowed_users.includes(username)))
    return stored;
  const open = machines.filter((m) => m.access !== "list" || m.allowed_users.includes(username));
  return { machines: open.map((machine) => machine.name), ...stored };
}

/** Every rule by holder, those config.json gives by name included. */
export async function everyRule(x: Executeur, file: ConfigFile = configFile()): Promise<RulesByHolder> {
  const stored = new Map(
    (await x.all<{ holder: string; rules: string }>("SELECT holder, rules FROM access_rules")).map((row) => [
      row.holder,
      readRules(row.rules),
    ]),
  );
  const { [EVERYONE]: everyone = {}, ...all } = Object.fromEntries(stored);
  for (const { id } of await x.all<{ id: number }>('SELECT id FROM "groups"')) {
    const rules = groupRules(file, Number(id), stored.get(`group:${id}`) ?? {});
    if (Object.keys(rules).length) all[`group:${id}`] = rules;
  }
  const named = [...new Set(desktopTargetsOf(file).flatMap((machine) => machine.allowed_users))];
  if (named.length)
    for (const { id, username } of await x.all<{ id: number; username: string }>(
      `SELECT id, username FROM users WHERE username IN (${named.map(() => "?").join(",")})`,
      named,
    ))
      all[`user:${id}`] = ownRules(file, username, stored.get(`user:${id}`) ?? {});
  return { ...all, everyone: everyoneRights(file, everyone) };
}

/** Replaces the rules of a holder; none: the row goes. */
export async function writeRules(x: Executeur, holder: string, rules: Rules): Promise<void> {
  await x.run("DELETE FROM access_rules WHERE holder=?", [holder]);
  if (Object.keys(rules).length)
    await x.run("INSERT INTO access_rules(holder, rules) VALUES(?, ?)", [holder, JSON.stringify(rules)]);
}

/** Takes a deleted inference server out of the rules that name it; gives how many did. */
export async function forgetEngineRules(base: Base, key: string): Promise<number> {
  const count = await base.ecriture(async (x) => {
    const rows = await x.all<{ holder: string; rules: string }>(
      "SELECT holder, rules FROM access_rules WHERE rules LIKE ?",
      [`%${JSON.stringify(key)}%`],
    );
    for (const { holder, rules } of rows) {
      const { engines = [], ...others } = readRules(rules);
      await writeRules(x, holder, { ...others, engines: engines.filter((name) => name !== key) });
    }
    return rows.length;
  });
  rulesChanged(base);
  return count;
}

// ── What they give an account ───────────────────────────────────────────────

/** Rules of the groups of an account (`group_id`), of everyone (0) and its own (-1). */
const RULES_OF_ACCOUNT =
  "SELECT g.group_id AS group_id, r.rules AS rules FROM user_groups g " +
  "LEFT JOIN access_rules r ON r.holder = 'group:' || g.group_id WHERE g.user_id = ? " +
  "UNION ALL SELECT CASE WHEN holder = 'everyone' THEN 0 ELSE -1 END, rules FROM access_rules " +
  "WHERE holder IN ('everyone', ?)";

/** The rules that reach an account, as they are now; `account`: its row, when it has been read. */
export async function accountRules(
  x: Executeur,
  uid: number,
  account?: { username?: unknown; is_admin?: unknown },
): Promise<AccountRules> {
  const row = account ?? (await x.get("SELECT username, is_admin FROM users WHERE id=?", [uid]));
  const rows = await x.all<{ group_id: number; rules: unknown }>(RULES_OF_ACCOUNT, [uid, `user:${uid}`]);
  const file = configFile();
  const ofRow = (id: number) => readRules(rows.find((r) => Number(r.group_id) === id)?.rules);
  return {
    admin: Number(row?.is_admin) === 1,
    own: ownRules(file, String(row?.username ?? ""), ofRow(-1)),
    groups: rows.flatMap((r) =>
      Number(r.group_id) > 0 ? [groupRules(file, Number(r.group_id), readRules(r.rules))] : [],
    ),
    everyone: everyoneRights(file, ofRow(0)),
  };
}

const OPENNESS = ["bridge", "allowlist_ip", "none"];
/** The network profiles, the most open first. */
export const networksByOpenness = () =>
  chargerConfigBac().network_profiles.toSorted((a, b) => OPENNESS.indexOf(a.mode) - OPENNESS.indexOf(b.mode));

/** Network profile the rules impose on an account; empty: it chooses. */
export const imposedNetwork = (rules: AccountRules): string =>
  resolveRight(
    "network",
    rules,
    networksByOpenness().map((profile) => profile.id),
  ).value;

/** Network profile of the sandbox of an account: the imposed one, else the one it chose. */
export const networkProfileId = (rules: AccountRules, chosen: string): string =>
  resolveNetworkProfileIdFromSettings({
    forced_network_profile_id: imposedNetwork(rules),
    network_profile_id: chosen,
  });

// ── Recent rules ────────────────────────────────────────────────────────────

/** How long the rules of an account are kept when no change is announced (the tests change it). */
export const recentRulesSettings = { ttlMs: 3_000 };

interface Recent {
  readonly at: number;
  readonly stamp: bigint;
  readonly file: ConfigFile;
  readonly rules: AccountRules;
}
const caches = new WeakMap<Executeur, Map<number, Recent>>();
/** Accounts whose rules are being read again behind a caller that did not wait. */
const reading = new WeakMap<Executeur, Set<number>>();

function recentOf(x: Executeur): Map<number, Recent> {
  const known = caches.get(x) ?? new Map<number, Recent>();
  caches.set(x, known);
  return known;
}

/** File whose date tells every process that a rule or the groups of an account changed. */
function stampPath(): string {
  const path = `${runtimePath("engine_access", "ELPIS_ENGINE_ACCESS_DIR", "/tmp/elpis_engine_access")}/policies.stamp`;
  mkdirSync(dirname(path), { recursive: true });
  return path;
}

/** Date of the last change; without it, the rules live for their few seconds only. */
function currentStamp(): bigint {
  try {
    return statSync(stampPath(), { bigint: true }).mtimeNs;
  } catch (e) {
    log.debug({ err: e }, "[rights] date of the last change unreadable");
    return 0n;
  }
}

/** The rules or the groups of an account changed: every process reads them again. */
export function rulesChanged(x: Executeur): void {
  caches.delete(x);
  try {
    advanceStamp(stampPath());
  } catch (e) {
    log.debug({ err: e }, "[rights] change not announced to the other processes");
  }
}

const isRecent = (kept: Recent | undefined): kept is Recent =>
  kept !== undefined &&
  performance.now() - kept.at < recentRulesSettings.ttlMs &&
  kept.file === configFile() &&
  kept.stamp === currentStamp();

/** Answer of an access check that could not conclude: to retry, neither a 500 nor a refusal. */
export function accessUnchecked(what: string, e: unknown): HttpError {
  warnThrottled(`[rights] access not checked: ${what} unreadable`, e, log);
  return new HttpError(503, {
    code: "engine_unavailable",
    reason: "access_check_failed",
    message: t("server:engine_access.check_failed"),
  });
}

/** Rules of an account read now, and kept for the next calls. */
async function freshRules(x: Executeur, uid: number): Promise<AccountRules> {
  const read = { at: performance.now(), stamp: currentStamp(), file: configFile() };
  const rules = await accountRules(x, uid);
  recentOf(x).set(uid, { ...read, rules });
  return rules;
}

/** `accountRules`, a few seconds old at most when nothing changed; `accessUnchecked` when they cannot be read. */
export async function recentRules(x: Executeur, uid: number): Promise<AccountRules> {
  const kept = recentOf(x).get(uid);
  if (isRecent(kept)) return kept.rules;
  try {
    return await freshRules(x, uid);
  } catch (e) {
    throw accessUnchecked("rules", e);
  }
}

/** The last rules read for an account, for a caller that cannot wait: they are read again behind it when they are old. */
export function lastRules(x: Executeur, uid: number): AccountRules | undefined {
  const kept = recentOf(x).get(uid);
  const pending = reading.get(x) ?? new Set<number>();
  reading.set(x, pending);
  if (!isRecent(kept) && !pending.has(uid)) {
    pending.add(uid);
    bestEffortDetached("[rights] rules not read again", () =>
      freshRules(x, uid).finally(() => pending.delete(uid)),
    );
  }
  return kept?.rules;
}

/** What an account gets of a right; `accessUnchecked` when its rules cannot be read. */
export const rightOf = async <R extends Exclude<Right, "network">>(
  x: Executeur,
  uid: number,
  right: R,
): Promise<Rights[R]> => resolveRight(right, await recentRules(x, uid)).value;
