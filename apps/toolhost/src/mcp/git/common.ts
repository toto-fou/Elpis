// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/git/common.ts — shared base of the git tool family: envelopes, argument guards, the account's repo, git run by the sandbox agent and through the relay, branches and repo policy. */
import { randomBytes } from "node:crypto";

import type { Dict } from "@elpis/common";
import {
  matchesWildcard,
  journalDe,
  parseJsonNonFinite,
  safeSlice,
  trimChars,
  trimEndChars,
  warnThrottled,
} from "@elpis/common";
import { config } from "@elpis/config";
import { RelayRefused } from "@elpis/sandbox/shared";
import { AgentError } from "../../files";
import type { CallbackAccount, GitResult, GitSource } from "../../files";
import { err, ok } from "@elpis/mcp-tools";
import type { ContexteAppel } from "@elpis/mcp-tools";
import { current, lireSousAgent, userIdFor } from "@elpis/security";
import type { SousAgentHote } from "@elpis/security";

import { agentEnAnglais, enAnglais, strErreurAnglais } from "../anglais";
import type { Espace } from "../espace";
import { defaultBranch, isBranchName } from "../../git/branches";
import type { RunGit } from "../../git/branches";
import { redactedCause } from "../../redacted-cause";
import { ToolRefusal } from "../../tool-refusal";
import { noterHistoriqueIndisponible } from "../changements";
import { parseGitPolicyFile } from "./git-policy-schema";

/** `TIMEOUT`: LOCAL git commands (the network has its own, 120 s), read once. */
export const TIMEOUT = Math.max(5, Math.trunc(Number(config.GIT_TOOL_TIMEOUT_S) || 60));
const MAX_OUT = 20_000;
export const MAX_FILE_READ = 1_500_000;
export const MAX_FILE_WRITE = 400_000;
export const MAX_FILES = 2000;
const BAD_CHARS = ";|&><`$\n\r";
const READONLY_SUBS: ReadonlySet<string> = new Set([
  "status",
  "diff",
  "log",
  "show",
  "branch",
  "rev-parse",
  "rev-list",
  "describe",
  "ls-files",
  "grep",
  "blame",
  "tag",
  "remote",
  "stash",
  "config",
  "diff-tree",
  "shortlog",
]);
export const USER_GIT_SUBDIR = "git_repos";
const DEFAULT_PROTECTED_BRANCHES: readonly string[] = [
  "main",
  "master",
  "develop",
  "dev",
  "trunk",
  "staging",
  "prod",
  "production",
  "release/*",
  "hotfix/*",
];
const DEFAULT_AGENT_BRANCH_PREFIXES: readonly string[] = [
  "agent/",
  "ai/",
  "claude/",
  "fix/agent-",
  "feature/agent-",
];
export const INIT_SCAFFOLD_MSG = "chore: initialize repository";

/** Message of a carried error (AgentError: `code: message`). */
export function strExc(e: unknown): string {
  return e instanceof Error ? strErreurAnglais(e) : String(e);
}

