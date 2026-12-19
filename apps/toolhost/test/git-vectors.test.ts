// SPDX-License-Identifier: MIT
/** apps/toolhost/test/git-vectors.test.ts — recorded vectors of the host output: argument guards, push porcelain, repo paths, and Git routes replayed on the same fake agent and the same fake relay (identical reply and calls). */
import { readFileSync } from "node:fs";

import { HttpError } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { RelayRefused } from "@elpis/sandbox/shared";
import { cloneSource } from "../src/git/clone";
import { AgentError, GitResult } from "../src/files";
import type { AgentClient } from "../src/files";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import type { FastifyInstance } from "fastify";

import { creerAppToolhost } from "../src/app";
import { RAPPEL_ABSENT } from "../src/files/commun";
import { hashArg, pathsArg, refArg, porcelainRefs, gitNetwork, gitRoutes } from "../src/git/routes";
import { configTest, entetes, journalMuet } from "./aides";
import { withoutLockOptions } from "./git-fake-host";

type Canned = [unknown, unknown][];
interface Scenario {
  nom: string;
  methode: "GET" | "POST";
  route: string;
  query?: Record<string, string>;
  corps?: unknown;
  corps_brut?: string;
  agent?: { stat?: Canned; list?: Canned; read_many?: Canned; fsop?: Canned; git?: Canned };
  reseau?: Canned;
  pull?: unknown;
  gardes?: Record<string, string>;
  username?: string;
  maintenant?: number;
  enregistre?: boolean;
  sortie: { statut: number; corps: unknown; appels: unknown[] };
}

const V = JSON.parse(readFileSync(new URL("./vecteurs/git.json", import.meta.url), "utf-8")) as {
  refs: { entree: unknown; quoi: string; valeur?: string; statut?: number; detail?: string }[];
  hashs: { entree: unknown; valeur?: string; statut?: number; detail?: string }[];
  paths: { entree: unknown; valeur?: string[]; statut?: number; detail?: string }[];
  porcelaine: { sortie: string; valeur: Record<string, string[]> }[];
  clones: { url: string; valeur: string }[];
  routes: Scenario[];
};

function capture(f: () => unknown): Dict {
  try {
    return { valeur: f() };
  } catch (e) {
    if (e instanceof HttpError) return { statut: e.statusCode, detail: e.detail };
    throw e;
  }
}

describe("argument guards and pure parsers (recorded)", () => {
  it("refArg, hashArg, pathsArg", () => {
    for (const c of V.refs)
      expect(
        capture(() => refArg(c.entree, c.quoi)),
        String(c.entree),
      ).toEqual(withoutKey(c, "entree", "quoi"));
    for (const c of V.hashs)
      expect(
        capture(() => hashArg(c.entree)),
        String(c.entree),
      ).toEqual(withoutKey(c, "entree"));
    for (const c of V.paths)
      expect(
        capture(() => pathsArg(c.entree)),
        String(c.entree),
      ).toEqual(withoutKey(c, "entree"));
  });

  it("porcelainRefs, clone name", () => {
    for (const c of V.porcelaine) expect(porcelainRefs(c.sortie), c.sortie).toEqual(c.valeur);
    for (const c of V.clones) expect(cloneSource(c.url).folder, c.url).toBe(c.valeur);
  });
});

function withoutKey<T extends object>(o: T, ...keys: string[]): Dict {
  const r: Dict = { ...(o as Dict) };
  for (const c of keys) delete r[c];
  return r;
}

/** Canned value of a `[key, value]` list (key compared as JSON), `undefined` when absent. */
function lookup(list: Canned | undefined, key: unknown): unknown {
  const k = JSON.stringify(key);
  let v: unknown;
  for (const [c, r] of list ?? []) if (JSON.stringify(c) === k) v = r;
  return v;
}

