// SPDX-License-Identifier: MIT
/** apps/toolhost/test/git-fake-host.ts — the Git routes on a fake sandbox agent: scripted stat and git replies, every call recorded, no process and no container. */
import { GitResult } from "@elpis/fichiers";
import type { AgentClient } from "@elpis/fichiers";
import type { FastifyInstance } from "fastify";

import { creerAppToolhost } from "../src/app";
import { RAPPEL_ABSENT } from "../src/files/commun";
import { reseauGit, routesGit } from "../src/git/routes";
import { configTest, entetes, journalMuet } from "./aides";

export type Call = unknown[];

export interface Script {
  /** Replies of `stat` by the joined paths (default: every path is a folder). */
  stat?: Record<string, unknown[]>;
  /** Git replies by the joined arguments (default: success, empty output). */
  git?: Record<string, { rc?: number; out?: string; err?: string; truncated?: boolean }>;
  /** Replies of the network commands (clone, fetch, push) by the joined arguments. */
  net?: Record<string, { rc?: number; out?: string; err?: string }>;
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
  close(): Promise<void>;
}

function gitResult(r: { rc?: number; out?: string; err?: string; truncated?: boolean } | undefined): {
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
    timed_out: false,
    duration_ms: 1,
  };
}

export async function fakeHost(): Promise<FakeHost> {
  let script: Script = {};
  let calls: Call[] = [];
  const agent = {
    relayDir: "/srv/sb/.elpis-relay",
    async stat(paths: Iterable<string>) {
      const p = [...paths];
      calls.push(["stat", p]);
      return script.stat?.[p.join(",")] ?? p.map((x) => ({ path: x, kind: "dir" }));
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
      const g = [...args];
      calls.push(["git", cwd, g]);
      return gitResult(script.git?.[g.join(" ")]);
    },
  } as unknown as AgentClient;
  const origin = { ...reseauGit };
  reseauGit.runNetwork = async (_a, cwd, args) => {
    const g = [...args];
    calls.push(["net", cwd, g]);
    return new GitResult(gitResult(script.net?.[g.join(" ")]), []);
  };
  reseauGit.remoteBlockReason = async () => null;
  const routes = routesGit({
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
    async close() {
      Object.assign(reseauGit, origin);
      await app.close();
    },
  };
}