/** Messages whose head is not a short code → stable code. */
const GIT_CODES: readonly (readonly [RegExp, string])[] = [
  [/^target\b.*\brequired\b/u, "target_required"],
  [/^repo must be a RELATIVE path/u, "repo_not_relative"],
  [/^repo path may not contain '\.\.'/u, "repo_traversal"],
  [/codec can't encode|not encodable as UTF-8/u, "invalid_text"],
];

/** Head of a message (before `:`, ` —`, ` (`, a quote or a sentence end): where its data begins. */
const MESSAGE_HEAD_END = /:|\s[—–]|\s\(|['"`«]|\.(?:\s|$)/u;

/** Stable code without data: table, otherwise head of the message in `[a-z0-9_]`, 40 at most. */
export function gitErrorCode(text: string): string {
  for (const [re, code] of GIT_CODES) if (re.test(text)) return code;
  const head = (text.split(MESSAGE_HEAD_END, 1)[0] ?? "").toLowerCase().replace(/[^a-z0-9]+/gu, "_");
  const code = trimEndChars(trimChars(head, "_").slice(0, 40), "_");
  return code || "git_error";
}

/** Error envelope: stable code (`gitErrorCode`), message as is, advice in `fix`. */
export function gitError(text: string, hint = "", kw: Dict = {}): Dict {
  return err(gitErrorCode(text), text, { fix: hint || null, ...kw });
}

/** Cuts at `n` characters with an honest marker. */
export function truncate(s: string | null | undefined, n: number): [string, boolean] {
  const t = s ?? "";
  const l = t.length;
  if (l <= n) return [t, false];
  const kept = safeSlice(t, 0, n);
  return [kept + `\n...[truncated: ${l - kept.length} of ${l} characters omitted]`, true];
}

/** Shell characters refused in the argv, except at the positions of free values. */
export function reject(tokens: readonly string[], freePositions: ReadonlySet<number> = new Set()): void {
  tokens.forEach((t, i) => {
    if (!freePositions.has(i) && [...t].some((c) => BAD_CHARS.includes(c)))
      throw new ToolRefusal("Shell chars forbidden in git args");
  });
}

/** Path relative to the repo, without `/`, `~`, `:`, `..` or a leading dash; normalized form. */
export function safePath(rel: string): string {
  if (!rel)
    throw new ToolRefusal(
      "path required — pass a path RELATIVE to the repo root, e.g. path='src/main.py' or path='README.md'",
    );
  const s = rel.trim().replaceAll("\\", "/");
  if (s.startsWith("/"))
    throw new ToolRefusal(
      `Invalid path: ${JSON.stringify(s)}. Use a path RELATIVE to the repo root, not absolute. Try path='${s.replace(/^\/+/u, "")}' instead.`,
    );
  if (s.startsWith("~"))
    throw new ToolRefusal(
      `Invalid path: ${JSON.stringify(s)}. Tilde expansion is not performed; pass a path relative to the repo root.`,
    );
  if (s.includes(":"))
    throw new ToolRefusal(
      `Invalid path: ${JSON.stringify(s)}. Colons are not permitted in paths (possible scheme prefix or Windows drive).`,
    );
  if (s.split("/").includes(".."))
    throw new ToolRefusal(
      `Invalid path: ${JSON.stringify(s)}. '..' (path traversal) is blocked. Use only paths inside the repo root.`,
    );
  if (s.startsWith("-"))
    throw new ToolRefusal(
      `Invalid path: ${JSON.stringify(s)}. Paths starting with '-' are blocked (could be misinterpreted as a CLI flag). Try './${s}' if the file genuinely starts with a dash.`,
    );
  return s;
}

/** Alphanumerics and `/._-@~^`, never a leading dash. */
export function safeRef(ref: string): string {
  if (!ref) throw new ToolRefusal("ref required");
  if (!/^[A-Za-z0-9._/\-@~^]+$/u.test(ref)) throw new ToolRefusal(`Invalid ref: ${JSON.stringify(ref)}`);
  if (ref.startsWith("-")) throw new ToolRefusal("ref cannot start with '-'");
  return ref;
}

/** Name git accepts for a branch. */
export function validBranch(b: string): string {
  if (!isBranchName(b)) throw new ToolRefusal(`Invalid branch name: ${JSON.stringify(b)}`);
  return b;
}

/** `/work[/rel]`: container view of a sandbox path, never a host path. */
export function containerCwd(rel: string): string {
  return "/work" + (rel ? "/" + rel : "");
}

/** Parts (root excluded) and absoluteness of a POSIX path. */
function posixParts(p: string): { absolute: boolean; parts: string[] } {
  return { absolute: p.startsWith("/"), parts: p.split("/").filter((x) => x !== "" && x !== ".") };
}

/** Conversation and sub-agent of a tool call, signed with the account in every git callback to the core (vault policy and journal). */
interface GitCaller {
  readonly chat_id: string;
  readonly subagent: SousAgentHote | null;
}

const NO_CALLER: GitCaller = { chat_id: "", subagent: null };

/** Caller of a git tool: the verified identity of the call (set from the core's `_meta`), otherwise the `_meta` itself. */
export function callerOf(ctx: Pick<ContexteAppel, "meta">): GitCaller {
  const ident = current();
  const chat = ident?.chat_id || ctx.meta?.["chat_id"];
  return {
    chat_id: typeof chat === "string" ? chat : "",
    subagent: ident?.subagent ?? lireSousAgent(ctx.meta?.["subagent"]),
  };
}

/** Account of a call: the space of its sandbox, the source of the git credentials (callback to the core), the account id, the caller (conversation, sub-agent). */
export class GitAccount {
  readonly username: string;
  readonly source: GitSource & {
    identityForUsername?: (u: string) => Promise<{ readonly user_id: number } | null>;
    identifiantGitDisponible?: (account: CallbackAccount, remoteUrl: string) => Promise<boolean>;
  };
  readonly caller: GitCaller;
  private readonly opened: Espace | null;
  private knownId: number | null = null;

  constructor(
    username: string,
    space: Espace | null,
    source: GitAccount["source"],
    caller: GitCaller = NO_CALLER,
  ) {
    this.username = username;
    this.opened = space;
    this.source = source;
    this.caller = caller;
  }

  /** Conversation and sub-agent as signed with the account (absent: nothing). */
  get signed(): { chat_id?: string; subagent?: SousAgentHote } {
    return {
      ...(this.caller.chat_id ? { chat_id: this.caller.chat_id } : {}),
      ...(this.caller.subagent ? { subagent: this.caller.subagent } : {}),
    };
  }

  /** Account of a callback to the core for `uid`, caller included. */
  callbackAccount(uid: number): CallbackAccount {
    return { user_id: uid, username: this.username, ...this.signed };
  }

  get space(): Espace {
    if (this.opened === null) throw new Error("the account's space is not open");
    return this.opened;
  }

  /** Account id: envelope identity, otherwise asked back from the core; never 0 for an account known on a remote host. */
  async uid(): Promise<number> {
    if (this.knownId !== null) return this.knownId;
    let failed = false;
    let id =
      this.opened !== null
        ? Math.max(0, this.opened.uid)
        : await userIdFor(this.username).catch((e: unknown) => {
            warnThrottled("git: resolving the account id", redactedCause(e));
            failed = true;
            return 0;
          });
    if (!id && this.source.identityForUsername)
      id =
        (
          await this.source.identityForUsername(this.username).catch((e: unknown) => {
            warnThrottled("git: resolving the account identity", redactedCause(e));
            failed = true;
            return null;
          })
        )?.user_id ?? 0;
    if (!id && failed) noterHistoriqueIndisponible(this.username);
    this.knownId = id;
    return id;
  }
}

/** A git account provides a token usable for `url` to this caller, without reading it (nothing is counted or journaled in the vault); a source without that callback: no. */
export async function gitTokenAvailable(c: GitAccount, uid: number, url: string): Promise<boolean> {
  const f = c.source.identifiantGitDisponible;
  return f ? f.call(c.source, c.callbackAccount(uid), url) : false;
}

/** Repo `repo` (relative to /work, or the legacy `git_repos/` layout) holding `.git`, as seen by the agent; returns its path relative to /work. */
export async function safeRepo(space: Espace, repo: string): Promise<string> {
  if (!repo)
    throw new ToolRefusal(
      "repo required — pass repo='<path>' (relative to sandbox root, e.g. 'myproject' or 'code/web-app'). Use git_query(action='repos') to discover existing repos.",
    );
  const { absolute, parts } = posixParts(repo);
  if (absolute || repo.startsWith("~"))
    throw new ToolRefusal(
      `repo must be a RELATIVE path, not absolute. Got: ${JSON.stringify(repo)}. Pass just the path within your sandbox, e.g. 'myproject' or 'code/web-app'.`,
    );
  if (parts.includes(".."))
    throw new ToolRefusal(`repo path may not contain '..' (path traversal). Got: ${JSON.stringify(repo)}.`);
  const posix = parts.join("/") || ".";
  const rel = parts.join("/");
  const legacy = `${USER_GIT_SUBDIR}/${posix}`;
  let e: Dict[];
  try {
    e = await space.stats([rel, rel ? `${rel}/.git` : ".git", legacy, `${legacy}/.git`]);
  } catch (x) {
    if (!(x instanceof AgentError)) throw x;
    throw new ToolRefusal(
      `repo_unavailable: ${x.code} — the sandbox could not be reached; retry in a moment`,
    );
  }
  const kind = (i: number): unknown => e[i]?.["kind"];
  if (kind(0) === "dir" && (kind(1) === "dir" || kind(1) === "file")) return rel;
  if (kind(2) === "dir" && (kind(3) === "dir" || kind(3) === "file")) {
    journalDe("git").warn(
      `[git_tools] DEPRECATION: legacy ${USER_GIT_SUBDIR}/${repo} layout used — move repos to sandbox root for full alignment with fs/shell tools.`,
    );
    return parts.length ? `${USER_GIT_SUBDIR}/${rel}` : USER_GIT_SUBDIR;
  }
  throw new ToolRefusal(
    `Repo not found: ${repo}. Use git_query(action='repos') to list discoverable repos in your sandbox. To create one: git_clone(url='https://...', into_path=${JSON.stringify(repo)}) or via git_action(action='init', repo=${JSON.stringify(repo)}).`,
  );
}

/** Path relative to /work of the file `rel` of the repo `rp`, without reading the disk (links are resolved by the agent). */
export function repoFile(rp: string, rel: string): string {
  const s = safePath(rel);
  const r = normalizePosix(rp ? `${rp}/${s}` : s);
  if (r === "." || r === ".." || r.startsWith("../") || (rp && r !== rp && !r.startsWith(rp + "/")))
    throw new ToolRefusal("path outside repo");
  return r;
}

/** Normal form of a relative POSIX path. */
function normalizePosix(p: string): string {
  const stack: string[] = [];
  for (const c of p.split("/")) {
    if (c === "" || c === ".") continue;
    if (c === ".." && stack.length && stack[stack.length - 1] !== "..") stack.pop();
    else stack.push(c);
  }
  return stack.join("/") || ".";
}

interface GitOptions {
  readonly timeout?: number;
  readonly maxOut?: number;
  readonly freePositions?: ReadonlySet<number>;
}

/** Run result as an envelope: a timeout → `timeout` (124); otherwise truncated outputs, `cwd` in the container view. */
export function envelope(
  cmd: readonly string[],
  rel: string,
  r: GitResult,
  timeout: number,
  maxOut: number,
): Dict {
  if (r.timed_out)
    return gitError("timeout", `Exceeded ${timeout}s.`, {
      cmd: [...cmd],
      returncode: 124,
      duration_ms: r.duration_ms,
    });
  const [stdout, t1] = truncate(r.stdout, maxOut);
  const [stderr, t2] = truncate(r.stderr, maxOut);
  return ok({
    cmd: [...cmd],
    cwd: containerCwd(rel),
    returncode: r.returncode,
    stdout,
    stderr,
    truncated: t1 || t2 || r.truncated,
    duration_ms: r.duration_ms,
  });
}

/** `["git", …]` in `rel` (relative to /work), run by the sandbox agent; an agent failure → error envelope. */
export async function runGit(
  c: GitAccount,
  rel: string,
  cmd: readonly string[],
  o: GitOptions = {},
): Promise<Dict> {
  const timeout = o.timeout ?? TIMEOUT;
  const maxOut = o.maxOut ?? MAX_OUT;
  reject(cmd, o.freePositions);
  if (!cmd.length || cmd[0] !== "git") throw new ToolRefusal("git command expected");
  let r: GitResult;
  try {
    r = await c.space.git(rel, cmd.slice(1), { timeoutS: timeout, maxOut: maxOut * 4 });
  } catch (e) {
    if (!(e instanceof AgentError)) throw e;
    return gitError(e.code, agentEnAnglais(e.code, e.message), { cmd: [...cmd], returncode: 1 });
  }
  return envelope(cmd, rel, r, timeout, maxOut);
}

/** Read-only subcommand (list `READONLY_SUBS`). */
export async function runGitReadOnly(
  c: GitAccount,
  rel: string,
  args: readonly string[],
  o: GitOptions = {},
): Promise<Dict> {
  if (!args.length) return gitError("args empty");
  if (!READONLY_SUBS.has((args[0] ?? "").toLowerCase()))
    return gitError(
      "subcommand_not_allowed",
      `Read-only allows: ${JSON.stringify([...READONLY_SUBS].sort())}`,
    );
  const freePositions = new Set([...(o.freePositions ?? [])].map((i) => i + 1));
  return runGit(c, rel, ["git", ...args], { ...o, freePositions });
}

/** Network command to `url` through the relay (credential added by the host, never in the sandbox). */
export async function runGitNetwork(
  c: GitAccount,
  rel: string,
  args: readonly string[],
  o: {
    url: string;
    pushRefs?: Iterable<string>;
    timeout?: number;
  },
): Promise<Dict> {
  const cmd = ["git", ...args];
  const timeout = o.timeout ?? 120;
  let r: GitResult;
  try {
    r = await c.space.gitReseau(rel, args, {
      uid: await c.uid(),
      username: c.username,
      ...c.signed,
      url: o.url,
      source: c.source,
      ...(o.pushRefs === undefined ? {} : { pushRefs: o.pushRefs }),
      timeoutS: timeout,
      maxOut: MAX_OUT * 4,
    });
  } catch (e) {
    if (e instanceof RelayRefused) return gitError(e.code, enAnglais(e.message), { cmd, returncode: 1 });
    if (e instanceof AgentError)
      return gitError(e.code, agentEnAnglais(e.code, e.message), { cmd, returncode: 1 });
    throw e;
  }
  r.stderr = enAnglais(r.stderr);
  return envelope(cmd, rel, r, timeout, MAX_OUT);
}

const outcome = (r: Dict): { ok: boolean; stdout: string } => ({ ok: succeeded(r), stdout: output(r) });

/** git as the shared branch rules run it (`git/branches.ts`). */
export function repoGit(c: GitAccount, rp: string): RunGit {
  return async (args) => outcome(await runGit(c, rp, ["git", ...args], { timeout: 10 }));
}

/** Network command to the URL of `remote`; an unusable remote is an error envelope too. */
export async function runGitRemote(
  c: GitAccount,
  rp: string,
  remote: string,
  args: readonly string[],
  timeout: number,
): Promise<Dict> {
  let url: string;
  try {
    url = await c.space.gitRemoteUrl(rp, remote);
  } catch (e) {
    if (e instanceof RelayRefused) return gitError(e.code, enAnglais(e.message));
    throw e;
  }
  return runGitNetwork(c, rp, args, { url, timeout });
}

/** `git pull <mode> <remote> [<branch>]`: fetch through the relay, then a local merge. */
export async function runGitPull(
  c: GitAccount,
  rel: string,
  remote: string,
  branch: string,
  mode: string,
  timeout = 120,
): Promise<Dict> {
  const cmd = ["git", "pull", mode, remote, ...(branch ? [branch] : [])];
  let r: GitResult;
  try {
    r = await c.space.gitPull(rel, remote, branch, mode, {
      uid: await c.uid(),
      username: c.username,
      ...c.signed,
      source: c.source,
      timeoutS: timeout,
      maxOut: MAX_OUT * 4,
    });
  } catch (e) {
    if (e instanceof RelayRefused) return gitError(e.code, enAnglais(e.message), { cmd, returncode: 1 });
    if (e instanceof AgentError)
      return gitError(e.code, agentEnAnglais(e.code, e.message), { cmd, returncode: 1 });
    throw e;
  }
  r.stderr = enAnglais(r.stderr);
  return envelope(cmd, rel, r, timeout, MAX_OUT);
}

/** Lines of git output: `\r\n`, `\r` (progress) and `\n` end a line; what follows a final end is an empty last line. */
export function gitLines(text: string): string[] {
  return text.split(/\r\n|\r|\n/u);
}

/** Line that says why a git command failed: `fatal:`, `error:` or `CONFLICT` first, otherwise the first line that is not a `hint:`. */
export function failureLine(r: Dict): string {
  const lines = [r["stderr"], r["stdout"]]
    .flatMap((s) => (typeof s === "string" ? gitLines(s) : []).map((x) => x.trim()))
    .filter((l) => l && !l.startsWith("hint:"));
  const line = lines.find((l) => /^(?:fatal:|error:|CONFLICT\b)/u.test(l)) ?? lines[0];
  const rc = r["returncode"];
  return safeSlice(line ?? `exit code ${typeof rc === "number" ? rc : "unknown"}`, 0, 300);
}

/** Why a network command failed: the line git gives, or the refusal of the relay. */
export function networkReason(r: Dict): string {
  return r["ok"] === true ? failureLine(r) : String(r["fix"] || r["message"] || r["error"]);
}

/** git command that exited non-zero: stable-code error, command and outputs kept; any other envelope returned as is. */
export function gitFailure(r: Dict, code: string, hint = "", kw: Dict = {}): Dict {
  const rc = r["returncode"];
  if (r["ok"] !== true || typeof rc !== "number" || rc === 0) return r;
  const context: Dict = { ...r, ...kw };
  delete context["ok"];
  return gitError(`${code}: ${failureLine(r)}`, hint, context);
}

/** Summary line of a `--stat` / `--shortstat`: files, insertions, deletions. */
export const STAT_SUMMARY =
  /^\s*(\d+)\s+files?\s+changed(?:,\s+(\d+)\s+insertions?\(\+\))?(?:,\s+(\d+)\s+deletions?\(-\))?/u;

/** The command ran and exited with 0. */
export function succeeded(r: Dict): boolean {
  return r["ok"] === true && r["returncode"] === 0;
}

/** The standard output of an envelope, empty if absent. */
export function output(r: Dict): string {
  const s = r["stdout"];
  return typeof s === "string" ? s : "";
}

/** `branch --show-current` (unborn branch included), otherwise `rev-parse --abbrev-ref HEAD`; `null` on a detached HEAD. */
export async function readCurrentBranch(c: GitAccount, rp: string): Promise<string | null> {
  const r = await runGitReadOnly(c, rp, ["branch", "--show-current"], { maxOut: 2000 });
  if (succeeded(r)) {
    const b = output(r).trim();
    if (b) return b;
  }
  const r2 = await runGitReadOnly(c, rp, ["rev-parse", "--abbrev-ref", "HEAD"], { maxOut: 2000 });
  if (r2["ok"] !== true) return null;
  const b = output(r2).trim();
  return b && b !== "HEAD" ? b : null;
}

/** No commit yet. */
export async function isHeadUnborn(c: GitAccount, rp: string): Promise<boolean> {
  return !succeeded(
    await runGitReadOnly(c, rp, ["rev-parse", "--verify", "-q", "HEAD"], { timeout: 4, maxOut: 200 }),
  );
}

/** HEAD unborn, or a single commit = the scaffold set by `git_action(init)`. */
export async function isHeadPristine(c: GitAccount, rp: string): Promise<boolean> {
  if (await isHeadUnborn(c, rp)) return true;
  const n = await runGitReadOnly(c, rp, ["rev-list", "--count", "HEAD"], { timeout: 4, maxOut: 200 });
  if (!succeeded(n)) return false;
  if (parseGitNumber(output(n)) !== 1) return false;
  const s = await runGitReadOnly(c, rp, ["log", "-1", "--pretty=format:%s"], { timeout: 4, maxOut: 500 });
  return s["ok"] === true && output(s).trim() === INIT_SCAFFOLD_MSG;
}

/** A count or line number as git prints it: ASCII digits, white space around ignored; `null` otherwise. */
export function parseGitNumber(text: string): number | null {
  const t = text.trim();
  return /^[0-9]+$/u.test(t) ? Number(t) : null;
}

export interface Policy {
  /** Default branch of the repo, protected like the others; `null` when nothing tells it. */
  readonly default_branch: string | null;
  protected_branches: string[];
  allowed_agent_prefixes: string[];
}

/** Protected branches (the usual names and the default branch, asked to origin with `network`) and agent prefixes: defaults that `.git-tool-policy.json` (64 KiB, read by the agent) can TIGHTEN, never loosen; agent unreachable → `ToolRefusal`. */
export async function repoPolicy(c: GitAccount, rp: string, network = false): Promise<Policy> {
  const asked: RunGit = async (args) => outcome(await runGitRemote(c, rp, "origin", args, 10));
  const default_branch = await defaultBranch(repoGit(c, rp), "origin", network ? asked : undefined);
  const pol: Policy = {
    default_branch,
    protected_branches: [
      ...new Set([...DEFAULT_PROTECTED_BRANCHES, ...(default_branch === null ? [] : [default_branch])]),
    ],
    allowed_agent_prefixes: [...DEFAULT_AGENT_BRANCH_PREFIXES],
  };
  let parsed: unknown;
  try {
    const rel = `${rp || "."}/.git-tool-policy.json`;
    const raw = (await c.space.lire(rel, { maxBytes: 64 * 1024 })).data;
    parsed = parseJsonNonFinite(new TextDecoder("utf-8", { ignoreBOM: true }).decode(raw));
  } catch (e) {
    if (e instanceof AgentError) {
      if (["not_found", "is_dir", "not_file", "too_large", "denied", "outside_root"].includes(e.code))
        return pol;
      throw new ToolRefusal(
        `policy_unreadable: ${e.code} — the branch policy of this repo could not be read; retry in a moment`,
      );
    }
    if (!(e instanceof SyntaxError)) throw e;
    warnThrottled("[git] repository policy file ignored", new Error("not JSON"));
    return pol;
  }
  const policyFile = parseGitPolicyFile(parsed);
  if (policyFile.unreadable.length)
    warnThrottled("[git] repository policy keys ignored", new Error(policyFile.unreadable.join(", ")));
  const defaults = [...pol.protected_branches];
  pol.protected_branches.push(...(policyFile.protectedBranches ?? []).filter((b) => !defaults.includes(b)));
  const narrow = policyFile.agentPrefixes;
  if (narrow !== null)
    pol.allowed_agent_prefixes = pol.allowed_agent_prefixes.filter((x) => narrow.includes(x));
  return pol;
}

/** Exact name, or a glob pattern when it contains `*`. */
export function isProtected(branch: string, pol: Policy): boolean {
  if (!branch) return false;
  return pol.protected_branches.some((m) => m === branch || (m.includes("*") && matchesWildcard(branch, m)));
}

/** Allowed agent prefix. */
export function isAgentBranch(branch: string, pol: Policy): boolean {
  if (!branch) return false;
  return pol.allowed_agent_prefixes.some((p) => branch.startsWith(p));
}

/** Intent turned into a slug before validation: lowercase, accents removed, blanks and `_` to `-`, the rest dropped. */
export function intentSlug(raw: string): string {
  return raw
    .trim()
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[\s_]+/gu, "-")
    .replace(/[^a-z0-9-]+/gu, "")
    .replace(/-+/gu, "-")
    .replace(/^-+|-+$/gu, "");
}

/** Kebab-case, 3 to 41 characters, after `intentSlug`; a refusal suggests a valid slug when one exists. */
export function validIntent(raw: string): string {
  if (!raw.trim())
    throw new ToolRefusal(
      "branch_intent required — short kebab-case description of what you're about to do, e.g. 'fix-login-validation' or 'add-csv-export'. Must match: ^[a-z0-9][a-z0-9-]{2,40}$",
    );
  const slug = intentSlug(raw);
  if (/^[a-z0-9][a-z0-9-]{2,40}$/u.test(slug)) return slug;
  const short = slug.slice(0, 41).replace(/-+$/u, "");
  const tip = /^[a-z0-9][a-z0-9-]{2,40}$/u.test(short) ? ` Try branch_intent=${JSON.stringify(short)}.` : "";
  throw new ToolRefusal(
    `Invalid branch_intent ${JSON.stringify(raw)} — normalized to ${JSON.stringify(slug)}, which must start with a letter or digit, contain only [a-z0-9-] and be 3-41 characters long.${tip} Examples: 'fix-login-validation', 'add-csv-export'.`,
  );
}

/** `agent/<intent>-<8 hex>`. */
export function agentBranch(intent: string, prefix = "agent/"): string {
  return `${prefix}${intent}-${randomBytes(4).toString("hex")}`;
}

/** Local user.email and user.name set when missing. */
export async function ensureConfig(c: GitAccount, rp: string): Promise<void> {
  const present = async (key: string): Promise<boolean> => {
    const r = await runGit(c, rp, ["git", "config", "--local", "--get", key], { timeout: 3, maxOut: 200 });
    return succeeded(r) && output(r).trim() !== "";
  };
  if (!(await present("user.email")))
    await runGit(c, rp, ["git", "config", "--local", "user.email", `${c.username}@elpis.local`], {
      timeout: 3,
    });
  if (!(await present("user.name")))
    await runGit(c, rp, ["git", "config", "--local", "user.name", `${c.username} (Elpis agent)`], {
      timeout: 3,
    });
}