function throwIfError(v: unknown): void {
  if (v !== null && typeof v === "object" && !Array.isArray(v) && "erreur" in v) {
    const [code, message] = (v as { erreur: [string, string] }).erreur;
    throw new AgentError(code, message);
  }
}

function buildResult(v: unknown): {
  returncode: number;
  stdout: string;
  stderr: string;
  truncated: boolean;
  timed_out: boolean;
  duration_ms: number;
} {
  const t = [...(v as unknown[])];
  const [rc, out = "", err = "", isTruncated = false, timedOut = false] = t as [
    number,
    string?,
    string?,
    boolean?,
    boolean?,
  ];
  return {
    returncode: rc,
    stdout: out,
    stderr: err,
    truncated: isTruncated,
    timed_out: timedOut,
    duration_ms: 1,
  };
}

/** `line` with its first `n` pipes turned into NUL: the recorded formats separate fields with a pipe, the routes ask for NUL. */
function firstPipesToNul(line: string, n: number): string {
  let out = line;
  let from = 0;
  for (let i = 0; i < n; i++) {
    const at = out.indexOf("|", from);
    if (at < 0) break;
    out = `${out.slice(0, at)}\0${out.slice(at + 1)}`;
    from = at + 1;
  }
  return out;
}

/** Fake agent: the scenario's canned replies, and the record of its calls. */
function fakeAgent(sc: Scenario, calls: unknown[]): AgentClient {
  const a = sc.agent ?? {};
  return {
    relayDir: "/srv/sb/.elpis-relay",
    async stat(paths: Iterable<string>, o: { passive?: boolean } = {}) {
      const p = [...paths];
      calls.push(["stat", p, o.passive ?? false]);
      const v = lookup(a.stat, p);
      throwIfError(v);
      return v !== undefined ? (v as Dict[]) : p.map((x) => ({ kind: "missing", path: x }));
    },
    async list(
      path = "",
      o: { depth?: number; maxEntries?: number; hidden?: boolean; passive?: boolean } = {},
    ) {
      calls.push(["list", path, o.depth ?? 1, o.maxEntries ?? 20000, o.hidden ?? true, o.passive ?? false]);
      const v = lookup(a.list, path);
      throwIfError(v);
      const d = (v ?? {}) as { entries?: Dict[]; truncated?: boolean };
      // The agent always gives a list entry its size, date and mode.
      const entries = (d.entries ?? []).map((e) => ({ size: 0, mtime_ns: 0, mode: 0, ...e }));
      return { entries, truncated: Boolean(d.truncated), errors: 0 };
    },
    async readMany(
      paths: Iterable<string>,
      o: { maxFile?: number; maxTotal?: number; passive?: boolean } = {},
    ) {
      const p = [...paths];
      calls.push(["read_many", p, o.maxFile ?? 1 << 20, o.maxTotal ?? 32 << 20, o.passive ?? false]);
      const v = lookup(a.read_many, p);
      throwIfError(v);
      const m = new Map<string, Buffer | null>();
      for (const [k, b] of Object.entries((v ?? {}) as Record<string, string | null>))
        m.set(k, b === null ? null : Buffer.from(b, "base64"));
      return m;
    },
    async fsop(op: string, args: Dict = {}) {
      calls.push(["fsop", op, args]);
      const v = lookup(a.fsop, op);
      throwIfError(v);
      return (v ?? {}) as Dict;
    },
    async git(
      cwd: string,
      args: Iterable<string>,
      o: { timeoutS?: number; maxOut?: number; passive?: boolean } = {},
    ) {
      const g = withoutLockOptions(args).map((x) => x.replaceAll("%x00", "|"));
      calls.push(["git", cwd, g, o.timeoutS ?? 60, o.maxOut ?? 1 << 20, o.passive ?? false]);
      const v = lookup(a.git, [cwd, g]);
      throwIfError(v);
      const output = buildResult(v ?? [0, "", ""]);
      const fields = [...args].find((x) => x.startsWith("--format=") && x.includes("%x00"));
      if (fields === undefined) return output;
      const n = fields.split("%x00").length - 1;
      return {
        ...output,
        stdout: output.stdout
          .split("\n")
          .map((l) => firstPipesToNul(l, n))
          .join("\n"),
      };
    },
  } as unknown as AgentClient;
}

