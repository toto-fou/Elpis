// SPDX-License-Identifier: MIT
/** apps/toolhost/test/office/workspace.ts — the Office tools as a client calls them, in a sandbox folder served by the real agent. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { ouvrirEnMemoire, ServeurOutils } from "@elpis/mcp-tools";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { vi } from "vitest";

import { CallbackClient } from "../../src/callback";
import { AgentClient } from "../../src/files";
import { officeFamily } from "../../src/mcp/office/family";
import { installSpaceFactory, Space } from "../../src/mcp/space";
import { engine } from "../../src/office/engine/pool";
import { configTest, dossierTemporaire, journalMuet } from "../aides";
import { BacTest, PYTHON } from "../files/aides";

export const HAS_AGENT = PYTHON !== null;
export type Answer = Record<string, unknown> & { ok: boolean };

export interface Workspace {
  /** Calls a tool; what it answers, whatever the conversation, unless `signal` gives the call up. */
  call(tool: string, given: Record<string, unknown>, chat?: string, signal?: AbortSignal): Promise<Answer>;
  /** Puts a file in the sandbox, or a chart where the chart tools leave it. */
  put(name: string, content: string | Uint8Array): void;
  chart(id: string, content: unknown): void;
  read(name: string): Buffer;
  has(name: string): boolean;
  readonly sandbox: BacTest;
  /** What `pdftotext` writes in the sandbox, its exit code; the programs run so far. */
  printed: string;
  exit: number;
  readonly programs: (readonly string[])[];
  close(): Promise<void>;
}

export async function openWorkspace(): Promise<Workspace> {
  const [folder, clean] = dossierTemporaire("elpis-office-");
  const sandbox = new BacTest(folder, "alice");
  const charts = path.join(folder, "charts");
  mkdirSync(path.join(charts, "alice"), { recursive: true });
  vi.stubEnv("CHART_CACHE_DIR", charts);
  vi.stubEnv("APP_FILE_HISTORY_DIR", path.join(folder, "history"));
  vi.stubEnv("FSTOOLS_FLOCK", "0");
  const programs: (readonly string[])[] = [];
  const run = async (_uid: number, argv: readonly string[]) => {
    programs.push(argv);
    return { code: work.exit, out: Buffer.from(work.printed) };
  };
  installSpaceFactory(async () => new Space(sandbox.sandboxPath, 7, new AgentClient(sandbox), run));
  const callback = new CallbackClient({ appUrl: "", jeton: "", journal: journalMuet });
  const server = new ServeurOutils({ limiteDebit: null, limiteConcurrence: null });
  const { outils } = officeFamily({ tc: configTest(), rappel: callback, journal: journalMuet });
  server.enregistrerFamille("office", outils);
  const connection = await ouvrirEnMemoire(server, { famille: "office" });
  const client = new Client({ name: "test", version: "1" });
  await client.connect(connection.transport);
  const at = (name: string): string => path.join(sandbox.sandboxPath, name);
  const work: Workspace = {
    sandbox,
    printed: "",
    exit: 0,
    programs,
    async call(tool, given, chat = "c1", signal) {
      const _meta = { username: "alice", user_id: "7", chat_id: chat };
      const { structuredContent, content } = await client.callTool(
        { name: tool, arguments: given, _meta },
        undefined,
        signal && { signal },
      );
      if (structuredContent) return structuredContent as Answer;
      const [{ text } = { text: "" }] = content as { text: string }[];
      return JSON.parse(text) as Answer;
    },
    put(name, content) {
      mkdirSync(path.dirname(at(name)), { recursive: true });
      writeFileSync(at(name), content);
    },
    chart(id, content) {
      const text = typeof content === "string" ? content : JSON.stringify(content);
      writeFileSync(path.join(charts, "alice", `${id}.json`), text);
    },
    read: (name) => readFileSync(at(name)),
    has: (name) => existsSync(at(name)),
    async close() {
      await connection.fermer();
      engine.close();
      installSpaceFactory(null);
      vi.unstubAllEnvs();
      await sandbox.arreter();
      clean();
    },
  };
  return work;
}
