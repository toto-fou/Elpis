// SPDX-License-Identifier: MIT
/** apps/core/test/projects.test.ts — projects: routes, account isolation, version check, moves, cap on active chats, deletion, block shown to the model. */
import "./moteur-environnement";

import { initDb } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { creerFamilleChats } from "../src/chat/routes-chats";
import { archiveChatsBeyondCap, getChat, listChats, upsertChat } from "../src/chat/stockage";
import { projectRoutes } from "../src/projects/routes";
import { getProject, projectBlock, setChatProject } from "../src/projects/store";
import { appTest } from "./aides";

let t: BaseDeTest;
let app: FastifyInstance;
let uid = 1;

beforeEach(async () => {
  uid = 1;
  t = ouvrirBaseDeTest("sqlite");
  await initDb(t.base);
  for (const name of ["alice", "bob"])
    await t.base.run(
      "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES(?,'s','h',0,0)",
      [name],
    );
  app = await appTest({
    familles: [creerFamilleChats({ base: t.base }), projectRoutes(t.base)],
    gardes: {
      session: (req) => {
        req.utilisateur = { id: uid, username: "x" };
      },
    },
  });
});
afterEach(async () => {
  await app.close();
  await t.fermer();
});

type Json = Record<string, unknown> & { id: string; updated_at: number; items: Record<string, unknown>[] };
async function call(method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, payload?: object) {
  const r = await app.inject({ method, url, ...(payload ? { payload } : {}) });
  return { status: r.statusCode, json: r.json<Json>() };
}
const create = async (name: string): Promise<Json> => (await call("POST", "/api/projects", { name })).json;

