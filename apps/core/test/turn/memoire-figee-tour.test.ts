// SPDX-License-Identifier: MIT
/** apps/core/test/turn/memoire-figee-tour.test.ts — over real turns, a memory write leaves the prompt prefix byte-identical: only the next question carries the change. */
import "../moteur-environnement";

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { mergeUserSettings } from "@elpis/auth";
import type { Dict } from "@elpis/common";
import { config, overrideConfig } from "@elpis/config";
import { initDb } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const { folderMissing } = vi.hoisted(() => ({ folderMissing: vi.fn() }));
vi.mock("../../src/projects/folder", () => ({ folderMissing, folderCommit: vi.fn() }));

import { createProject, setChatProject, updateProject } from "../../src/projects/store";
import { finalizeTurnMeta, getChat, upsertChat } from "../../src/chat/stockage";
import { installerBaseExecutions } from "../../src/executions/registre";
import { brancherLlm } from "../../src/llm/branchement";
import { projectScope, storeFor } from "../../src/memory/portee";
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
  restore = overrideConfig({
    DB_PATH: join(tmpDir, "user_db", "app.db"),
    MEMORY_ENABLED: true,
    MEMORY_DIR: join(tmpDir, "memoire"),
  });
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
    ...(p.memorySuffix || p.dateSuffix
      ? { text: [p.memorySuffix, p.dateSuffix].filter(Boolean).join("\n\n") }
      : {}),
  });
  await finalizeTurnMeta(t.base, 1, p.chatId, {
    userSuffixes: suffixes,
    suffixDropFromRank: rang,
    ...(p.memorySnapshot !== undefined ? { memorySnapshot: p.memorySnapshot } : {}),
    headDate: p.headDate ?? null,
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

  it("a conversation continued another day keeps its head, the new date is announced once", async () => {
    await reglages(false);
    const messages: Dict[] = [];
    const plans: TurnPlan[] = [];
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      for (const [i, day] of [24, 25, 25, 26].entries()) {
        vi.setSystemTime(new Date(2026, 11, day, 12));
        messages.push({ role: "user", content: `question ${i}` });
        const p = await tour("date1", [...messages]);
        await enregistrer(p, `answer ${i}`, i + 1);
        messages.push({ role: "assistant", content: `answer ${i}` });
        plans.push(p);
      }
    } finally {
      vi.useRealTimers();
    }
    expect(tete(plans[0]!)).toContain("Today's date: December 24, 2026.");
    expect(plans.map((p) => p.dateSuffix)).toEqual([
      null,
      "<date_update>Today's date is now December 25, 2026.</date_update>",
      null,
      "<date_update>Today's date is now December 26, 2026.</date_update>",
    ]);
    for (const [i, p] of plans.slice(1).entries())
      expect(p.msgsForLlm.slice(0, plans[i]!.msgsForLlm.length)).toEqual(plans[i]!.msgsForLlm);
  });

  it("project guidance is frozen the same way, memory off", async () => {
    await reglages(false);
    const project = await createProject(t.base, 1, "Elpis");
    await upsertChat(t.base, 1, "project1", "t", [], 1);
    await setChatProject(t.base, 1, "project1", project.id);
    const q1 = { role: "user", content: "first" };
    const p1 = await tour("project1", [q1]);
    expect(tete(p1)).toContain("<project>\nName: Elpis\n</project>");
    await enregistrer(p1, "one", 2);

    await updateProject(t.base, 1, project.id, { instructions: "Be brief.", updated_at: project.updated_at });
    const p2 = await tour("project1", [
      q1,
      { role: "assistant", content: "one" },
      { role: "user", content: "second" },
    ]);
    expect(tete(p2)).toBe(tete(p1));
    expect(derniere(p2)).toContain("Be brief.");
    await enregistrer(p2, "two", 3);

    await setChatProject(t.base, 1, "project1", null);
    const p3 = await tour("project1", [
      q1,
      { role: "assistant", content: "one" },
      { role: "user", content: "x" },
    ]);
    // First question edited: every later announcement is gone with its question, this one says the project is.
    expect(derniere(p3)).toContain("this conversation has no project");
  });

  it("a project folder that disappears, then comes back, is announced once each time", async () => {
    await reglages(false);
    const project = await createProject(t.base, 1, "Site");
    await updateProject(t.base, 1, project.id, { folder: "code/site", updated_at: project.updated_at });
    await upsertChat(t.base, 1, "folder1", "t", [], 1);
    await setChatProject(t.base, 1, "folder1", project.id);
    const messages: Dict[] = [];
    const told: string[] = [];
    let head: unknown;
    for (const [i, missing] of [false, true, true, false].entries()) {
      folderMissing.mockResolvedValue(missing);
      messages.push({ role: "user", content: `question ${i}` });
      const p = await tour("folder1", [...messages]);
      head ??= tete(p);
      expect(tete(p)).toBe(head);
      const text = p.memorySuffix ?? "";
      told.push(text.includes("is missing now") ? "missing" : text.includes("Work there") ? "back" : text);
      await enregistrer(p, `answer ${i}`, i + 2);
      messages.push({ role: "assistant", content: `answer ${i}` });
    }
    expect(head).toContain("Folder: code/site (relative to /work). Work there");
    expect(told).toEqual(["", "missing", "", "back"]);
    expect(folderMissing).toHaveBeenLastCalledWith(1, "alice", "code/site");
  });

  it("a project note shown by its title comes whole with the question it answers, once, then replayed", async () => {
    await reglages(true);
    const project = await createProject(t.base, 1, "Billing");
    const notes = storeFor("memory", "alice", projectScope(project.key), config.MEMORY_DIR);
    await notes.add(`Invoice rounding\nDone on each line, never on the total. ${"detail ".repeat(60)}`);
    for (let i = 0; i < 20; i++) await notes.add(`Topic ${i}\n${"filler ".repeat(60)}`);
    await upsertChat(t.base, 1, "recall1", "t", [], 1);
    await setChatProject(t.base, 1, "recall1", project.id);
    const messages: Dict[] = [];
    const plans: TurnPlan[] = [];
    for (const [i, content] of [
      "hello",
      "how is invoice rounding done?",
      "invoice rounding again",
    ].entries()) {
      messages.push({ role: "user", content });
      const p = await tour("recall1", [...messages]);
      plans.push(p);
      await enregistrer(p, `answer ${i}`, i + 2);
      messages.push({ role: "assistant", content: `answer ${i}` });
    }
    const [p1, p2, p3] = plans as [TurnPlan, TurnPlan, TurnPlan];
    expect(tete(p1)).toContain("Invoice rounding");
    expect(tete(p1)).not.toContain("never on the total");
    expect(p1.memorySuffix).toBeNull();
    expect(derniere(p2)).toContain("<memory_recall>");
    expect(derniere(p2)).toContain("never on the total");
    expect(p3.memorySuffix).toBeNull();
    expect(p3.msgsForLlm.slice(0, p2.msgsForLlm.length)).toEqual(p2.msgsForLlm);

    // A change announces the notes, not their rules again.
    await notes.add("Decisions / Currency\nEuro only.");
    const p4 = await tour("recall1", [...messages, { role: "user", content: "hello again" }]);
    expect(tete(p4)).toBe(tete(p1));
    expect(tete(p4)).toContain("Folders, each for one question:");
    expect(derniere(p4)).toContain("Euro only.");
    expect(derniere(p4)).not.toContain("Folders, each for one question:");
  });

  it("keeps what was joined to the first questions of a long conversation", async () => {
    await upsertChat(t.base, 1, "long", "Long", [], 1);
    for (let i = 0; i < 60; i++)
      await finalizeTurnMeta(t.base, 1, "long", { userSuffixes: { [`${i}:q`]: `joined ${i}` } });
    expect(Object.keys((await getChat(t.base, 1, "long"))?.llm_user_suffixes ?? {})).toHaveLength(60);
  });

  it("a new conversation starts from the current memory", async () => {
    await reglages(true);
    const p = await tour("figee2", [{ role: "user", content: "hello" }]);
    expect(tete(p)).toContain("Works on Elpis");
    expect(p.memorySnapshot?.text).toContain("Works on Elpis");
  });

  it("memory turned off: no block, the changes announced earlier are cancelled", async () => {
    await reglages(false);
    const p = await tour("figee1", [{ role: "user", content: "off" }]);
    expect(String(tete(p) ?? "")).not.toContain("Likes tea");
    expect(derniere(p)).toContain("Your memory is now empty");
    expect(p.memorySnapshot?.text).toBe("");
    await finalizeTurnMeta(t.base, 1, "figee1", { memorySnapshot: null });
    expect((await getChat(t.base, 1, "figee1"))?.memory_snapshot).toBeNull();
  });
});
