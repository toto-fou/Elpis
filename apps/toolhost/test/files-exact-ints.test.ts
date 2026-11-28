// SPDX-License-Identifier: MIT
/** apps/toolhost/test/files-exact-ints.test.ts — the exact integers of the sandbox agent (dates in ns, sizes, inodes) reach the agent unchanged as write and read preconditions, and two versions that differ by one nanosecond are two versions. Scripted agent, no container. */
import { writeFileSync } from "node:fs";
import path from "node:path";

import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import type { AgentClient } from "@elpis/fichiers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { configTest, dossierTemporaire, entetes, hoteTest } from "./aides";
import type { HoteTest } from "./aides";

const NS = 1764000000123456789n;
const INO = 9007199254740993n;

type Entry = Record<string, unknown>;
interface Scripted {
  stat: Entry[];
  readStat: Entry;
  reads: Record<string, unknown>[];
  writes: Record<string, unknown>[];
  /** Entries per path, for routes that look at two paths (the others get `stat`). */
  statByPath: Record<string, Entry>;
  fsops: [string, Record<string, unknown>][];
  duReply: Entry;
}

const fileEntry = (over: Entry = {}): Entry => ({
  path: "f.txt",
  kind: "file",
  link: false,
  size: 5,
  mtime_ns: NS,
  mode: 0o644,
  ino: INO,
  dev: 1,
  ...over,
});

function scriptedAgent(s: Scripted): AgentClient {
  return {
    stat: async (paths: Iterable<string>) => {
      const p = [...paths];
      return Object.keys(s.statByPath).length > 0 ? p.map((x) => s.statByPath[x] ?? s.stat[0]) : s.stat;
    },
    fsop: async (op: string, a: Record<string, unknown> = {}) => {
      s.fsops.push([op, a]);
      return op === "du" ? s.duReply : { ok: true };
    },
    read: async (_p: string, o: Record<string, unknown> = {}) => {
      s.reads.push(o);
      return { data: Buffer.from("hello"), stat: s.readStat };
    },
    write: async (_p: string, _d: Buffer, o: Record<string, unknown> = {}) => {
      s.writes.push(o);
      return { size: 3, sha256: "0".repeat(64), mtime_ns: NS + 1n, created: false, written: 3 };
    },
  } as unknown as AgentClient;
}

let tmp = "";
let nettoyer: () => void = () => undefined;
let restaurer: () => void = () => undefined;
let h: HoteTest;
let script: Scripted;

beforeEach(async () => {
  [tmp, nettoyer] = dossierTemporaire("elpis-th-exact-");
  vi.stubEnv("APP_FILE_HISTORY_DIR", path.join(tmp, "fh"));
  writeFileSync(path.join(tmp, "config.json"), JSON.stringify({ app: { sandbox_quota_mb: 0 } }));
  invalidateConfigCache();
  restaurer = surchargerConfig({
    SANDBOX_DIR: path.join(tmp, "sb"),
    CONFIG_JSON_PATH: path.join(tmp, "config.json"),
  });
  script = {
    stat: [fileEntry()],
    readStat: { size: 5, mtime_ns: NS, ino: INO, dev: 1, mode: 0o644 },
    reads: [],
    writes: [],
    statByPath: {},
    fsops: [],
    duReply: { ok: true, bytes: 5, entries: 1, complete: true },
  };
  h = await hoteTest(configTest(), {
    bacFichiers: { racine: async () => path.join(tmp, "work"), agent: async () => scriptedAgent(script) },
  });
});

afterEach(async () => {
  await h.fermer();
  restaurer();
  vi.unstubAllEnvs();
  nettoyer();
});

async function call(method: string, url: string, body?: unknown, extra: Record<string, string> = {}) {
  return h.app.inject({
    method: method as "GET",
    url,
    headers: {
      ...entetes(),
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...extra,
    },
    ...(body !== undefined ? { payload: JSON.stringify(body) } : {}),
  });
}

