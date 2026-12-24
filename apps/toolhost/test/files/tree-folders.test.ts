// SPDX-License-Identifier: MIT
/** apps/toolhost/test/files/tree-folders.test.ts — the editor's tree read by folder, served by the real Python agent: one level each in the tree's order, breadth first within a budget, known folders sent again only when changed, gone folders said. */
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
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

interface Folder {
  path: string;
  mtime_ns: string;
  truncated: boolean;
  items: { name: string; path: string; type: string; children?: unknown }[];
}

async function tree(body: object): Promise<{ root: string; folders: Folder[]; gone: string[] }> {
  const r = await h.app.inject({
    method: "POST",
    url: "/api/sandbox/tree",
    headers: { ...entetes(), "content-type": "application/json" },
    payload: JSON.stringify(body),
  });
  expect(r.statusCode).toBe(200);
  return r.json();
}

describe.skipIf(!PYTHON)("the editor's tree read by folder (real Python agent)", () => {
  beforeAll(async () => {
    [tmp, nettoyer] = dossierTemporaire("elpis-th-tree-");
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
    for (const d of ["src/lib", "Docs", ".git"]) mkdirSync(path.join(W, d), { recursive: true });
    for (const f of ["b.txt", "A.txt", "src/main.ts", "src/lib/x.ts", ".env"])
      writeFileSync(path.join(W, f), "x");
    h = await hoteTest(configTest(), { filesSandbox: { racine: async () => W, agent: async () => agent } });
  });

  afterEach(async () => {
    await h.fermer();
  });

  it("one level each, in the tree's order; subfolders have no children until read", async () => {
    const t = await tree({ paths: [""] });
    expect(t.root).toBe("work");
    expect(t.folders.map((f) => f.path)).toEqual([""]);
    expect(t.folders[0]?.items).toEqual([
      { name: "Docs", path: "Docs", type: "folder" },
      { name: "src", path: "src", type: "folder" },
      { name: "A.txt", path: "A.txt", type: "file" },
      { name: "b.txt", path: "b.txt", type: "file" },
    ]);
    expect((await tree({ paths: [""], hidden: true })).folders[0]?.items.map((i) => i.name)).toContain(
      ".env",
    );
  });

  it("breadth first within the budget; known folders come back only when they changed", async () => {
    const all = await tree({ paths: [""], budget: 100 });
    expect(all.folders.map((f) => f.path)).toEqual(["", "Docs", "src", "src/lib"]);
    const known = Object.fromEntries(all.folders.map((f) => [f.path, f.mtime_ns]));
    expect(await tree({ paths: [], known })).toEqual({ root: "work", folders: [], gone: [] });
    writeFileSync(path.join(W, "src", "new.ts"), "n");
    rmSync(path.join(W, "Docs"), { recursive: true });
    const again = await tree({ paths: [], known });
    expect(again.gone).toEqual(["Docs"]);
    expect(again.folders.map((f) => f.path)).toEqual(["", "src"]);
    expect(again.folders[1]?.items.map((i) => i.path)).toEqual(["src/lib", "src/main.ts", "src/new.ts"]);
  });

  it("a path outside the sandbox is refused", async () => {
    const r = await h.app.inject({
      method: "POST",
      url: "/api/sandbox/tree",
      headers: { ...entetes(), "content-type": "application/json" },
      payload: JSON.stringify({ paths: ["../x"] }),
    });
    expect(r.statusCode).toBe(403);
  });
});
