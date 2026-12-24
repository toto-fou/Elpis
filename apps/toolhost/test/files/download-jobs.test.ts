// SPDX-License-Identifier: MIT
/** apps/toolhost/test/files/download-jobs.test.ts — folders and selections downloaded in place, served by the real Python agent: job ready after the walk, archive fetched once, names, refusals before any byte, pending jobs bounded per account. */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AgentClient } from "../../src/files";
import { configTest, dossierTemporaire, entetes, hoteTest } from "../aides";
import type { HoteTest } from "../aides";
import { BacTest, PYTHON } from "./aides";

let tmp = "";
let nettoyer: () => void = () => undefined;
let bac: BacTest;
let agent: AgentClient;
let h: HoteTest;
let W = "";

type Rep = { statusCode: number; headers: Record<string, unknown>; rawPayload: Buffer; json(): unknown };

async function call(method: "GET" | "POST", url: string, body?: unknown, uid = 7): Promise<Rep> {
  return (await h.app.inject({
    method,
    url,
    headers: { ...entetes(uid), ...(body !== undefined ? { "content-type": "application/json" } : {}) },
    ...(body !== undefined ? { payload: JSON.stringify(body) } : {}),
  })) as unknown as Rep;
}

async function start(paths: string[]): Promise<{ id: string; name: string; files: number; bytes: number }> {
  const r = await call("POST", "/api/sandbox/download/job", { paths });
  expect(r.statusCode).toBe(200);
  return r.json() as { id: string; name: string; files: number; bytes: number };
}

/** Member names of a zip, read by Python's zipfile. */
function members(zip: Buffer): string[] {
  const f = path.join(tmp, "lu.zip");
  writeFileSync(f, zip);
  const code = "import sys,zipfile; print('\\n'.join(sorted(zipfile.ZipFile(sys.argv[1]).namelist())))";
  return execFileSync(PYTHON ?? "python3", ["-I", "-c", code, f])
    .toString()
    .trim()
    .split("\n");
}

describe.skipIf(!PYTHON)("sandbox downloads in place (real Python agent)", () => {
  beforeAll(async () => {
    [tmp, nettoyer] = dossierTemporaire("elpis-th-download-");
    bac = new BacTest(tmp, "hugo");
    W = bac.sandboxPath;
    await bac.startAgent(false);
    agent = new AgentClient(bac);
  }, 60_000);

  afterAll(async () => {
    await bac?.arreter();
    nettoyer();
  });

  beforeEach(async () => {
    execFileSync("sh", ["-c", `rm -rf "${W}"/* "${W}"/.[!.]* 2>/dev/null; true`]);
    h = await hoteTest(configTest(), { filesSandbox: { racine: async () => W, agent: async () => agent } });
  });

  afterEach(async () => {
    await h.fermer();
  });

  it("a folder: counted by the walk, its zip fetched once by its owner", async () => {
    mkdirSync(path.join(W, "dz", "y"), { recursive: true });
    writeFileSync(path.join(W, "dz", "x"), "xx");
    writeFileSync(path.join(W, "dz", "y", "z"), "zzz");
    const job = await start(["dz"]);
    expect(job).toMatchObject({ name: "dz.zip", files: 2, bytes: 5 });
    expect((await call("GET", `/api/sandbox/download/job/${job.id}`, undefined, 8)).statusCode).toBe(404);
    const zip = await call("GET", `/api/sandbox/download/job/${job.id}`);
    expect([zip.statusCode, zip.headers["content-type"], zip.headers["content-disposition"]]).toEqual([
      200,
      "application/zip",
      'attachment; filename="dz.zip"',
    ]);
    expect(members(zip.rawPayload)).toEqual(["dz/x", "dz/y/z"]);
    expect((await call("GET", `/api/sandbox/download/job/${job.id}`)).statusCode).toBe(404);
  });

  it("a selection keeps its folders whole, named from their common parent; the root is wrapped in its name", async () => {
    mkdirSync(path.join(W, "a", "b"), { recursive: true });
    writeFileSync(path.join(W, "a", "b", "1.txt"), "1");
    writeFileSync(path.join(W, "a", "c.txt"), "c");
    const sel = await start(["a/b", "a/c.txt"]);
    expect(sel.name).toBe("a.zip");
    expect(members((await call("GET", `/api/sandbox/download/job/${sel.id}`)).rawPayload)).toEqual([
      "b/1.txt",
      "c.txt",
    ]);
    const root = await start([""]);
    expect(root.name).toBe("work.zip");
    expect(members((await call("GET", `/api/sandbox/download/job/${root.id}`)).rawPayload)).toEqual([
      "work/a/b/1.txt",
      "work/a/c.txt",
    ]);
  });

  it("refusals come before any byte; three jobs at most wait for their fetch", async () => {
    expect((await call("POST", "/api/sandbox/download/job", { paths: [] })).statusCode).toBe(422);
    const vide = await call("POST", "/api/sandbox/download/job", { paths: ["absent"] });
    expect([vide.statusCode, vide.json()]).toEqual([404, { detail: "Aucun fichier à télécharger." }]);
    expect((await call("POST", "/api/sandbox/download/job", { paths: ["../x"] })).statusCode).toBe(403);
    writeFileSync(path.join(W, "f"), "f");
    const waiting = [await start(["f"]), await start(["f"]), await start(["f"])];
    expect((await call("POST", "/api/sandbox/download/job", { paths: ["f"] })).statusCode).toBe(429);
    expect((await call("GET", `/api/sandbox/download/job/${waiting[0]?.id ?? ""}`)).statusCode).toBe(200);
    expect((await call("POST", "/api/sandbox/download/job", { paths: ["f"] })).statusCode).toBe(200);
  });
});
