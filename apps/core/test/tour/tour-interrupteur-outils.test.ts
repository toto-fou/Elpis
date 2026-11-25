// SPDX-License-Identifier: MIT
/** apps/core/test/tour/tour-interrupteur-outils.test.ts — l'interrupteur `enable_mcp` coupe réellement les outils côté serveur (serveurs, catégories, sous-agents), la mémoire seule survit ; allumé, le plan historique est intact. */
import "../moteur-environnement";

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { mergeUserSettings } from "@elpis/auth";
import type { Dict } from "@elpis/commun";
import { surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { installerBaseExecutions } from "../../src/executions/registre";
import { ouvrirTour } from "../../src/familles/chat";
import { brancherLlm } from "../../src/llm/branchement";
import { reglerExecutionPourTests } from "../../src/tour/execution";
import { reglerJournalPourTests } from "../../src/tour/journal-run";

let t: BaseDeTest;
let dossier: string;
let restaurer: () => void;
let n = 0;

beforeAll(async () => {
  dossier = mkdtempSync(join(tmpdir(), "elpis-tour-integres-"));
  restaurer = surchargerConfig({ DB_PATH: join(dossier, "user_db", "app.db") });
  reglerJournalPourTests({ dossier: join(dossier, "runs"), balayage: false });
  t = ouvrirBaseDeTest("sqlite");
  await initialiserBase(t.base);
  brancherLlm(t.base);
  installerBaseExecutions(t.base);
  await t.base.run(
    "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES(?,?,?,?,?)",
    ["alice", "s", "h", 0, 0],
  );
});

afterAll(async () => {
  restaurer();
  reglerExecutionPourTests(null);
  await t.fermer();
  rmSync(dossier, { recursive: true, force: true });
});

const LOCAL = {
  type: "stdio",
  name: "Outils Locaux",
  command: "DEFAULT_LOCAL_PYTHON",
  filter_categories: ["fs", "shell"],
};

/** Ouvre un tour (sans le jouer) et rend ce que la préparation retient. */
async function plan(reglages: Dict, serveurs: Dict[] = []) {
  await mergeUserSettings(
    t.base,
    1,
    (r) =>
      void Object.assign(r, { enable_mcp: true, memory_enabled: false, agents_enabled: false }, reglages),
  );
  const r = await ouvrirTour(
    { base: t.base },
    1,
    {
      chat_id: `interrupteur${(n += 1)}`,
      messages: [{ role: "user", content: "x" }],
      active_mcp_servers: serveurs,
    },
    null,
  );
  return r.plan;
}

describe("interrupteur enable_mcp", () => {
  it("coupé : plus aucun serveur ni catégorie d'outils", async () => {
    const p = await plan({ enable_mcp: false }, [LOCAL]);
    expect(p.activeMcpServers).toEqual([]);
    expect(p.uiToolCats).toEqual([]);
    expect(p.mcpOn).toBe(false);
  });

  it("coupé : seule la mémoire survit, et todowrite reste refusé", async () => {
    const p = await plan({ enable_mcp: false, memory_enabled: true }, [LOCAL]);
    expect(p.activeMcpServers).toHaveLength(1);
    expect(p.activeMcpServers[0]).toMatchObject({ command: "DEFAULT_LOCAL_PYTHON" });
    expect([...(p.denyTools ?? [])]).toContain("todowrite");
  });

  it("coupé : les sous-agents sont retirés", async () => {
    const p = await plan({ enable_mcp: false, agents_enabled: true });
    expect(p.agentsOn).toBe(false);
    expect(p.activeMcpServers).toEqual([]);
  });

  it("allumé : comportement historique intact", async () => {
    const p = await plan({}, [LOCAL]);
    expect(p.denyTools).toBeNull();
    expect(p.mcpOn).toBe(true);
    expect(p.activeMcpServers).toHaveLength(1);
    expect(p.activeMcpServers[0]).toMatchObject({
      name: "Outils Locaux",
      filter_categories: ["fs", "shell"],
    });
    expect(p.uiToolCats).toEqual(["fs", "shell"]);
  });
});
