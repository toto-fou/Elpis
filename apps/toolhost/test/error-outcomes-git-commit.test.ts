// SPDX-License-Identifier: MIT
/** apps/toolhost/test/error-outcomes-git-commit.test.ts — git_commit with paths: a refusal of the path guard is reported as bad_path, any other failure of the guard is not. Real agent and git, no container. */
import path from "node:path";

import type { Dict } from "@elpis/common";
import { AgentClient } from "@elpis/fichiers";
import { BacTest, dossierTemporaire, PYTHON } from "@elpis/fichiers/test";
import { ouvrirEnMemoire, ServeurOutils } from "@elpis/mcp-tools";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { cheminSur } from "../src/mcp/git/commun";

vi.mock("../src/mcp/git/commun", async (original) => {
  const commun = await original<Record<string, unknown> & { cheminSur: typeof cheminSur }>();
  return {
    ...commun,
    cheminSur: (rel: string): string => {
      if (rel === "boom") throw new RangeError("guard broke");
      return commun.cheminSur(rel);
    },
  };
});

const { Espace, installerFabriqueEspace } = await import("../src/mcp/espace");
const { familleGit } = await import("../src/mcp/git/famille");

let root = "";
let cleanup: () => void = () => undefined;
let sandbox: BacTest;

beforeEach(() => {
  [root, cleanup] = dossierTemporaire("elpis-errors-commit-");
  sandbox = new BacTest(root, "alice");
  vi.stubEnv("APP_FILE_HISTORY_DIR", path.join(root, "fh"));
  installerFabriqueEspace(async () => new Espace(sandbox.sandboxPath, 7, new AgentClient(sandbox)));
});

afterEach(async () => {
  installerFabriqueEspace(null);
  vi.unstubAllEnvs();
  await sandbox.arreter();
  cleanup();
});

describe.skipIf(!PYTHON)("git_commit path guard", () => {
  it("a refused path is bad_path; a guard that fails for another reason is an unexpected failure", async () => {
    const server = new ServeurOutils({ limiteDebit: null, limiteConcurrence: null });
    const family = familleGit({});
    server.enregistrerFamille(family.famille, family.outils);
    const connection = await ouvrirEnMemoire(server, { famille: "git" });
    const c = new Client({ name: "test", version: "1" });
    await c.connect(connection.transport);
    const call = async (tool: string, args: Dict): Promise<Dict> => {
      const rep = (await c.callTool({
        name: tool,
        arguments: args,
        _meta: { username: "alice", user_id: "7" },
      })) as Dict;
      return JSON.parse(((rep["content"] as Dict[])[0] as Dict)["text"] as string) as Dict;
    };
    try {
      expect(await call("git_action", { repo: "proj", action: "init" })).toMatchObject({ ok: true });
      expect(await call("git_start_work", { repo: "proj", branch_intent: "fix-thing" })).toMatchObject({
        ok: true,
      });
      const commit = (p: string): Promise<Dict> =>
        call("git_commit", { repo: "proj", message: "x", scope: "paths", paths: [p] });
      expect(await commit("../x")).toMatchObject({ ok: false, error: "bad_path", path: "../x" });
      expect(await commit("boom")).toEqual({
        ok: false,
        error: "unexpected",
        message: "unexpected: guard broke",
      });
    } finally {
      await connection.fermer();
    }
  });
});
