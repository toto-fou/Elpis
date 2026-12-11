// SPDX-License-Identifier: MIT
/** apps/core/test/turn/index-skills.test.ts — skills are native: whatever the servers posted, and even without MCP, the index is in the system message and the built-in server that serves the skill tools is there. */
import "../moteur-environnement";

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { mergeUserSettings } from "@elpis/auth";
import type { Dict } from "@elpis/common";
import { surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ouvrirTour } from "../../src/chat/routes";
import { installerBaseExecutions } from "../../src/executions/registre";
import { brancherLlm } from "../../src/llm/branchement";
import { invalidateSkillsScanCache } from "../../src/skills/bibliotheque";
import { installerComptesSkills } from "../../src/skills/ports";
import { reglerExecutionPourTests } from "../../src/turn/execution";
import { reglerJournalPourTests } from "../../src/turn/journal-run";
import { ecrireArbre, poserEnv } from "../skills/arbre";

let t: BaseDeTest;
let tmpDir: string;
const remises: (() => void)[] = [];
let n = 0;

beforeAll(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), "elpis-index-skills-"));
  await ecrireArbre(tmpDir, { "global/zeta.md": "---\ndescription: Procédure zêta\n---\n# Zeta\n\nÉtapes" });
  remises.push(
    surchargerConfig({
      DB_PATH: join(tmpDir, "user_db", "app.db"),
      USER_SKILLS_DIR: join(tmpDir, "user_skills"),
    }),
    poserEnv({ APP_SKILLS_DIR: join(tmpDir, "global") }),
  );
  installerComptesSkills({
    nomUtilisateur: async (uid) => (uid === 1 ? "alice" : null),
    racineSandbox: async () => null,
  });
  invalidateSkillsScanCache();
  reglerJournalPourTests({ dossier: join(tmpDir, "runs"), balayage: false });
  t = ouvrirBaseDeTest("sqlite");
  await initialiserBase(t.base);
  brancherLlm(t.base);
  installerBaseExecutions(t.base);
  await t.base.run(
    "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES(?,?,?,?,?)",
    ["alice", "s", "h", 0, 1],
  );
});

afterAll(async () => {
  for (const r of remises.splice(0).reverse()) r();
  installerComptesSkills(null);
  invalidateSkillsScanCache();
  reglerExecutionPourTests(null);
  await t.fermer();
  rmSync(tmpDir, { recursive: true, force: true });
});

const local = (cats: string[]): Dict => ({
  type: "stdio",
  name: "Outils Locaux",
  command: "DEFAULT_LOCAL_PYTHON",
  filter_categories: cats,
});
const EXTERNAL = { id: "srv", name: "docx", type: "sse", url: "http://10.0.0.5:8080/sse", visible: true };

/** System message and servers of a turn opened (not played) with these servers. */
async function tour(servers: Dict[], enable_mcp = true): Promise<{ sys: string; serveurs: Dict[] }> {
  await mergeUserSettings(
    t.base,
    1,
    (r) =>
      void Object.assign(r, {
        enable_mcp,
        memory_enabled: false,
        agents_enabled: false,
        mcp_servers: [EXTERNAL],
      }),
  );
  const r = await ouvrirTour(
    { base: t.base },
    1,
    { chat_id: `skills${(n += 1)}`, messages: [{ role: "user", content: "x" }], active_mcp_servers: servers },
    null,
  );
  const sys = r.plan.msgsForLlm.filter((m) => m["role"] === "system").map((m) => String(m["content"]));
  return { sys: sys.join("\n"), serveurs: r.plan.activeMcpServers as Dict[] };
}

describe("skills index in the system message", () => {
  it("any servers, with or without MCP: the index is there, served by the built-in server", async () => {
    const cas: [Dict[], boolean][] = [
      [[], true],
      [[local(["chart"])], true],
      [[{ id: "srv" }], true],
      [[local(["chart"]), { id: "srv" }], true],
      [[local(["fs"])], false],
    ];
    for (const [servers, mcp] of cas) {
      const { sys, serveurs } = await tour(servers, mcp);
      expect(sys).toContain("# Skills");
      expect(sys).toContain("- **zeta** — Procédure zêta");
      expect(serveurs.filter((s) => s["command"] === "DEFAULT_LOCAL_PYTHON")).toHaveLength(1);
    }
  });
});