function networkResult(v: unknown): GitResult {
  if (v !== null && typeof v === "object" && !Array.isArray(v) && "refus_relais" in v) {
    const [code, message] = (v as { refus_relais: [string, string] }).refus_relais;
    throw new RelayRefused(code, message);
  }
  const t = (v ?? [0, "", ""]) as unknown[];
  return new GitResult(buildResult(t), (t[5] as string[] | undefined) ?? []);
}

describe("replayed Git routes (recorded)", () => {
  const original = { ...gitNetwork };
  let app: FastifyInstance;
  let sc: Scenario;
  let calls: unknown[] = [];

  beforeAll(async () => {
    const routes = gitRoutes({
      bac: {
        racine: () => Promise.resolve("/srv/sb/alice/work"),
        agent: () => Promise.resolve(fakeAgent(sc, calls)),
      },
      rappel: {
        ...RAPPEL_ABSENT,
        enregistrerIdentifiantGit: async (account, ...a: unknown[]) => {
          calls.push(["enregistrer", [account.user_id, ...a]]);
          return sc.enregistre ?? true;
        },
      },
      journal: journalMuet,
    });
    app = await creerAppToolhost({
      tc: configTest(),
      familles: [{ nom: "git", routes }],
      journal: journalMuet,
    });
  });

  afterEach(() => Object.assign(gitNetwork, original));
  afterAll(async () => app?.close());

  it(`${V.routes.length} scenarios: same status, same body, same calls`, async () => {
    expect(V.routes.length).toBeGreaterThan(100);
    for (const s of V.routes) {
      sc = s;
      calls = [];
      gitNetwork.runNetwork = async (_a, cwd, args, o) => {
        const g = [...args];
        calls.push([
          "reseau",
          cwd,
          g,
          o.url,
          o.pushRefs !== undefined ? [...o.pushRefs].sort() : null,
          o.auth ? [o.auth.user, o.auth.token] : null,
          o.timeoutS,
          o.maxOut,
        ]);
        // Only credentials the upstream asked for are saved; the fake network assumes they were asked.
        const result = networkResult(lookup(s.reseau, g));
        result.credentialsRequested = Boolean(o.auth);
        return result;
      };
      gitNetwork.pull = async (_a, cwd, remote, branch = "", mode = "--ff-only", o) => {
        calls.push([
          "pull",
          cwd,
          remote,
          branch,
          mode,
          o.auth ? [o.auth.user, o.auth.token] : null,
          o.timeoutS,
          o.maxOut,
        ]);
        return networkResult(s.pull);
      };
      gitNetwork.remoteBlockReason = async (url) => {
        calls.push(["garde", url, 1]);
        return s.gardes?.[url] ?? null;
      };
      gitNetwork.now = () => s.maintenant ?? 1700000000.5;
      const url = s.route + (s.query ? `?${new URLSearchParams(s.query).toString()}` : "");
      const r = await app.inject({
        method: s.methode,
        url,
        headers: {
          ...entetes(1, s.username ?? "alice"),
          ...(s.methode === "POST" ? { "content-type": "application/json" } : {}),
        },
        ...(s.methode === "POST" ? { payload: s.corps_brut ?? JSON.stringify(s.corps ?? null) } : {}),
      });
      expect.soft(r.statusCode, `${s.nom} : ${r.body}`).toBe(s.sortie.statut);
      expect.soft(r.json(), s.nom).toEqual(s.sortie.corps);
      expect.soft(calls, s.nom).toEqual(s.sortie.appels);
    }
  });
});
