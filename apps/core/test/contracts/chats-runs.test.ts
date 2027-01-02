// SPDX-License-Identifier: MIT
/** apps/core/test/contracts/chats-runs.test.ts — contrats des conversations, des exécutions et du pilotage d'un tour rejoués contre le core TS réel. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { CONTRATS_REST, schemaExportExecution, schemaReponseNouveauChat } from "@elpis/contracts";
import { upsertChat } from "../../src/chat/stockage";
import { cle, creerCompte, demarrerCore, verifierReponse } from "./aides";
import type { CoreDeTest } from "./aides";
import { planApprovals } from "../../src/loop/approvals";

let core: CoreDeTest;
let cookie = "";
let uid = 0;

beforeAll(async () => {
  core = await demarrerCore();
  uid = await creerCompte(core.base, "zoe", "mdp-de-zoe-1");
  cookie = await core.connecter("zoe", "mdp-de-zoe-1");
});

afterAll(async () => {
  await core.fermer();
});

async function nouveauChat(corps?: unknown): Promise<string> {
  return schemaReponseNouveauChat.parse(
    await core.appeler("POST", "/api/saved/chats/new", { cookie, ...(corps === undefined ? {} : { corps }) }),
  ).id;
}

async function insererExecution(id: string, parent = ""): Promise<void> {
  await core.base.run(
    "INSERT INTO runs(id, kind, user_id, chat_id, parent_id, model, engine, started_at, ended_at, status, input_tokens, tool_families) " +
      "VALUES (?, 'chat', ?, 'c1', ?, 'm', 'builtin', 1700000000, 1700000010.5, 'ok', 1000, '{\"fs\": 2}')",
    [id, uid, parent],
  );
}

describe("contrats REST : conversations (core réel)", () => {
  it("création, lecture, renommage, outils, mode plan, recherche, archivage, suppression", async () => {
    const a = await nouveauChat();
    const b = await nouveauChat({ plan_mode: true });
    await core.appeler("POST", "/api/saved/chats/new", { cookie, corps: { plan_mode: "oui" } });
    expect(
      await core.appeler("PATCH", `/api/saved/chats/${a}`, { cookie, corps: { title: "Plan de test" } }),
    ).toEqual({
      ok: true,
    });
    await core.appeler("PUT", `/api/saved/chats/${a}/tools`, { cookie, corps: { tools: ["fs", "shell"] } });
    await core.appeler("PUT", `/api/saved/chats/inconnu/tools`, { cookie, corps: { tools: ["fs"] } });
    expect(
      await core.appeler("PUT", `/api/saved/chats/${a}/plan-mode`, { cookie, corps: { plan_mode: false } }),
    ).toEqual({ ok: true, plan_mode: false });
    expect(
      await core.appeler("PUT", `/api/saved/chats/${a}/approval-mode`, {
        cookie,
        corps: { approval_mode: "step" },
      }),
    ).toEqual({ ok: true });
    await core.appeler("PUT", "/api/saved/chats/inconnu/approval-mode", {
      cookie,
      corps: { approval_mode: "auto" },
    });
    const messages = [
      { role: "user", content: "Bonjour é" },
      { role: "assistant", content: "Salut", metrics: { tokens: 3 }, run_ids: ["chat-a1"] },
    ];
    await upsertChat(core.base, uid, a, "Plan de test", messages, Date.now() / 1000);
    expect(await core.appeler("GET", `/api/saved/chats/${a}`, { cookie })).toMatchObject({
      title: "Plan de test",
      tools: ["fs", "shell"],
      messages,
      approval_mode: "step",
    });
    const c = await nouveauChat({ approval_mode: "auto" });
    expect(await core.appeler("GET", `/api/saved/chats/${c}`, { cookie })).toMatchObject({
      approval_mode: "auto",
    });
    expect(await core.appeler("GET", `/api/saved/chats/${b}`, { cookie })).not.toHaveProperty(
      "approval_mode",
    );
    await core.appeler("DELETE", `/api/saved/chats/${c}`, { cookie });
    expect(await core.appeler("GET", `/api/saved/chats/${b}`, { cookie })).toMatchObject({ plan_mode: true });
    expect(await core.appeler("GET", `/api/saved/chats/${b}`, { cookie })).not.toHaveProperty(
      "memory_snapshot",
    );
    await core.appeler("GET", "/api/saved/chats/inconnu", { cookie });
    expect(await core.appeler("GET", "/api/saved/chats", { cookie })).toMatchObject({
      items: [{ id: a }, { id: b }],
    });
    await core.appeler("GET", "/api/saved/chats/search?q=plan", { cookie });
    expect(await core.appeler("GET", "/api/saved/chats/search?q=bonjour", { cookie })).toMatchObject({
      items: [{ id: a, excerpt: ["", "Bonjour", " é Salut"] }],
    });
    await core.appeler("GET", "/api/saved/chats/search?q=", { cookie });
    await core.appeler("POST", `/api/saved/chats/${a}/archive`, { cookie });
    await core.appeler("GET", "/api/saved/chats?archived=1", { cookie });
    await core.appeler("POST", `/api/saved/chats/${a}/unarchive`, { cookie });
    await core.appeler("POST", "/api/saved/chats/archive-batch", { cookie, corps: { ids: [a, "inconnu"] } });
    await core.appeler("POST", "/api/saved/chats/delete-batch", { cookie, corps: { ids: [a] } });
    await core.appeler("POST", "/api/saved/chats/delete-batch", { cookie, corps: { ids: "x" } });
    await core.appeler("DELETE", `/api/saved/chats/${b}`, { cookie });
    await core.appeler("DELETE", `/api/saved/chats/${b}`, { cookie });
    await nouveauChat();
    expect(await core.appeler("POST", "/api/saved/chats/clear-all", { cookie })).toEqual({
      ok: true,
      deleted: 1,
    });
    expect(await core.appeler("GET", "/api/inbox/count", { cookie })).toEqual({ count: 0, prompts: 0 });
    await core.appeler("GET", "/api/saved/chats");
  });
});

describe("contrats REST : exécutions et pilotage du tour (core réel)", () => {
  it("exécution et filles, chronologie, export ; état de génération, runs actifs, arrêts", async () => {
    await insererExecution("chat-a1");
    await insererExecution("subagent-b2", "chat-a1");
    await core.base.run(
      "INSERT INTO usage_events(ts, user_id, source, model, connector, input_tokens, duration_ms, iterations, run_id) " +
        "VALUES (1700000003.5, ?, 'chat', 'm', 'builtin', 600, 1500, 1, 'chat-a1')",
      [uid],
    );
    await core.base.run(
      "INSERT INTO tool_call_metrics(run_id, user_id, tool_name, status, duration_ms, ts, call_id, started_at, category, exit_code) " +
        "VALUES ('chat-a1', ?, 'execute_shell', 'success', 900, 1700000005, 'call_1', 1700000004.25, 'shell', 0)",
      [uid],
    );
    const chrono = await core.appeler("GET", "/api/runs/chat-a1/timeline", { cookie });
    expect(chrono).toMatchObject({
      run: { tool_families: { fs: 2 } },
      events: [{ type: "child" }, { type: "llm" }, { type: "tool" }],
      children: [{ id: "subagent-b2", children: [] }],
    });
    await core.appeler("GET", "/api/runs/inconnu-x/timeline", { cookie });
    const r = await core.app.inject({ method: "GET", url: "/api/runs/chat-a1/export", headers: { cookie } });
    expect(r.headers["content-disposition"]).toContain("execution-chat-a1.json");
    verifierReponse("GET", "/api/runs/chat-a1/export", r.statusCode, r.body, core.couvertes);
    expect(schemaExportExecution.parse(JSON.parse(r.body)).children_timelines).toHaveLength(1);

    const chat = await nouveauChat();
    expect(await core.appeler("GET", `/api/chat/${chat}/generation-status`, { cookie })).toEqual({
      generation_running: false,
      run_id: null,
      resumable: false,
    });
    expect(await core.appeler("GET", "/api/chats/active-runs", { cookie })).toEqual({ chat_ids: [] });
    expect(await core.appeler("POST", "/api/chat/cancel", { cookie, corps: { chat_id: chat } })).toEqual({
      status: "cancelled",
    });
    await core.appeler("POST", "/api/chat/cancel", { cookie, corps: {} });
    const nothingPending = { chat_id: chat, call_id: "c1", answer: "once" };
    expect(await core.appeler("POST", "/api/chat/approval", { cookie, corps: nothingPending })).toEqual({
      detail: "no_pending_approval",
    });
    const payload = { beta_features: { approvals: true } };
    await core.app.inject({ method: "PUT", url: "/api/settings", headers: { cookie }, payload });
    const requests: unknown[] = [];
    /** The outcome of a push of `repo` as call `id`, once its card is answered. */
    const pushed = async (id: string, repo: string, answer: string, comment?: string) => {
      const call = { call_id: id, tool_name: "git_submit", final_args: { repo }, meta: null };
      const gate = await planApprovals([call], {
        offered: () => true,
        confirmations: new Map([["git_submit", { rule: "git_push" as const }]]),
        readOnlyTools: undefined,
        userId: uid,
        chatId: chat,
        askApprovals: true,
        cleared: new Set(),
        onEvent: (e) => void requests.push(e),
        signal: undefined,
      });
      const outcome = gate?.(0);
      await vi.waitFor(() =>
        expect(requests.at(-1)).toMatchObject({ call_id: id, scopes: ["once", "chat", "account"] }),
      );
      const corps = { chat_id: chat, call_id: id, answer, comment };
      expect(await core.appeler("POST", "/api/chat/approval", { cookie, corps })).toEqual({ ok: true });
      return outcome;
    };
    expect(await pushed("c1", "portal", "chat")).toBeNull();
    expect(await pushed("c2", "billing", "account")).toBeNull();
    const long = "Use a draft. ".repeat(1000);
    expect(await pushed("c3", "other", "deny", ` ${long} `)).toContain(long.trim());
    const opened = (): Promise<unknown> => core.appeler("GET", `/api/saved/chats/${chat}`, { cookie });
    const settings = (): Promise<unknown> => core.appeler("GET", "/api/settings", { cookie });
    expect(await opened()).toMatchObject({ approval_grants: ["git_push:portal"] });
    expect(await settings()).toMatchObject({ approval_always: ["git_push:billing"] });
    const revoke = (key: string, chatId = ""): Promise<unknown> => {
      const url = `/api/chat/approval-grants?${new URLSearchParams({ key, chat_id: chatId })}`;
      return core.appeler("DELETE", url, { cookie });
    };
    expect(await revoke("git_push:portal", chat)).toEqual({ ok: true });
    expect(await revoke("git_push:billing")).toEqual({ ok: true });
    await revoke("git_push:portal", "unknown");
    await revoke("");
    expect(await opened()).not.toHaveProperty("approval_grants");
    expect(await settings()).toMatchObject({ approval_always: [] });
    expect(
      await core.appeler("POST", "/api/chat/task-cancel", { cookie, corps: { child_id: "x1" } }),
    ).toEqual({
      status: "cancelled",
      active: false,
    });
    await core.appeler("POST", "/api/chat/task-cancel", { cookie, corps: {} });
    expect(await core.appeler("POST", "/api/chat/reasoning-end", { cookie, corps: {} })).toEqual({
      ok: false,
      reason: "no_chat",
    });
    await core.appeler("POST", "/api/chat/reasoning-end", { cookie, corps: { chat_id: chat } });
    await core.appeler("POST", "/api/chat/reasoning-end", { cookie, corps: { chat_id: "inconnu" } });
  });

  it("toutes les routes des domaines chats et runs ont été interrogées", () => {
    const attendues = CONTRATS_REST.filter((r) => r.domaine === "chats" || r.domaine === "runs").map(cle);
    expect([...core.couvertes].filter((k) => attendues.includes(k)).sort()).toEqual([...attendues].sort());
  });
});
