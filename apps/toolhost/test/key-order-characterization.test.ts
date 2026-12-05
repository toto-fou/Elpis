// SPDX-License-Identifier: MIT
/** apps/toolhost/test/key-order-characterization.test.ts — maps keyed by a path the model or the disk names (`__proto__`, integer-like) in what the fs tools return, and the outline of a JSON file. */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";

import type { Dict } from "@elpis/common";
import { ouvrirEnMemoire, ServeurOutils } from "@elpis/mcp-tools";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AgentClient } from "../src/files";
import { Espace, installerFabriqueEspace } from "../src/mcp/espace";
import { outilsFs } from "../src/mcp/fs/famille";
import { BacTest, dossierTemporaire, PYTHON } from "./files/aides";

let racine = "";
let nettoyer: () => void = () => undefined;
let bac: BacTest;

beforeEach(() => {
  [racine, nettoyer] = dossierTemporaire("elpis-key-order-");
  bac = new BacTest(racine, "alice");
  vi.stubEnv("APP_FILE_HISTORY_DIR", path.join(racine, "fh"));
  vi.stubEnv("FSTOOLS_FLOCK", "0");
  installerFabriqueEspace(async () => new Espace(bac.sandboxPath, 7, new AgentClient(bac)));
});

afterEach(async () => {
  installerFabriqueEspace(null);
  vi.unstubAllEnvs();
  await bac.arreter();
  nettoyer();
});

/** The result of one call, as the model's client decodes it. */
async function call(name: string, args: Dict): Promise<Dict> {
  const server = new ServeurOutils({ limiteDebit: null, limiteConcurrence: null });
  server.enregistrerFamille("fs", outilsFs());
  const cnx = await ouvrirEnMemoire(server, { famille: "fs" });
  const c = new Client({ name: "test", version: "1" });
  await c.connect(cnx.transport);
  try {
    const rep = (await c.callTool({
      name,
      arguments: args,
      _meta: { username: "alice", user_id: "7" },
    })) as Dict;
    const text = ((rep["content"] as Dict[])[0]?.["text"] as string | undefined) ?? "{}";
    return JSON.parse(text) as Dict;
  } finally {
    await cnx.fermer();
  }
}

const file = (rel: string, content: string): void => writeFileSync(path.join(bac.sandboxPath, rel), content);

/** Own keys of a returned map and whether `__proto__` is one of them with its own value. */
function keysOf(v: unknown): string[] {
  if (typeof v !== "object" || v === null) throw new TypeError("not an object");
  return Object.keys(v);
}

describe.skipIf(!PYTHON)("maps keyed by a path", () => {
  it("read_file of several paths: one entry per path, `__proto__` and `2` included", async () => {
    for (const rel of ["b.txt", "2", "__proto__"]) file(rel, `text of ${rel}\n`);
    const r = await call("read_file", { paths: ["b.txt", "2", "__proto__"] });
    expect(r).toMatchObject({ action: "batch_read", count: 3, succeeded: 3, failed: 0 });
    expect(keysOf(r["files"])).toEqual(["2", "b.txt", "__proto__"]);
    expect((r["files"] as Dict)["__proto__"]).toMatchObject({
      name: "__proto__",
      content: "1\ttext of __proto__",
    });
  });

  it("code outline of several paths: one entry per path, `__proto__` and `2` included", async () => {
    for (const rel of ["b.json", "2", "__proto__"]) file(rel, "{}\n");
    const r = await call("code", { action: "outline", paths: ["b.json", "2", "__proto__"] });
    expect(r).toMatchObject({ action: "batch_outline", count: 3 });
    expect(keysOf(r["files"])).toEqual(["2", "b.json", "__proto__"]);
  });

  it("list_files with the Git status: one entry per listed path, `__proto__` and `2` included", async () => {
    execFileSync("git", ["init", "-q"], { cwd: bac.sandboxPath });
    for (const rel of ["b", "2", "__proto__"]) file(rel, "x\n");
    const r = await call("list_files", { include_git_status: true });
    expect(r["git_status"]).toEqual(JSON.parse('{"2": "??", "b": "??", "__proto__": "??"}'));
    expect(keysOf(r["git_status"])).toEqual(["2", "__proto__", "b"]);
  });
});

describe.skipIf(!PYTHON)("outline of a JSON file", () => {
  // Changed (F4.3): integer-like keys first, numbers in JavaScript's spelling (F4-C2: an integral float loses its `.0`).
  it("top-level keys in JavaScript's order, each number spelled from the value read", async () => {
    file("o.json", '{"b": 1, "2": 0.00001, "a": 1.0, "c": 1.5e-7, "d": 2.50}');
    const r = await call("code", { action: "outline", path: "o.json" });
    expect(r["outline"] ?? r).toEqual([
      { kind: "key", name: "2", line: 1, type: "float (0.00001)" },
      { kind: "key", name: "b", line: 1, type: "int (1)" },
      { kind: "key", name: "a", line: 1, type: "float (1)" },
      { kind: "key", name: "c", line: 1, type: "float (1.5e-7)" },
      { kind: "key", name: "d", line: 1, type: "float (2.5)" },
    ]);
  });
});
