// SPDX-License-Identifier: MIT
/** apps/toolhost/src/files/git.ts — git of a sandbox run by its agent: local command, network through the authenticating relay, `pull`, repos of the sandbox; the connector token goes only to the EXACT host of its connector. */
import {
  adresseIpOuNul,
  dansReseau,
  hostname,
  ipv4Mappee,
  journalDe,
  parseNetwork,
  port,
  texteIp,
  trimEndChars,
  urlsplit,
  warnNameOnly,
} from "@elpis/common";
import type { AdresseIp, Reseau } from "@elpis/common";
import { readRepoUrl, serverKey } from "@elpis/common/repo-url";
import { PLAGES_LOCALES, PLAGES_METADONNEES } from "@elpis/sandbox/shared";
import type { ProfilReseau } from "@elpis/sandbox/shared";
import {
  adresseCritique,
  blockRemoteUrlReason,
  hostAddressesRecent,
  resoudreSysteme,
  surLaMachine,
} from "@elpis/security";
import type { HoteMachine, Resolveur, SousAgentHote } from "@elpis/security";

import { firstNames, nulFields, outputLines } from "../git/outputs";
import { AgentError } from "./agent";
import type { AgentClient, ResultatGitAgent } from "./agent";
import type { GitCredential } from "./git-credential-schema";
import { avecTicket, basicAuth, montrer, RECEIVE, UPLOAD } from "./relais-git";
import type { VerdictDepot } from "./relais-git";
import { parseRepoUrl, ruleCovers, profileGitRule, RelayRefused } from "@elpis/sandbox/shared";
import type { GitScope, GitRule } from "@elpis/sandbox/shared";

/** Relayed schemes (smart HTTP); `git://` has neither authentication nor relay. */
export const REMOTE_SCHEMES: readonly string[] = ["http", "https"];

/** `pull`: merge of what `git pull` would merge, in successive attempts. */
const PULL_MODES: Readonly<Record<string, readonly (readonly string[])[]>> = {
  "--ff-only": [["merge", "--ff-only"]],
  "--no-rebase": [["merge", "--no-edit"]],
  "--rebase": [["merge", "--ff-only"], ["rebase"]],
};

export class GitResult {
  returncode: number;
  stdout: string;
  stderr: string;
  truncated: boolean;
  timed_out: boolean;
  duration_ms: number;
  /** Requests the relay refused during the operation (reasons): a policy refusal, not an authentication failure. */
  refusals: string[];
  /** Entered credentials were requested by the upstream and sent to it (a successful operation validates them). */
  credentialsRequested = false;

  constructor(
    r: Partial<ResultatGitAgent> & { returncode: number; stdout: string; stderr: string },
    refusals: string[] = [],
  ) {
    this.returncode = r.returncode;
    this.stdout = r.stdout;
    this.stderr = r.stderr;
    this.truncated = r.truncated ?? false;
    this.timed_out = r.timed_out ?? false;
    this.duration_ms = r.duration_ms ?? 0;
    this.refusals = refusals;
  }

  get ok(): boolean {
    return this.returncode === 0;
  }
}

/** Account of a callback signed to the core (identity envelope): id and name; conversation and sub-agent of the tool call, which decide the vault policy (absent: the editor). */
export interface CallbackAccount {
  readonly user_id: number;
  readonly username: string;
  readonly chat_id?: string;
  readonly subagent?: SousAgentHote | null;
}

/** What the host asks the core (`ClientRappel`: /api/internal/git/*): it never opens the database; git credential and scopes of the git accounts, for the account of the signed envelope only. */
export interface GitSource {
  gitCredential(account: CallbackAccount, remoteUrl: string): Promise<GitCredential | null>;
  connectorScopes(account: CallbackAccount): Promise<GitScope[]>;
}

/** Protections of the network profile applied by the Git relay: local network, host machine, cloud metadata; `allowed`: `host[:port]` that escape the first two (servers chosen by the administrator). */
interface GitProtections {
  readonly local: boolean;
  readonly machine: boolean;
  readonly metadata: boolean;
  readonly allowed: ReadonlySet<string>;
}

