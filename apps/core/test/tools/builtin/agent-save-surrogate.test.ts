// SPDX-License-Identifier: MIT
/** apps/core/test/tools/builtin/agent-save-surrogate.test.ts — agent_save given a prompt with a lone surrogate: the answer the model gets and what is stored. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { getUserSettings } from "@elpis/auth";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ingestTools, reinitialiserRegistre } from "../../../src/tools/categories";
import { buildAgentBuiltinTool } from "../../../src/tools/builtin/agent-save";

type Dict = Record<string, unknown>;

let t: BaseDeTest;
let root: string;
let uid = 0;

const SERVEURS: Dict[] = [{ id: "mcp-1", name: "Jira", type: "http", url: "http://jira" }];

async function appeler(args: Dict): Promise<Dict> {
  const outils = buildAgentBuiltinTool({
    base: t.base,
    userId: uid,
    serveurs: () => Promise.resolve(SERVEURS),
  });
  return JSON.parse(String(await outils["agent_save"]!.handler(args))) as Dict;
}

async function agents(): Promise<Dict[]> {
  return ((await getUserSettings(t.base, uid))["custom_agents"] ?? []) as Dict[];
}

const BON = {
  name: "revue-sql",
  description: "Reviews SQL migrations before they ship.",
  prompt: "# Role\nYou review SQL migrations.\n\n# Report\nUse the common report format of your rules.",
};

beforeEach(async () => {
  t = ouvrirBaseDeTest("sqlite");
  await initialiserBase(t.base);
  await t.base.run(
    "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES(?,?,?,?,?)",
    ["bob", "s", "h", 0, 0],
  );
  uid = (await t.base.get<{ id: number }>("SELECT id FROM users WHERE username='bob'"))!.id;
  root = mkdtempSync(join(tmpdir(), "elpis-agent-outil-"));
  reinitialiserRegistre({ cheminCache: join(root, "cache.json") });
  const meta = (cat: string): Dict => ({ category: { name: cat } });
  ingestTools([
    { name: "read_file", _meta: meta("fs") },
    { name: "execute_shell", _meta: meta("shell") },
    { name: "web_search", _meta: meta("browser") },
  ]);
});

afterEach(async () => {
  await t.fermer();
  rmSync(root, { recursive: true, force: true });
});

describe("agent_save with a lone surrogate", () => {
  // D7: the settings are written with JSON.stringify, which escapes a lone surrogate, so the text is well formed and kept as given (the Python writer refused it).
  it("saves the agent disabled and stores the prompt with its lone surrogate unchanged", async () => {
    const prompt = `${BON.prompt}\ud800`;
    const r = await appeler({ ...BON, prompt });
    expect(r["ok"]).toBe(true);
    expect(r["prompt_chars"]).toBe(prompt.length);
    const stockes = await agents();
    expect(stockes.map((a) => [a["name"], a["enabled"], a["prompt"]])).toEqual([
      ["revue-sql", false, prompt],
    ]);
  });
});
