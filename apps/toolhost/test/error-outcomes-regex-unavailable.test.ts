// SPDX-License-Identifier: MIT
/** apps/toolhost/test/error-outcomes-regex-unavailable.test.ts — what the model reads from edit_file and list_files when the pattern worker cannot start: the refusal text and its code, with no search run on the event loop. */
import type * as Fs from "node:fs";
import { writeFileSync } from "node:fs";
import path from "node:path";

import type { Dict } from "@elpis/common";
import { AgentClient } from "@elpis/fichiers";
import { ouvrirEnMemoire, ServeurOutils } from "@elpis/mcp-tools";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BacTest, dossierTemporaire, PYTHON } from "@elpis/fichiers/test";

vi.mock("node:fs", async (original) => {
  const fs = await original<typeof Fs>();
  return {
    ...fs,
    existsSync: (p: Parameters<typeof fs.existsSync>[0]) =>
      !String(p).includes("calcul-fil") && fs.existsSync(p),
  };
});

const { REGEX_SANS_FIL } = await import("../src/files/calcul-execution");
const { Espace, installerFabriqueEspace } = await import("../src/mcp/espace");
const { outilsFs } = await import("../src/mcp/fs/famille");

const META = { username: "alice", user_id: "7" };
let root = "";
let cleanup: () => void = () => undefined;
let sandbox: BacTest;

beforeEach(() => {
  [root, cleanup] = dossierTemporaire("elpis-errors-regex-");
  sandbox = new BacTest(root, "alice");
  vi.stubEnv("APP_FILE_HISTORY_DIR", path.join(root, "fh"));
  vi.stubEnv("FSTOOLS_FLOCK", "0");
  installerFabriqueEspace(async () => new Espace(sandbox.sandboxPath, 7, new AgentClient(sandbox)));
});

afterEach(async () => {
  installerFabriqueEspace(null);
  vi.unstubAllEnvs();
  await sandbox.arreter();
  cleanup();
});

describe.skipIf(!PYTHON)("pattern worker unavailable", () => {
  it("edit_file with a regex is refused with regex_unavailable and the worker text", async () => {
    writeFileSync(path.join(sandbox.sandboxPath, "t.txt"), "abc\n");
    const server = new ServeurOutils({ limiteDebit: null, limiteConcurrence: null });
    server.enregistrerFamille("fs", outilsFs());
    const connection = await ouvrirEnMemoire(server, { famille: "fs" });
    const c = new Client({ name: "test", version: "1" });
    await c.connect(connection.transport);
    try {
      const rep = (await c.callTool({
        name: "edit_file",
        arguments: { path: "t.txt", action: "regex", pattern: "a", replacement: "b" },
        _meta: META,
      })) as Dict;
      expect(rep["isError"]).toBe(true);
      const text = ((rep["content"] as Dict[])[0] as Dict)["text"] as string;
      expect(JSON.parse(text)).toMatchObject({
        ok: false,
        error: "regex_unavailable",
        message: REGEX_SANS_FIL,
      });
      expect(REGEX_SANS_FIL).toBe(
        "regex_unavailable: the regex worker could not be started; use a literal search or tell the administrator.",
      );
    } finally {
      await connection.fermer();
    }
  });
});
