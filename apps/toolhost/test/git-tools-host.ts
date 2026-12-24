// SPDX-License-Identifier: MIT
/** apps/toolhost/test/git-tools-host.ts — the tools of the `git` family called by a real MCP client, on the sandbox of `alice` (real Python agent, no container). */
import path from "node:path";

import type { Dict } from "@elpis/common";
import { ouvrirEnMemoire, ServeurOutils } from "@elpis/mcp-tools";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterEach, beforeEach, vi } from "vitest";

import { AgentClient, stopRelays } from "../src/files";
import { setProfileCallback, Space, installSpaceFactory } from "../src/mcp/space";
import { gitFamily } from "../src/mcp/git/family";
import type { GitCallback } from "../src/mcp/git/family";
import { BacTest, dossierTemporaire } from "./files/aides";
import type { Amont } from "./files/amont-git";

export const META = { username: "alice", user_id: "7" };

interface ToolsHost {
  root: string;
  sandbox: BacTest;
  /** Repository served to the test that starts one; closed at its end. */
  upstream: Amont | null;
}

/** Sandbox renewed before each test of the file that calls this. */
export function toolsHost(): ToolsHost {
  const h = { upstream: null } as ToolsHost;
  let cleanup = (): void => undefined;
  beforeEach(() => {
    [h.root, cleanup] = dossierTemporaire("elpis-git-tools-");
    h.sandbox = new BacTest(h.root, "alice");
    vi.stubEnv("APP_FILE_HISTORY_DIR", path.join(h.root, "fh"));
    vi.stubEnv("FSTOOLS_FLOCK", "0");
    installSpaceFactory(async () => new Space(h.sandbox.sandboxPath, 7, new AgentClient(h.sandbox)));
  });
  afterEach(async () => {
    installSpaceFactory(null);
    setProfileCallback(null);
    vi.unstubAllEnvs();
    await h.upstream?.fermer();
    h.upstream = null;
    await h.sandbox.arreter();
    await stopRelays();
    cleanup();
  });
  return h;
}

/** Client of the family, whose core answers by `callback`. */
export async function client(
  callback: GitCallback | null,
): Promise<{ c: Client; close: () => Promise<void> }> {
  const server = new ServeurOutils({ limiteDebit: null, limiteConcurrence: null });
  const family = gitFamily({ rappel: callback });
  server.enregistrerFamille(family.famille, family.outils);
  const conn = await ouvrirEnMemoire(server, { famille: "git" });
  const c = new Client({ name: "test", version: "1" });
  await c.connect(conn.transport);
  return { c, close: () => conn.fermer() };
}

/** Envelope a tool gives the model. */
export async function callTool(c: Client, tool: string, args: Dict): Promise<Dict> {
  const reply = (await c.callTool({ name: tool, arguments: args, _meta: META })) as Dict;
  const structured = reply["structuredContent"] as Dict | undefined;
  const text = ((reply["content"] as Dict[])[0]?.["text"] as string | undefined) ?? "{}";
  return (structured?.["result"] as Dict | undefined) ?? (JSON.parse(text) as Dict);
}
