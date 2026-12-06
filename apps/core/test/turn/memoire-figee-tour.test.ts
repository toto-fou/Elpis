// SPDX-License-Identifier: MIT
/** apps/core/test/turn/memoire-figee-tour.test.ts — over real turns, a memory write leaves the prompt prefix byte-identical: only the next question carries the change. */
import "../moteur-environnement";

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { mergeUserSettings } from "@elpis/auth";
import type { Dict } from "@elpis/common";
import { config, surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { finalizeTurnMeta, getChat, upsertChat } from "../../src/chat/stockage";
import { installerBaseExecutions } from "../../src/executions/registre";
import { brancherLlm } from "../../src/llm/branchement";
import { storeFor } from "../../src/memory/portee";
import { reglerExecutionPourTests } from "../../src/turn/execution";
import { reglerJournalPourTests } from "../../src/turn/journal-run";
import { suffixeQuestion } from "../../src/turn/persistance";
import { prepareTurn } from "../../src/turn/preparation";
import type { TurnPlan } from "../../src/turn/preparation";
import { parseTurnBody } from "../../src/turn/turn-body-schema";

let t: BaseDeTest;
let tmpDir: string;
let restore: () => void;

beforeAll(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), "elpis-memoire-figee-"));
  restore = surchargerConfig({
    DB_PATH: join(tmpDir, "user_db", "app.db"),
    MEMORY_ENABLED: true,
    MEMORY_DIR: join(tmpDir, "memoire"),
  });
  reglerJournalPourTests({ dossier: join(tmpDir, "runs"), balayage: false });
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
  restore();
  reglerExecutionPourTests(null);
  await t.fermer();
  rmSync(tmpDir, { recursive: true, force: true });
});

const memoire = () =>
  storeFor("memory", "alice", "user", config.MEMORY_DIR, { memoryLimit: config.MEMORY_MD_CHAR_LIMIT });

async function reglages(memoryEnabled: boolean): Promise<void> {
  await mergeUserSettings(
    t.base,
    1,
    (r) => void Object.assign(r, { enable_mcp: true, memory_enabled: memoryEnabled, agents_enabled: false }),
  );
}

async function tour(chatId: string, messages: Dict[]): Promise<TurnPlan> {
  const [plan] = await prepareTurn({ base: t.base }, parseTurnBody({ chat_id: chatId, messages }), 1, chatId);
  return plan;
}

/** What the end of a played turn records: history, stored question suffix, frozen memory. */
async function enregistrer(p: TurnPlan, reponse: string, ts: number): Promise<void> {
  await upsertChat(t.base, 1, p.chatId, "t", [...p.messages, { role: "assistant", content: reponse }], ts);
  const [suffixes, rang] = suffixeQuestion(p.messages, await getChat(t.base, 1, p.chatId), {
    ...(p.memorySuffix ? { text: p.memorySuffix } : {}),
  });
  await finalizeTurnMeta(t.base, 1, p.chatId, {
    userSuffixes: suffixes,
    suffixDropFromRank: rang,
    ...(p.memorySnapshot !== undefined ? { memorySnapshot: p.memorySnapshot } : {}),
  });
}

const tete = (p: TurnPlan): unknown => p.msgsForLlm[0]?.["content"];
const derniere = (p: TurnPlan): string => JSON.stringify(p.msgsForLlm.at(-1)?.["content"]);

describe("memory frozen for the conversation", () => {
  it("a memory write keeps the prefix, is announced once, then replayed", async () => {
    await reglages(true);
    await memoire().add("Likes tea");
    const q1 = { role: "user", content: "first" };
    const p1 = await tour("figee1", [q1]);
    expect(tete(p1)).toContain("Likes tea");
    expect(p1.memorySuffix).toBeNull();
    await enregistrer(p1, "one", 1);

    await memoire().add("Works on Elpis");
    const q2 = { role: "user", content: "second" };
    const p2 = await tour("figee1", [q1, { role: "assistant", content: "one" }, q2]);
    expect(tete(p2)).toBe(tete(p1));
    expect(tete(p2)).not.toContain("Works on Elpis");
    expect(derniere(p2)).toContain("<memory_update>");
    expect(derniere(p2)).toContain("Works on Elpis");
    await enregistrer(p2, "two", 2);

    const p3 = await tour("figee1", [
      q1,
      { role: "assistant", content: "one" },
      q2,
      { role: "assistant", content: "two" },
      { role: "user", content: "third" },
    ]);
    expect(p3.msgsForLlm.slice(0, p2.msgsForLlm.length)).toEqual(p2.msgsForLlm);
    expect(derniere(p3)).not.toContain("<memory_update>");
    expect(p3.memorySuffix).toBeNull();
    expect(p3.memorySnapshot).toBeUndefined();
  });

  it("a new conversation starts from the current memory", async () => {
    await reglages(true);
    const p = await tour("figee2", [{ role: "user", content: "hello" }]);
    expect(tete(p)).toContain("Works on Elpis");
    expect(p.memorySnapshot?.text).toContain("Works on Elpis");
  });

  it("memory turned off: no block, the stored snapshot is removed", async () => {
    await reglages(false);
    const p = await tour("figee1", [{ role: "user", content: "off" }]);
    expect(String(tete(p) ?? "")).not.toContain("Likes tea");
    expect(p.memorySnapshot).toBeNull();
    await finalizeTurnMeta(t.base, 1, "figee1", { memorySnapshot: null });
    expect((await getChat(t.base, 1, "figee1"))?.memory_snapshot).toBeNull();
  });
});