const NO_PROTECTION: GitProtections = {
  local: false,
  machine: false,
  metadata: false,
  allowed: new Set(),
};
const networks = (l: readonly string[]): Reseau[] =>
  l.map((n) => parseNetwork(n)).filter((r): r is Reseau => r !== null);
const LOCAL_PROFILE_NETWORKS = networks(PLAGES_LOCALES);
const METADATA_NETWORKS = networks(PLAGES_METADONNEES);

/** Protections of an open profile for the Git relay; only the servers chosen by the administrator escape the "local network" and "host machine" protections. */
export function profileProtections(
  profile: Pick<ProfilReseau, "mode" | "block_metadata" | "block_lan" | "block_host">,
  rule: GitRule,
): GitProtections {
  const open = profile.mode === "bridge";
  const local = open && profile.block_lan;
  const machine = open && profile.block_host;
  const metadata = open && profile.block_metadata;
  if (!local && !machine && !metadata) return NO_PROTECTION;
  const allowed = new Set(rule.access === "servers" ? rule.scopes.map((p) => p.host) : []);
  return { local, machine, metadata, allowed };
}

/** Guard of a remote repo: reason for a refusal, or validated addresses to reach. */
export type RepoGuard = (url: string) => Promise<VerdictDepot>;

/** `git <args>` in `cwd` (relative to /work); `passive`: probe (a stopped container is left as it is, `container_down`). */
export async function run(
  agent: AgentClient,
  cwd: string,
  args: Iterable<string>,
  o: { timeoutS?: number; maxOut?: number; env?: Record<string, string>; passive?: boolean } = {},
): Promise<GitResult> {
  return new GitResult(
    await agent.git(cwd, [...args], {
      timeoutS: o.timeoutS ?? 60,
      maxOut: o.maxOut ?? 1 << 20,
      ...(o.env ? { env: o.env } : {}),
      passive: o.passive ?? false,
    }),
  );
}

/** Files that a diff or a log names, whatever their names; `null` when git knows no such commit. A submodule is left out: its folder keeps its files. */
async function filesNamed(
  agent: AgentClient,
  cwd: string,
  command: "diff" | "log",
  which: readonly string[],
  paths: readonly string[] = [],
): Promise<string[] | null> {
  const names = ["--name-only", "--no-renames", "--ignore-submodules", "-z"];
  const r = await run(agent, cwd, [command, ...names, ...which, "--", ...paths], { maxOut: 16 << 20 });
  // From a list cut short, a file would be lost without a word.
  if (r.truncated || (!r.ok && r.returncode !== 128))
    throw new AgentError("bad_response", `git ${command}: ${r.stderr.trim() || "too many files"}`);
  return r.ok ? nulFields(r.stdout) : null;
}

