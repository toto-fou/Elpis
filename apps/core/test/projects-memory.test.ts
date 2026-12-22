// SPDX-License-Identifier: MIT
/** apps/core/test/projects-memory.test.ts — memory of a project: store of its own per project and account, common profile, search kept to its chats, undo, removal with the project. */
import "./moteur-environnement";

import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { upsertChat } from "../src/chat/stockage";
import { memory } from "../src/memory/outil";
import type { ArgsMemoire } from "../src/memory/outil";
import { projectScope, resolvePaths, storeFor } from "../src/memory/portee";
import { creerFamilleMemoire } from "../src/memory/routes";
import { MarkdownMemoryProvider } from "../src/memory/fournisseur";
import { reglerJournalPourTests } from "../src/memory/journal";
import { sessionIndexMessage, sessionMessageByRef, sessionSearchSnippets } from "../src/memory/sessions";
import { projectRoutes } from "../src/projects/routes";
import { createProject, projectOfChat, setChatProject } from "../src/projects/store";
import { appTest } from "./aides";

let t: BaseDeTest;
let app: FastifyInstance;
let root = "";
let restore: () => void;
let uid = 1;

beforeEach(async () => {
  uid = 1;
  root = mkdtempSync(join(tmpdir(), "elpis-projects-memory-"));
  restore = surchargerConfig({ MEMORY_DIR: root });
  t = ouvrirBaseDeTest("sqlite");
  await initialiserBase(t.base);
  for (const name of ["alice", "bob"])
    await t.base.run(
      "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES(?,'s','h',0,0)",
      [name],
    );
  app = await appTest({
    familles: [creerFamilleMemoire({ base: t.base }), projectRoutes(t.base)],
    gardes: {
      session: (req) => {
        req.utilisateur = { id: uid, username: uid === 1 ? "alice" : "bob" };
      },
    },
  });
});
afterEach(async () => {
  await app.close();
  await t.fermer();
  restore();
  rmSync(root, { recursive: true, force: true });
});

type Json = Record<string, unknown> & { memory_md: { entries: string[] }; user_md: { entries: string[] } };
async function call(method: "GET" | "PUT" | "POST" | "DELETE", url: string, payload?: object) {
  const r = await app.inject({ method, url, ...(payload ? { payload } : {}) });
  return { status: r.statusCode, json: r.json<Json>() };
}
const state = async (id?: number): Promise<Json> =>
  (await call("GET", "/api/memory/state" + (id ? `?project_id=${id}` : ""))).json;

/** Adds an entry as the tool does from a chat of the scope. */
async function remember(scope: string, store: "memory" | "user", content: string) {
  return (await memory(
    { racine: root, scope: () => Promise.resolve(scope) },
    { username: "alice", chatId: "c1" },
    { action: "add", store, content } as ArgsMemoire,
  )) as { success?: boolean; op?: string };
}