describe("projects", () => {
  it("creates, lists, edits; a name is unique for the account and trimmed", async () => {
    const p = await create("  Elpis ");
    expect(p["name"]).toBe("Elpis");
    expect((await call("POST", "/api/projects", { name: "Elpis" })).status).toBe(409);
    expect((await call("POST", "/api/projects", { name: "   " })).status).toBe(422);
    const edited = await call("PATCH", `/api/projects/${p.id}`, {
      instructions: "Answer in French.",
      updated_at: p.updated_at,
    });
    expect(edited.json).toMatchObject({ name: "Elpis", instructions: "Answer in French." });
    expect((await call("GET", "/api/projects")).json.items).toHaveLength(1);
  });

  it("refuses an edit started from an older version", async () => {
    const p = await create("A");
    const stale = p.updated_at - 1;
    const r = await call("PATCH", `/api/projects/${p.id}`, { name: "B", updated_at: stale });
    expect([r.status, r.json["detail"]]).toEqual([409, "project_changed"]);
  });

  it("is known by a random id; its number, or one that looks like it, opens nothing", async () => {
    const p = await create("A");
    expect(p.id).toMatch(/^[\da-f]{24}$/u);
    expect(Object.keys(p).sort()).toEqual(["folder", "id", "instructions", "name", "updated_at"]);
    const chat = String((await call("POST", "/api/saved/chats/new", { project_id: p.id })).json.id);
    const shown = (await call("GET", `/api/saved/chats/${chat}`)).json;
    expect(shown).not.toHaveProperty("project_public_id");
    const key = (await getProject(t.base, 1, p.id))?.key;
    for (const id of [key, `${key}.0`, `0${key}`, "", "null"]) {
      const edit = { name: "B", updated_at: p.updated_at };
      expect((await call("PATCH", `/api/projects/${id}`, edit)).status).toBeGreaterThanOrEqual(404);
      expect((await call("PUT", `/api/saved/chats/${chat}/project`, { project_id: String(id) })).status).toBe(
        404,
      );
    }
    expect((await call("PUT", `/api/saved/chats/${chat}/project`, { project_id: key })).status).toBe(422);
    expect((await call("GET", "/api/projects")).json.items).toEqual([p]);
    expect((await call("GET", "/api/saved/chats")).json.items[0]?.["project_id"]).toBe(p.id);
  });

  it("keeps projects of other accounts out of reach", async () => {
    const p = await create("A");
    uid = 2;
    await upsertChat(t.base, 2, "bob-chat", "t", [], 1);
    expect((await call("GET", "/api/projects")).json.items).toEqual([]);
    expect(
      (await call("PATCH", `/api/projects/${p.id}`, { name: "B", updated_at: p.updated_at })).status,
    ).toBe(404);
    expect((await call("DELETE", `/api/projects/${p.id}`)).status).toBe(404);
    expect((await call("PUT", "/api/saved/chats/bob-chat/project", { project_id: p.id })).status).toBe(404);
    const created = await call("POST", "/api/saved/chats/new", { project_id: p.id });
    expect((await getChat(t.base, 2, String(created.json.id)))?.project_id).toBeNull();
  });

  it("starts a chat in a project, moves it out and back", async () => {
    const p = await create("A");
    const id = String((await call("POST", "/api/saved/chats/new", { project_id: p.id })).json.id);
    expect((await call("GET", "/api/saved/chats")).json.items[0]?.["project_id"]).toBe(p.id);
    expect((await call("GET", `/api/saved/chats/${id}`)).json["project_id"]).toBe(p.id);
    expect((await call("PUT", `/api/saved/chats/${id}/project`, { project_id: null })).status).toBe(200);
    expect((await getChat(t.base, 1, id))?.project_id).toBeNull();
  });

  it("never counts nor archives a project chat for the cap", async () => {
    vi.stubEnv("APP_MAX_RECENT_CHATS", "1");
    try {
      const p = await create("A");
      for (let i = 0; i < 5; i++) await upsertChat(t.base, 1, `c${i}`, "t", [], i + 1);
      for (const id of ["c0", "c1"]) await setChatProject(t.base, 1, id, p.id);
      await archiveChatsBeyondCap(t.base, 1);
      expect((await listChats(t.base, 1, 0)).map((c) => c.id)).toEqual(["c4", "c1", "c0"]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("archives the chats beyond the cap once out of their project", async () => {
    vi.stubEnv("APP_MAX_RECENT_CHATS", "2");
    try {
      const p = await create("A");
      for (let i = 0; i < 5; i++) await upsertChat(t.base, 1, `c${i}`, "t", [], i + 1);
      for (const id of ["c0", "c1", "c4"]) await setChatProject(t.base, 1, id, p.id);
      const moved = await call("PUT", "/api/saved/chats/c0/project", { project_id: null });
      expect(moved.json["archived"]).toBe(1);
      expect((await call("DELETE", `/api/projects/${p.id}`)).json["archived"]).toBe(2);
      await archiveChatsBeyondCap(t.base, 1);
      expect((await listChats(t.base, 1, 0)).map((c) => c.id)).toEqual(["c4", "c3"]);
      expect((await listChats(t.base, 1, 1)).map((c) => c.id)).toEqual(["c2", "c1", "c0"]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("a chat whose project is gone or has no id stays listed, whatever the cap", async () => {
    vi.stubEnv("APP_MAX_RECENT_CHATS", "2");
    try {
      const p = await create("A");
      for (let i = 0; i < 5; i++) await upsertChat(t.base, 1, `c${i}`, "t", [], i + 1);
      await setChatProject(t.base, 1, "c0", p.id);
      await t.base.run("UPDATE chats SET project_id=999 WHERE id='c1'");
      await t.base.run("UPDATE projects SET public_id=NULL");
      const listed = (await listChats(t.base, 1, 0)).map((c) => [c.id, c.project_id]);
      expect(listed).toEqual([
        ["c4", null],
        ["c3", null],
        ["c2", null],
        ["c1", null],
        ["c0", null],
      ]);
      expect((await getChat(t.base, 1, "c0"))?.project_id).toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("a chat asked in a project deleted meanwhile says it has none", async () => {
    const r = await call("POST", "/api/saved/chats/new", { project_id: "0123456789abcdef01234567" });
    expect(r.json["project_id"]).toBeNull();
  });

  it.each(["keep", "delete"])(
    "deletes a project: chats=%s, an archived chat is always kept",
    async (chats) => {
      const p = await create("A");
      for (const id of ["active", "archived"]) {
        await upsertChat(t.base, 1, id, "t", [], 1);
        await setChatProject(t.base, 1, id, p.id);
      }
      await call("POST", "/api/saved/chats/archived/archive");
      expect((await call("DELETE", `/api/projects/${p.id}?chats=${chats}`)).status).toBe(200);
      const active = await getChat(t.base, 1, "active");
      if (chats === "keep") expect(active?.project_id).toBeNull();
      else expect(active).toBeNull();
      expect((await getChat(t.base, 1, "archived"))?.project_id).toBeNull();
    },
  );

  it("keeps the folder relative to the sandbox root and refuses a way out", async () => {
    let p = await create("A");
    const link = async (folder: string) => {
      const r = await call("PATCH", `/api/projects/${p.id}`, { folder, updated_at: p.updated_at });
      if (r.status === 200) p = r.json;
      return r;
    };
    expect((await link("/work/code/./web/")).json["folder"]).toBe("code/web");
    for (const bad of ["../x", "/etc", "a\nb", "."]) expect((await link(bad)).status).toBe(422);
    expect((await link("")).json["folder"]).toBe("");
  });

  it("shows the model the name, and the guidance only when there is some", () => {
    const p = { id: "a1", name: "A", instructions: "", folder: "", updated_at: 0 };
    expect(projectBlock(p)).toBe("<project>\nName: A\n</project>");
    expect(projectBlock({ ...p, instructions: "Be brief." })).toContain("Be brief.\n</project>");
    expect(projectBlock({ ...p, folder: "code/web" })).toContain("Folder: code/web");
    expect(projectBlock(p, true)).toContain("Memory:");
    const gone = projectBlock({ ...p, folder: "code/web" }, false, true);
    expect(gone).toContain("Folder: code/web (relative to /work) is missing now");
    expect(gone).not.toContain("Work there");
  });
});
