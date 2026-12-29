// SPDX-License-Identifier: MIT
/** apps/core/test/turn/tools-switch.test.ts — the `enable_mcp` switch really cuts the tools on the server side (servers, categories, sub-agents, scripts), the native families (memory, skills) survive; when on, the historical plan is intact. */
import "../moteur-environnement";

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { mergeUserSettings } from "@elpis/auth";
import type { Dict } from "@elpis/common";
import { overrideConfig } from "@elpis/config";
import { initDb } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { installerBaseExecutions } from "../../src/executions/registre";
import { ouvrirTour } from "../../src/chat/routes";
import { finalizeTurnMeta, getChat, setChatTools, upsertChat } from "../../src/chat/stockage";
import { brancherLlm } from "../../src/llm/branchement";
import { reglerExecutionPourTests } from "../../src/turn/execution";
import { reglerJournalPourTests } from "../../src/turn/journal-run";

let t: BaseDeTest;
let tmpDir: string;
let restore: () => void;
let n = 0;

beforeAll(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), "elpis-tour-switch-"));
  restore = overrideConfig({ DB_PATH: join(tmpDir, "user_db", "app.db") });
  reglerJournalPourTests({ dossier: join(tmpDir, "runs"), balayage: false });
  t = ouvrirBaseDeTest("sqlite");
  await initDb(t.base);
  brancherLlm(t.base);
  installerBaseExecutions(t.base);
  await t.base.run(
    "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES(?,?,?,?,?)",
    ["alice", "s", "h", 0, 0],
  );
});

afterAll(async () => {
  restore();
  reglerExecutionPourTests(null);
  await t.fermer();
  rmSync(tmpDir, { recursive: true, force: true });
});

const LOCAL = {
  type: "stdio",
  name: "Local tools",
  command: "DEFAULT_LOCAL_PYTHON",
  filter_categories: ["fs", "shell"],
};

/** Opens a turn (without playing it) and returns what the preparation keeps. */
async function plan(settings: Dict, servers: Dict[] = []) {
  await mergeUserSettings(
    t.base,
    1,
    (r) =>
      void Object.assign(
        r,
        { enable_mcp: true, memory_enabled: false, agents_enabled: false, mcp_servers: [] },
        settings,
      ),
  );
  const r = await ouvrirTour(
    { base: t.base },
    1,
    {
      chat_id: `switch${(n += 1)}`,
      messages: [{ role: "user", content: "x" }],
      active_mcp_servers: servers,
    },
    null,
  );
  return r.plan;
}

const EXTERNAL = { id: "srv", name: "docx", type: "sse", url: "http://10.0.0.5:8080/sse", visible: true };
const NATIF = { command: "DEFAULT_LOCAL_PYTHON", filter_categories: [] };

describe("enable_mcp switch", () => {
  it("off: no tool category left, the built-in server keeps the native families, scripts and todowrite denied", async () => {
    for (const settings of [{ enable_mcp: false }, { enable_mcp: false, memory_enabled: true }]) {
      const p = await plan(settings, [LOCAL]);
      expect(p.activeMcpServers).toHaveLength(1);
      expect(p.activeMcpServers[0]).toMatchObject(NATIF);
      expect(p.uiToolCats).toEqual([]);
      expect(p.mcpOn).toBe(false);
      expect([...(p.denyTools ?? [])].sort()).toEqual(["skill_run_script", "todowrite", "view_image"]);
    }
  });

  it("off: sub-agents are removed", async () => {
    const p = await plan({ enable_mcp: false, agents_enabled: true });
    expect(p.agentsOn).toBe(false);
    expect(p.activeMcpServers).toHaveLength(1);
    expect(p.activeMcpServers[0]).toMatchObject(NATIF);
  });

  it("on: historical behaviour intact", async () => {
    const p = await plan({}, [LOCAL]);
    expect(p.denyTools).toBeNull();
    expect(p.mcpOn).toBe(true);
    expect(p.activeMcpServers).toHaveLength(1);
    expect(p.activeMcpServers[0]).toMatchObject({
      name: "Local tools",
      filter_categories: ["fs", "shell"],
    });
    expect(p.uiToolCats).toEqual(["fs", "shell"]);
  });

  it("on with an external server alone: the built-in tools are appended with hidden categories only", async () => {
    await t.base.run("UPDATE users SET is_admin=1 WHERE id=1");
    const p = await plan({ mcp_servers: [EXTERNAL] }, [{ id: "srv" }]);
    expect(p.activeMcpServers.map((s) => s["name"])).toEqual(["docx", "elpis-tools"]);
    expect(p.activeMcpServers[1]).toMatchObject({ command: "DEFAULT_LOCAL_PYTHON", filter_categories: [] });
  });

  it("off with an external server: only the built-in server is kept", async () => {
    await t.base.run("UPDATE users SET is_admin=1 WHERE id=1");
    const p = await plan({ enable_mcp: false, mcp_servers: [EXTERNAL] }, [{ id: "srv" }]);
    expect(p.activeMcpServers).toHaveLength(1);
    expect(p.activeMcpServers[0]).toMatchObject(NATIF);
  });
});

it("tools chosen during a turn stay: its end writes its own only over those it started from", async () => {
  await upsertChat(t.base, 1, "kept", "Kept", [], 1);
  const tools = async (): Promise<unknown> => (await getChat(t.base, 1, "kept"))?.tools;
  await finalizeTurnMeta(t.base, 1, "kept", { tools: ["fs"], toolsBefore: null });
  expect(await tools()).toEqual(["fs"]);
  await finalizeTurnMeta(t.base, 1, "kept", { tools: ["web"], toolsBefore: ["fs"] });
  expect(await tools()).toEqual(["web"]);
  await setChatTools(t.base, 1, "kept", ["web", "office"]);
  await finalizeTurnMeta(t.base, 1, "kept", { tools: ["web"], toolsBefore: ["web"] });
  expect(await tools()).toEqual(["web", "office"]);
});