describe("write preconditions", () => {
  it("save sends the exact date of the version it checked, never a rounded one", async () => {
    const mtime = Number(NS) / 1e9;
    const r = await call("POST", "/api/sandbox/save", {
      path: "f.txt",
      content: "new",
      expected_mtime: mtime,
    });
    expect(r.statusCode).toBe(200);
    expect(script.writes).toHaveLength(1);
    expect(script.writes[0]?.["ifMtimeNs"]).toBe(NS);
    expect(typeof script.writes[0]?.["ifMtimeNs"]).toBe("bigint");
  });

  it("save with the content hash the agent gave sends that hash and no date", async () => {
    const sha = "a".repeat(64);
    script.stat = [fileEntry({ sha256: sha })];
    const r = await call("POST", "/api/sandbox/save", {
      path: "f.txt",
      content: "new",
      expected_sha256: sha,
    });
    expect(r.statusCode).toBe(200);
    expect(script.writes[0]).toMatchObject({ ifSha256: sha });
    expect(script.writes[0]).not.toHaveProperty("ifMtimeNs");
  });

  it("a date that differs by one second is a conflict and nothing is written", async () => {
    const r = await call("POST", "/api/sandbox/save", {
      path: "f.txt",
      content: "new",
      expected_mtime: Number(NS) / 1e9 + 1,
    });
    expect(r.statusCode).toBe(412);
    expect(script.writes).toHaveLength(0);
  });
});

describe("read preconditions", () => {
  it("serving a file asks the agent for exactly the size, date and inode it saw", async () => {
    const r = await call("GET", "/api/sandbox/serve/f.txt");
    expect(r.statusCode).toBe(200);
    expect(script.reads[0]).toMatchObject({ expectSize: 5, expectMtimeNs: NS, expectIno: INO });
    expect(typeof script.reads[0]?.["expectMtimeNs"]).toBe("bigint");
    expect(typeof script.reads[0]?.["expectIno"]).toBe("bigint");
  });

  it("a download is stable only when the version read is the version listed, to the nanosecond", async () => {
    const same = await call("GET", "/api/sandbox/download?path=f.txt");
    expect(same.headers["x-sha256"]).toMatch(/^[0-9a-f]{64}$/u);
    for (const moved of [
      { ...script.readStat, mtime_ns: NS + 1n },
      { ...script.readStat, ino: INO + 1n },
      { ...script.readStat, size: 6 },
    ]) {
      script.readStat = moved;
      const r = await call("GET", "/api/sandbox/download?path=f.txt");
      expect(
        r.headers["x-sha256"],
        JSON.stringify(moved, (_k, v: unknown) => String(v)),
      ).toBeUndefined();
    }
  });

  it("the date a download carries is the exact one's seconds", async () => {
    const r = await call("GET", "/api/sandbox/download?path=f.txt");
    expect(r.headers["x-mtime"]).toBe("1764000000.1234567");
    expect(r.headers["x-size"]).toBe("5");
  });
});

describe("replies of the agent that are not what it sends", () => {
  it("a copy whose size reply has no byte count is an agent error and nothing is copied", async () => {
    script.statByPath = {
      "a.txt": fileEntry({ path: "a.txt" }),
      "b.txt": { path: "b.txt", kind: "missing" },
    };
    script.duReply = { ok: true };
    const r = await call("POST", "/api/sandbox/copy", { src: "a.txt", dst: "b.txt" });
    expect(r.statusCode).toBeGreaterThanOrEqual(500);
    expect(r.statusCode).not.toBe(500);
    expect(script.fsops.map(([op]) => op)).toEqual(["du"]);
    script.duReply = { ok: true, bytes: 5, entries: 1, complete: true };
    script.fsops = [];
    expect((await call("POST", "/api/sandbox/copy", { src: "a.txt", dst: "b.txt" })).statusCode).toBe(200);
    expect(script.fsops.map(([op]) => op)).toEqual(["du", "copy"]);
  });

  it("a chunked upload whose stat reply has the wrong number of entries is an agent error", async () => {
    script.stat = [
      { path: "f.txt", kind: "missing" },
      { path: "f.txt.part", kind: "missing" },
      { path: "x", kind: "missing" },
    ];
    const r = await call("POST", "/api/sandbox/upload-chunk?path=f.txt&index=0&total=1&size=0");
    expect(r.statusCode).toBeGreaterThanOrEqual(500);
    expect(r.statusCode).not.toBe(500);
  });
});