describe("memory of a project", () => {
  it("keeps the notes of a project apart; the profile stays common", async () => {
    const a = await createProject(t.base, 1, "A");
    const b = await createProject(t.base, 1, "B");
    await remember(projectScope(a.id), "memory", "A uses tabs");
    await remember(projectScope(a.id), "user", "Speaks French");
    await remember("user", "memory", "General note");
    expect((await state(a.id)).memory_md.entries).toEqual(["A uses tabs"]);
    expect((await state(b.id)).memory_md.entries).toEqual([]);
    expect((await state()).memory_md.entries).toEqual(["General note"]);
    for (const id of [undefined, a.id, b.id])
      expect((await state(id)).user_md.entries).toEqual(["Speaks French"]);
  });

  it("edits and erases the notes of the project only; another account gets 404", async () => {
    const a = await createProject(t.base, 1, "A");
    const url = `/api/memory/state/memory?project_id=${a.id}`;
    await remember("user", "memory", "General note");
    expect((await call("PUT", url, { entries: ["Typed"] })).status).toBe(200);
    expect((await state(a.id)).memory_md.entries).toEqual(["Typed"]);
    uid = 2;
    expect((await call("PUT", url, { entries: ["Bob"] })).status).toBe(404);
    expect((await call("GET", `/api/memory/state?project_id=${a.id}`)).status).toBe(404);
    expect((await call("DELETE", `/api/memory/state?project_id=${a.id}`)).status).toBe(404);
    uid = 1;
    expect((await call("DELETE", `/api/memory/state?project_id=${a.id}`)).status).toBe(200);
    expect((await state(a.id)).memory_md.entries).toEqual([]);
    expect((await state()).memory_md.entries).toEqual(["General note"]);
  });

  it.each([["Typed"], []])("refuses an edit started before another write: %j", async (...typed) => {
    const a = await createProject(t.base, 1, "A");
    const url = `/api/memory/state/memory?project_id=${a.id}`;
    await remember(projectScope(a.id), "memory", "First");
    await remember(projectScope(a.id), "memory", "Second");
    const stale = await call("PUT", url, { entries: typed, before: ["First"] });
    expect([stale.status, stale.json["detail"]]).toEqual([409, "memory_changed"]);
    expect((await call("PUT", url, { entries: typed, before: ["First", "Second"] })).status).toBe(200);
    expect((await state(a.id)).memory_md.entries).toEqual(typed);
  });

  it("a new project starts with an empty memory, whatever a restored database left", async () => {
    await remember(projectScope(1), "memory", "Left over");
    expect((await call("POST", "/api/projects", { name: "A" })).json["id"]).toBe(1);
    expect((await state(1)).memory_md.entries).toEqual([]);
  });

  it("undoes a write where it was made", async () => {
    const a = await createProject(t.base, 1, "A");
    await remember("user", "memory", "General note");
    const { op } = await remember(projectScope(a.id), "memory", "Wrong");
    expect(op).toBeTruthy();
    expect((await call("GET", `/api/memory/ops/${op}`)).status).toBe(200);
    expect((await call("POST", `/api/memory/ops/${op}/undo`)).status).toBe(200);
    expect((await state(a.id)).memory_md.entries).toEqual([]);
    expect((await state()).memory_md.entries).toEqual(["General note"]);
  });

  it("goes with the project; the general memory stays", async () => {
    const a = await createProject(t.base, 1, "A");
    await remember(projectScope(a.id), "memory", "A uses tabs");
    await remember("user", "memory", "General note");
    const [file] = resolvePaths("alice", projectScope(a.id), root);
    expect(existsSync(file)).toBe(true);
    expect((await call("DELETE", `/api/projects/${a.id}`)).status).toBe(200);
    expect(existsSync(file)).toBe(false);
    expect(await storeFor("memory", "alice", "user", root).entries()).toEqual(["General note"]);
  });

  it("searches the chats of the project only, also by reference", async () => {
    const a = await createProject(t.base, 1, "A");
    for (const id of ["in", "out"]) {
      await upsertChat(t.base, 1, id, id, [], 1);
      await sessionIndexMessage(t.base, {
        user_id: 1,
        app: "chat",
        session_id: id,
        scope_key: "",
        role: "user",
        content: `alpha ${id}`,
      });
    }
    await sessionIndexMessage(t.base, {
      user_id: 1,
      app: "chat",
      session_id: "in#task-1",
      scope_key: "",
      role: "tool",
      content: "alpha subagent",
    });
    await setChatProject(t.base, 1, "in", a.id);
    expect(await projectOfChat(t.base, 1, "in")).toBe(a.id);
    expect(await projectOfChat(t.base, 2, "in")).toBeNull();
    const all = await sessionSearchSnippets(t.base, 1, "alpha");
    expect(all.map((r) => r.session_id).sort()).toEqual(["in", "in#task-1", "out"]);
    const kept = await sessionSearchSnippets(t.base, 1, "alpha", 5, null, a.id);
    expect(kept.map((r) => r.session_id).sort()).toEqual(["in", "in#task-1"]);
    const other = all.find((r) => r.session_id === "out");
    expect(await sessionMessageByRef(t.base, 1, other?.ref ?? 0, a.id)).toBeNull();
    expect(await sessionMessageByRef(t.base, 1, other?.ref ?? 0)).not.toBeNull();
  });

  it("dates the notes shown to the model, with the commit of the project when there is one", async () => {
    const scope = projectScope(7);
    const day = (d: number) => new Date(2026, 11, d, 12).getTime() / 1000;
    const write = async (d: number, args: Partial<ArgsMemoire>, commit: string | null) => {
      const undo = reglerJournalPourTests({ horloge: () => day(d) });
      try {
        const r = await memory(
          { racine: root, scope: () => Promise.resolve(scope), commit: () => Promise.resolve(commit) },
          { username: "alice", chatId: "c" },
          {
            action: "add",
            store: "memory",
            content: null,
            target: null,
            old_text: null,
            title: null,
            ...args,
          },
        );
        expect(r["ok"]).toBe(true);
      } finally {
        undo();
      }
    };
    await storeFor("memory", "alice", scope, root).add("older than the journal");
    await write(1, { content: "kept" }, null);
    await write(2, { content: "build with make" }, "1a2b3c4");
    await write(3, { action: "replace", target: "build with make", content: "build with npm" }, "5d6e7f8");
    const block = await new MarkdownMemoryProvider("alice", scope, root, {
      memoryLimit: 2200,
      userLimit: 1375,
    }).systemPromptBlock();
    expect(block).toMatch(/\] older than the journal/u);
    expect(block).toContain("] (2026-12-01) kept");
    expect(block).toContain("] (2026-12-03, commit 5d6e7f8) build with npm");
  });
});
