// SPDX-License-Identifier: MIT
/** apps/toolhost/test/git-fake-host.ts — the Git routes on a fake sandbox agent: scripted stat and git replies, every call recorded, no process and no container. */
import { GitResult } from "../src/files";
import type { AgentClient } from "../src/files";
import type { FastifyInstance } from "fastify";

import { creerAppToolhost } from "../src/app";
import { RAPPEL_ABSENT } from "../src/files/commun";
import { LOCK_FREE } from "../src/git/repo";
import { gitNetwork, gitRoutes } from "../src/git/routes";
import { configTest, entetes, journalMuet } from "./aides";

export type Call = unknown[];

/** Reply of a git command; `refusals`: what the relay refused of it. */
export interface CannedReply {
  rc?: number;
  out?: string;
  err?: string;
  truncated?: boolean;
  timedOut?: boolean;
  refusals?: string[];
}

export interface Script {
  /** Replies of `stat` by the joined paths (default: every path is a folder, nothing inside `.git`). */
  stat?: Record<string, unknown[]>;
  /** Git replies by the joined arguments (default: success, empty output). */
  git?: Record<string, CannedReply>;
  /** Replies of the network commands (clone, fetch, push) by the joined arguments; an error is thrown. */
  net?: Record<string, CannedReply | Error>;
  /** Entries of the tree listing. */
  list?: unknown[];
  username?: string;
}

export interface Reply {
  status: number;
  body: unknown;
  calls: Call[];
}

export interface FakeHost {
  call(
    method: "GET" | "POST",
    route: string,
    data?: Record<string, unknown>,
    script?: Script,
  ): Promise<Reply>;
  /** A raw request to a Git route (`url` after `/api/sandbox/git/`), default script: status, `detail` (`"ok"` for a success) and the agent's calls. */
  send(
    method: "GET" | "POST",
    url: string,
    payload?: string | Buffer,
    contentType?: string,
  ): Promise<[number, unknown, Call[]]>;
  close(): Promise<void>;
}

function gitResult(r: CannedReply | undefined): {
  returncode: number;
  stdout: string;
  stderr: string;
  truncated: boolean;
  timed_out: boolean;
  duration_ms: number;
} {
  return {
    returncode: r?.rc ?? 0,
    stdout: r?.out ?? "",
    stderr: r?.err ?? "",
    truncated: r?.truncated ?? false,
    timed_out: r?.timedOut ?? false,
    duration_ms: 1,
  };
}

/** Arguments of a git command without the options of a background read. */
export function withoutLockOptions(args: Iterable<string>): string[] {
  const all = [...args];
  return all[0] === LOCK_FREE[0] ? all.slice(LOCK_FREE.length) : all;
}

export async function fakeHost(): Promise<FakeHost> {
  let script: Script = {};
  let calls: Call[] = [];
  const agent = {
    relayDir: "/srv/sb/.elpis-relay",
    async stat(paths: Iterable<string>) {
      const p = [...paths];
      calls.push(["stat", p]);
      return (
        script.stat?.[p.join(",")] ??
        p.map((x) => ({ path: x, kind: /(?:^|\/)\.git\//u.test(x) ? "missing" : "dir" }))
      );
    },
    async list(path = "") {
      calls.push(["list", path]);
      return { entries: script.list ?? [], truncated: false, errors: 0 };
    },
    async readMany(paths: Iterable<string>) {
      const p = [...paths];
      calls.push(["read_many", p]);
      return new Map<string, Buffer | null>(p.map((x) => [x, null]));
    },
    async fsop(op: string, args: unknown) {
      calls.push(["fsop", op, args]);
      return {};
    },
    async git(cwd: string, args: Iterable<string>) {
      const g = withoutLockOptions(args);
      calls.push(["git", cwd, g]);
      return gitResult(script.git?.[g.join(" ")]);
    },
  } as unknown as AgentClient;
  const origin = { ...gitNetwork };
  gitNetwork.runNetwork = async (_a, cwd, args) => {
    const g = [...args];
    calls.push(["net", cwd, g]);
    const reply = script.net?.[g.join(" ")];
    if (reply instanceof Error) throw reply;
    return new GitResult(gitResult(reply), reply?.refusals);
  };
  gitNetwork.remoteBlockReason = async () => null;
  const routes = gitRoutes({
    bac: { racine: () => Promise.resolve("/srv/sb/alice/work"), agent: () => Promise.resolve(agent) },
    rappel: RAPPEL_ABSENT,
    journal: journalMuet,
  });
  const app: FastifyInstance = await creerAppToolhost({
    tc: configTest(),
    familles: [{ nom: "git", routes }],
    journal: journalMuet,
  });
  return {
    async call(method, route, data, s = {}) {
      script = s;
      calls = [];
      const query = method === "GET" && data ? `?${new URLSearchParams(data as Record<string, string>)}` : "";
      const r = await app.inject({
        method,
        url: `/api/sandbox/git/${route}${query}`,
        headers: {
          ...entetes(1, s.username ?? "alice"),
          ...(method === "POST" ? { "content-type": "application/json" } : {}),
        },
        ...(method === "POST" ? { payload: JSON.stringify(data ?? {}) } : {}),
      });
      return { status: r.statusCode, body: r.statusCode === 500 ? r.body : (r.json() as unknown), calls };
    },
    async send(method, url, payload, contentType = "application/json") {
      script = {};
      calls = [];
      const r = await app.inject({
        method,
        url: `/api/sandbox/git/${url}`,
        headers: {
          ...entetes(1, "alice"),
          ...(payload === undefined ? {} : { "content-type": contentType }),
        },
        ...(payload === undefined ? {} : { payload }),
      });
      if (r.statusCode < 300) return [r.statusCode, "ok", calls];
      if (!String(r.headers["content-type"] ?? "").includes("json")) return [r.statusCode, r.body, calls];
      const body: unknown = r.json();
      const detail = body !== null && typeof body === "object" && "detail" in body ? body.detail : body;
      return [r.statusCode, detail, calls];
    },
    async close() {
      Object.assign(gitNetwork, origin);
      await app.close();
    },
  };
}