/** Files on disk that git does not track and that writing `paths` would replace; `ignored`: only those it ignores, for a command that keeps the others. */
export async function untrackedAt(
  agent: AgentClient,
  cwd: string,
  paths: readonly string[],
  ignored = false,
): Promise<string[]> {
  const folders = new Set(
    paths.flatMap((p) => [...p.matchAll(/\//gu)].map((slash) => p.slice(0, slash.index))),
  );
  const places = [...paths, ...folders];
  const which = ignored ? ["--ignored", "--exclude-standard"] : [];
  const args = ["--literal-pathspecs", "ls-files", "--others", "-z", ...which, "--"];
  const found: string[] = [];
  // By batches: the sandbox agent takes 4096 arguments at most, and 10,000 places.
  for (let i = 0; i < places.length; i += 1000) {
    const batch = places.slice(i, i + 1000);
    const entries = await agent.stat(batch.map((p) => (cwd ? `${cwd}/${p}` : p)));
    // A folder where one is needed is no obstacle, a link to a folder is.
    const there = batch.filter((p, n) => {
      const e = entries[n];
      return e !== undefined && e.kind !== "missing" && !(e.kind === "dir" && !e.link && folders.has(p));
    });
    if (!there.length) continue;
    const r = await run(agent, cwd, [...args, ...there], { maxOut: 8 << 20 });
    if (!r.ok) throw new AgentError("bad_response", `git ls-files: ${r.stderr.trim()}`);
    found.push(...nulFields(r.stdout));
  }
  return found;
}

/** Same files, where `git diff <which>` names what a command writes back (a restore, a stash, a reset). */
export async function untrackedInPlaceOf(
  agent: AgentClient,
  cwd: string,
  which: readonly string[],
  o: { paths?: readonly string[]; ignored?: boolean } = {},
): Promise<string[]> {
  return untrackedAt(agent, cwd, (await filesNamed(agent, cwd, "diff", which, o.paths)) ?? [], o.ignored);
}

/** What a commit has and the index does not. */
export const NOT_IN_INDEX = ["--cached", "--diff-filter=D"] as const;
/** The last stash. */
export const STASH = "stash@{0}";

/** Same files, where a merge of `target` writes (`brings`: the diff of what it brings): git spares none it ignores. */
export async function overwrittenBy(
  agent: AgentClient,
  cwd: string,
  target: string,
  brings: readonly string[] = [`HEAD...${target}`],
): Promise<string[]> {
  const absent = (await filesNamed(agent, cwd, "diff", [...NOT_IN_INDEX, target])) ?? [];
  if (!absent.length) return [];
  // A file that only this side removed does not come back; on a branch without a commit, they all come.
  const brought = new Set((await filesNamed(agent, cwd, "diff", ["--diff-filter=d", ...brings])) ?? absent);
  return untrackedAt(
    agent,
    cwd,
    absent.filter((p) => brought.has(p)),
  );
}

/** Same files, where applying the last stash writes. */
export const overwrittenByStash = (agent: AgentClient, cwd: string): Promise<string[]> =>
  overwrittenBy(agent, cwd, STASH, [`${STASH}^1`, STASH]);

/** Same files, where a rebase on `target` writes: what it has, then what each replayed commit had; none when there is nothing to replay on. */
export async function overwrittenByRebase(
  agent: AgentClient,
  cwd: string,
  target: string,
): Promise<string[]> {
  if ((await run(agent, cwd, ["merge-base", "--is-ancestor", target, "HEAD"])).ok) return [];
  const names = await Promise.all([
    filesNamed(agent, cwd, "diff", [...NOT_IN_INDEX, target]),
    filesNamed(agent, cwd, "log", ["--format=", "--diff-filter=d", `${target}..HEAD`]),
  ]);
  return untrackedAt(agent, cwd, [...new Set(names.flatMap((n) => n ?? []))]);
}

/** Refusal of a command that would replace files git does not track. */
export const overwriting = (files: readonly string[]): string =>
  `Git does not track these files and would overwrite them: ${firstNames(files)}. Move or rename them first.`;

/** Anti-SSRF guard of a repo (`critical_only`: LAN allowed, loopback and metadata not), then loopback, link-local and the container networks of the machine (the sandboxes) refused for ANY host, encapsulated IPv4 included; addresses kept for the connection. */
export async function repoGuard(
  url: string,
  resolve: Resolveur = resoudreSysteme,
  machine: () => Promise<HoteMachine> = () => hostAddressesRecent(),
  protections: GitProtections = NO_PROTECTION,
): Promise<VerdictDepot> {
  const h = await machine();
  let seen: string[] | null = null;
  const reason = await blockRemoteUrlReason(url, {
    allowSchemes: REMOTE_SCHEMES,
    criticalOnly: true,
    resoudre: async (h, p) => (seen = await resolve(h, p)),
  });
  if (reason) return { motif: reason, adresses: null };
  const p = urlsplit(url.trim());
  const host = (hostname(p) ?? "").toLowerCase();
  const n = port(p);
  const shielded = protections.local || protections.machine || protections.metadata;
  const scheme = p.scheme === "https" ? "https" : "http";
  const key = serverKey(n ? `${host.includes(":") ? `[${host}]` : host}:${n}` : host, scheme);
  const exempt = [...protections.allowed].some((x) => serverKey(x, scheme) === key);
  const refused = (ip: AdresseIp): boolean => {
    const m = surLaMachine(ip, h);
    if (adresseCritique(ip) || m.conteneurs) return true;
    const v4 = ipv4Mappee(ip) ?? ip;
    const inside = (r: Reseau): boolean => r.version === v4.version && dansReseau(v4, r);
    // Shielded profile: no IPv6, as in the sandbox and for the browser relay.
    if (shielded && v4.version === 6) return true;
    if (protections.metadata && METADATA_NETWORKS.some(inside)) return true;
    if (exempt) return false;
    return (protections.machine && m.adresse) || (protections.local && LOCAL_PROFILE_NETWORKS.some(inside));
  };
  const literal = adresseIpOuNul(host);
  if (literal !== null)
    return refused(literal)
      ? { motif: `blocked_ip (${texteIp(literal)})`, adresses: null }
      : { motif: null, adresses: null };
  if (seen === null) {
    try {
      seen = await resolve(host, port(p) || null);
    } catch (e) {
      warnNameOnly("[git] host not resolved, refused", e);
      return { motif: "unresolvable_host", adresses: null };
    }
  }
  if (shielded) {
    const v4 = seen.filter((raw) => {
      const ip = adresseIpOuNul(raw);
      return ip !== null && (ipv4Mappee(ip) ?? ip).version === 4;
    });
    if (v4.length === 0) return { motif: "ipv6_only", adresses: null };
    seen = v4;
  }
  for (const raw of seen) {
    const ip = adresseIpOuNul(raw);
    if (ip !== null && refused(ip)) return { motif: `resolves_to_blocked (${texteIp(ip)})`, adresses: null };
  }
  return { motif: null, adresses: seen };
}

/** Reason for refusing a remote repo, `null` when it is allowed. */
export async function remoteBlockReason(url: string): Promise<string | null> {
  return (await repoGuard(url)).motif;
}

/** (username, token) of the git account of the EXACT host of the repo (returned by the core to the signed account), otherwise `["", ""]`; a credential of another host is dropped. */
export async function credential(
  source: GitSource,
  account: CallbackAccount,
  url: string,
): Promise<[string, string]> {
  let cred: GitCredential | null;
  try {
    cred =
      account.user_id && account.username
        ? await source.gitCredential({ ...account, user_id: Math.trunc(account.user_id) }, url)
        : null;
  } catch (e) {
    journalDe("git").warn(
      `[git] connector not resolved for ${montrer(url)}: ${e instanceof Error ? e.name : "error"}`,
    );
    cred = null;
  }
  if (cred === null) return ["", ""];
  const expected = readRepoUrl(url)?.host;
  if (cred.host.toLowerCase() !== expected) {
    journalDe("git").warn(`[git] credential dropped: connector of a host other than ${expected ?? "?"}`);
    return ["", ""];
  }
  return [cred.username ?? "", cred.token];
}

const LEGACY_FILE = ".git-credentials.json";
const legacySeen = new Set<number>();
const namelessSeen = new Set<number>();

/** Reply of a `LegacyImport`: hosts without a registered connector were refused, the file is kept with no new attempt in this process. */
export const IMPORT_KEPT = -2;

/** Import of a legacy `.git-credentials.json` into the account's connectors (core database, account of the signed envelope): number created, `-1` if the import failed, `IMPORT_KEPT` if hosts were refused. */
export type LegacyImport = (
  account: { readonly user_id: number; readonly username: string },
  data: Buffer,
) => Promise<number>;
let legacyImport: LegacyImport | null = null;

/** Port of the core's internal route (POST /api/internal/git/legacy-credentials); absent: file kept, as with an unavailable database. */
export function installLegacyImport(f: LegacyImport | null): void {
  legacyImport = f;
}

/** Once per process and account, the legacy `/work/.git-credentials.json` is imported then removed (with its `.imported` trace), kept if hosts are refused; without an account name (envelope), nothing is touched. */
export async function importLegacyCredentials(agent: AgentClient, uid: number, username = ""): Promise<void> {
  if (!uid || legacySeen.has(uid)) return;
  if (!username) {
    if (!namelessSeen.has(uid))
      journalDe("git").warn(`[git] legacy credentials not imported: name of account ${uid} unknown`);
    namelessSeen.add(uid);
    return;
  }
  try {
    await agent.fsop("remove", { path: LEGACY_FILE + ".imported", missing_ok: true });
  } catch (e) {
    if (!(e instanceof AgentError)) throw e;
    journalDe("git").warn(`[git] .imported trace not removed (account ${uid})`);
  }
  let data: Buffer;
  try {
    data = (await agent.read(LEGACY_FILE, { maxBytes: 1 << 20 })).data;
  } catch (e) {
    if (!(e instanceof AgentError)) throw e;
    if (["not_found", "is_dir", "not_file", "too_large", "denied", "outside_root"].includes(e.code))
      legacySeen.add(uid);
    return;
  }
  let n: number;
  try {
    n = legacyImport === null ? -1 : await legacyImport({ user_id: uid, username }, data);
  } catch {
    n = -1;
  }
  if (n === IMPORT_KEPT) {
    legacySeen.add(uid);
    journalDe("git").warn(
      `[git] ${LEGACY_FILE} kept: host(s) without a registered connector (account ${uid})`,
    );
    return;
  }
  if (n < 0) return;
  legacySeen.add(uid);
  try {
    await agent.fsop("remove", { path: LEGACY_FILE, missing_ok: true });
  } catch (e) {
    if (!(e instanceof AgentError)) throw e;
    journalDe("git").warn(`[git] ${LEGACY_FILE} not removed (account ${uid})`);
  }
}

/** Tests: forgets the accounts already seen by `importLegacyCredentials`. */
export function forgetLegacySeen(): void {
  legacySeen.clear();
  namelessSeen.clear();
}

/** URL(s) of the remote (`push`: those of the push). */
export async function remoteUrls(
  agent: AgentClient,
  cwd: string,
  remote: string,
  o: { push?: boolean } = {},
): Promise<string[]> {
  const r = await run(agent, cwd, ["remote", "get-url", "--all", ...(o.push ? ["--push"] : []), remote], {
    timeoutS: 10,
    maxOut: 1 << 16,
  });
  const lines = r.ok ? outputLines(r.stdout) : [];
  return lines.map((x) => x.trim()).filter(Boolean);
}

/** The single URL of the remote, otherwise `RelayRefused` (absent, or several URLs: one repo per operation). */
export async function remoteUrl(
  agent: AgentClient,
  cwd: string,
  remote: string,
  o: { push?: boolean } = {},
): Promise<string> {
  const urls = await remoteUrls(agent, cwd, remote, o);
  if (!urls.length) throw new RelayRefused("no_remote", `remote '${remote}' not found`);
  if (urls.length > 1)
    throw new RelayRefused(
      "multiple_urls",
      `remote '${remote}' has several URLs, which the relay does not support`,
    );
  return urls[0] as string;
}

/** Credentials a person ENTERED for a server (`origin`: `scheme://host[:port]`): sent to it alone, and only in answer to a 401. */
export interface EnteredCredentials {
  readonly user: string;
  readonly token: string;
  readonly origin: string;
}

/** Address of the relay in a message of git, where the sandbox agent leaves it (without a final slash). */
const RELAY_ADDRESS = /\bhttp:\/\/127\.0\.0\.1:\d+(?=')/gu;

export interface NetworkOptions {
  readonly uid: number;
  /** Account name (signed envelope of the callbacks: git credential of the account, import of the legacy credentials); absent: neither. */
  readonly username?: string;
  /** Conversation and sub-agent of the tool call, signed with the account (vault policy); absent: the editor. */
  readonly chat_id?: string;
  readonly subagent?: SousAgentHote | null;
  readonly url: string;
  readonly source: GitSource;
  /** Refs allowed for the push; absent: fetch, clone, ls-remote. */
  readonly pushRefs?: Iterable<string>;
  readonly auth?: EnteredCredentials;
  readonly timeoutS?: number;
  readonly maxOut?: number;
  readonly guard?: RepoGuard;
  /** Identity of the commits the command would create (merge of a `pull`): `GIT_AUTHOR_*` and `GIT_COMMITTER_*` only, the agent refuses the rest. */
  readonly env?: Record<string, string>;
}

/** Signed account of a network operation: id, name, conversation and sub-agent of the call. */
function networkAccount(o: NetworkOptions): CallbackAccount {
  return {
    user_id: Math.trunc(o.uid),
    username: o.username ?? "",
    ...(o.chat_id ? { chat_id: o.chat_id } : {}),
    ...(o.subagent ? { subagent: o.subagent } : {}),
  };
}

/** Network git command to the single `url`, through the relay; credentials entered for its server, otherwise those of the connector of the exact host. */
export async function runNetwork(
  agent: AgentClient,
  cwd: string,
  args: Iterable<string>,
  o: NetworkOptions,
): Promise<GitResult> {
  const timeoutS = o.timeoutS ?? 120;
  const account = networkAccount(o);
  // URL read first: a malformed one keeps its reason; the rule, the guard and the account are asked about the address the relay joins.
  const [origin] = parseRepoUrl(o.url);
  const url = readRepoUrl(o.url)?.url ?? o.url;
  // Git rule of the profile read once, in the context of the call, then applied before any guard, at each relay request.
  const profile = agent.sandbox.networkProfile;
  const rule = await profileGitRule(profile, () => o.source.connectorScopes(account)).catch((e: unknown) => {
    warnNameOnly("[git] scopes of the Git accounts unavailable", e);
    throw new RelayRefused("git_accounts_unavailable", "the user's Git accounts cannot be read: try again.");
  });
  const ssrfGuard: RepoGuard =
    o.guard ?? ((u) => repoGuard(u, undefined, undefined, profileProtections(profile, rule)));
  const guard: RepoGuard = async (u) =>
    ruleCovers(rule, u) ? ssrfGuard(u) : { motif: `git_rule (${rule.access})`, adresses: null };
  const verdict = await guard(url);
  if (verdict.motif?.startsWith("git_rule"))
    throw new RelayRefused(
      "git_rule",
      rule.access === "accounts"
        ? "repository refused: none of the user's Git accounts covers it; the user can add one in Settings › Secrets › Git accounts, or ask the administrator."
        : "repository refused: this repository is not allowed for this sandbox; only the administrator can allow it.",
    );
  if (verdict.motif)
    throw new RelayRefused("blocked_remote", `repository refused (SSRF protection): ${verdict.motif}`);
  await importLegacyCredentials(agent, o.uid, o.username ?? "");
  const entered = o.auth?.token && o.auth.origin === origin ? o.auth : null;
  const [user, token] = entered ? [entered.user, entered.token] : await credential(o.source, account, url);
  const service = o.pushRefs === undefined ? UPLOAD : RECEIVE;
  let d: ResultatGitAgent | null = null;
  let refusals: string[] = [];
  let requested = false;
  await avecTicket(
    agent.relayDir,
    {
      uid: o.uid,
      url: o.url,
      service,
      refs: o.pushRefs ?? [],
      dureeS: timeoutS + 60,
      auth: token ? basicAuth(user, token) : "",
      authOnChallenge: entered !== null,
      garde: () => guard(url),
    },
    async (relay, relayRefusals, challenged) => {
      d = await agent.git(cwd, [...args], {
        timeoutS,
        maxOut: o.maxOut ?? 1 << 20,
        ...(o.env ? { env: o.env } : {}),
        relay: { socket: relay.socket, ticket: relay.ticket, origin: relay.origin },
      });
      refusals = [...new Set(relayRefusals)];
      requested = entered !== null && challenged();
    },
  );
  const r = new GitResult(d as unknown as ResultatGitAgent, refusals);
  r.credentialsRequested = requested;
  r.stderr = r.stderr.replace(RELAY_ADDRESS, origin);
  if (refusals.length && !r.ok)
    r.stderr = (trimEndChars(r.stderr, "\n") + "\n" + refusals.join("\n")).replace(/^\n+/u, "");
  return r;
}

/** `pull`: fetch through the relay then a local merge of the branch (`FETCH_HEAD`) or of the upstream (`@{upstream}`); remote ".": merge only, of a local branch. */
export async function pull(
  agent: AgentClient,
  cwd: string,
  remote: string,
  branch = "",
  mode = "--ff-only",
  o: Omit<NetworkOptions, "url" | "pushRefs">,
): Promise<GitResult> {
  const attempts = PULL_MODES[mode];
  if (attempts === undefined || !Object.hasOwn(PULL_MODES, mode))
    throw new Error(`git pull: unsupported mode ${mode}`);
  const timeoutS = o.timeoutS ?? 120;
  const maxOut = o.maxOut ?? 1 << 20;
  let f: GitResult;
  if (remote === ".") f = new GitResult({ returncode: 0, stdout: "", stderr: "" });
  else {
    const url = await remoteUrl(agent, cwd, remote);
    // A tag can bear the name of the branch; a followed branch deleted on the remote goes, else nothing would tell.
    const what = branch ? [remote, `refs/heads/${branch}`] : ["--prune", remote];
    f = await runNetwork(agent, cwd, ["fetch", "--no-recurse-submodules", ...what], {
      ...o,
      url,
      timeoutS,
      maxOut,
    });
    if (!f.ok) return f;
  }
  const fetched = remote === "." ? `refs/heads/${branch}` : "FETCH_HEAD";
  const target = branch ? fetched : "@{upstream}";
  const lost = await (mode === "--rebase" ? overwrittenByRebase : overwrittenBy)(agent, cwd, target);
  if (lost.length) {
    const stderr = `${f.stderr}error: ${overwriting(lost)}\n`;
    return new GitResult({ returncode: 1, stdout: f.stdout, stderr, duration_ms: f.duration_ms });
  }
  let last: GitResult | null = null;
  for (const attempt of attempts) {
    last = await run(agent, cwd, [...attempt, target], {
      timeoutS,
      maxOut,
      ...(o.env ? { env: o.env } : {}),
    });
    if (last.ok || last.timed_out) break;
  }
  const l = last as GitResult;
  return new GitResult({
    returncode: l.returncode,
    stdout: f.stdout + l.stdout,
    stderr: f.stderr + l.stderr,
    truncated: f.truncated || l.truncated,
    timed_out: l.timed_out,
    duration_ms: f.duration_ms + l.duration_ms,
  });
}

const NOT_WALKED = ["node_modules", "__pycache__", ".venv", "venv"];

/** Repos (a folder holding `.git`) up to `depth` levels under /work, root excluded, a repo inside a repo dropped; sorted, `limit` at most. */
export async function findRepos(
  agent: AgentClient,
  o: { depth?: number; limit?: number; passive?: boolean } = {},
): Promise<string[]> {
  const listing = await agent.list("", {
    depth: (o.depth ?? 3) + 1,
    maxEntries: 20000,
    hidden: true,
    prune: [".git"],
    exclude: NOT_WALKED,
    nameContains: ".git",
    deadlineS: 10,
    passive: o.passive ?? false,
  });
  const repos = new Set<string>();
  for (const e of listing.entries) {
    const p = e.path;
    const i = p.lastIndexOf("/");
    if (i < 0 || p.slice(i + 1) !== ".git") continue;
    if (e.kind === "dir" || e.kind === "file") repos.add(p.slice(0, i));
  }
  const sorted = [...repos].sort();
  const tops = sorted.filter((d) => !sorted.some((x) => d.startsWith(x + "/")));
  return tops.slice(0, o.limit ?? 50);
}
