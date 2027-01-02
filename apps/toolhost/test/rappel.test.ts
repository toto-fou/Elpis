// SPDX-License-Identifier: MIT
/** apps/toolhost/test/rappel.test.ts — callback client to the internal API of the core: inactive without URL, silent refusals, short cache, secrets never logged. */
import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";

import { IMPORT_KEPT } from "../src/files";
import { IDENTITY_HEADER, verify } from "@elpis/security";
import { afterEach, describe, expect, it } from "vitest";

import { CallbackClient } from "../src/callback";
import { journalMuet, lignesJournal, SVC } from "./aides";

interface RecordedCall {
  method: string;
  url: string;
  auth: string | undefined;
  identity?: string | undefined;
  body: string;
}

const servers: Server[] = [];

afterEach(async () => {
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    await new Promise((done) => s.close(done));
  }
});

async function core(
  replies: Record<string, [number, string]>,
): Promise<{ url: string; calls: RecordedCall[] }> {
  const calls: RecordedCall[] = [];
  const s = createServer((req, res) => {
    let body = "";
    req.on("data", (m: Buffer) => (body += m.toString()));
    req.on("end", () => {
      const identity = req.headers[IDENTITY_HEADER.toLowerCase()];
      calls.push({
        method: req.method ?? "",
        url: req.url ?? "",
        auth: req.headers.authorization,
        identity: Array.isArray(identity) ? identity[0] : identity,
        body,
      });
      const routePath = (req.url ?? "").split("?")[0] ?? "";
      const [status, text] = replies[routePath] ?? [404, "{}"];
      res.writeHead(status, { "content-type": "application/json" }).end(text);
    });
  });
  await new Promise<void>((done) => s.listen(0, "127.0.0.1", done));
  servers.push(s);
  return { url: `http://127.0.0.1:${(s.address() as AddressInfo).port}/`, calls };
}

describe("callback client", () => {
  it("inactive without the core URL or without a token: everything returns empty, no call", async () => {
    for (const [appUrl, token] of [
      ["", SVC],
      ["http://127.0.0.1:1", ""],
    ] as const) {
      const c = new CallbackClient({ appUrl, jeton: token, journal: journalMuet });
      expect(c.enabled).toBe(false);
      expect(await c.introspectToken("ept_x")).toBeNull();
      expect(await c.identityForUsername("a")).toBeNull();
      expect(await c.gitCredential({ user_id: 1, username: "u" }, "https://h/r.git")).toBeNull();
    }
  });

  it("isAccountRefused: true only when the core answers that the account is unknown or suspended; silent or failing core: false", async () => {
    const c0 = await core({
      "/api/internal/identity": [200, '{"ok":false}'],
    });
    const refusing = new CallbackClient({ appUrl: c0.url, jeton: SVC, journal: journalMuet });
    expect(await refusing.isAccountRefused("sam")).toBe(true);
    expect(await refusing.identityForUsername("sam")).toBeNull();
    const failing = await core({ "/api/internal/identity": [500, "{}"] });
    const c = new CallbackClient({ appUrl: failing.url, jeton: SVC, journal: journalMuet });
    expect(await c.isAccountRefused("sam")).toBe(false);
    const mute = new CallbackClient({ appUrl: "http://127.0.0.1:1", jeton: SVC, journal: journalMuet });
    expect(await mute.isAccountRefused("sam")).toBe(false);
    const inactive = new CallbackClient({ appUrl: "", jeton: SVC, journal: journalMuet });
    expect(await inactive.isAccountRefused("sam")).toBe(false);
  });

  it("origin forms, service token as Bearer, parameters in the query, short cache", async () => {
    const c0 = await core({
      "/api/internal/tokens/introspect": [
        200,
        '{"ok":true,"user_id":7,"username":"bob","kind":null,"families":["git"]}',
      ],
      "/api/internal/identity": [
        200,
        '{"ok":true,"user_id":7,"username":"bob","network_profile_id":null,"is_admin":true}',
      ],
      "/api/internal/git/credential": [
        200,
        '{"ok":true,"credential":{"username":"ci","token":"ghp_secret","host":"github.com"}}',
      ],
      "/api/internal/git/connector-hosts": [
        200,
        '{"ok":true,"scopes":[{"host":"github.com","path":"","exact":false}]}',
      ],
    });
    const c = new CallbackClient({ appUrl: c0.url, jeton: SVC, journal: journalMuet });
    expect(await c.introspectToken("ept_abc")).toEqual({
      user_id: 7,
      username: "bob",
      kind: "",
      families: ["git"],
    });
    expect(await c.identityForUsername("bob")).toEqual({
      user_id: 7,
      username: "bob",
      network_profile_id: "",
      is_admin: true,
    });
    const bob = { user_id: 7, username: "bob" };
    expect(await c.gitCredential(bob, "https://github.com/o/r.git")).toEqual({
      username: "ci",
      token: "ghp_secret",
      host: "github.com",
    });
    expect(await c.connectorScopes(bob)).toEqual([{ host: "github.com", path: "", exact: false }]);
    expect(c0.calls.map((a) => `${a.method} ${a.url}`)).toEqual([
      "POST /api/internal/tokens/introspect",
      "GET /api/internal/identity?username=bob",
      "GET /api/internal/git/credential?remote_url=https%3A%2F%2Fgithub.com%2Fo%2Fr.git",
      "GET /api/internal/git/connector-hosts",
    ]);
    expect(c0.calls.every((a) => a.auth === `Bearer ${SVC}`)).toBe(true);
    expect(verify(c0.calls[2]?.identity, SVC)).toMatchObject(bob);
    expect(verify(c0.calls[3]?.identity, SVC)).toMatchObject(bob);
    expect(JSON.parse(c0.calls[0]?.body ?? "")).toEqual({ token: "ept_abc" });
    await c.identityForUsername("bob");
    await c.connectorScopes(bob);
    await c.gitCredential(bob, "https://github.com/o/r.git");
    expect(c0.calls).toHaveLength(4);
    await c.gitCredential({ user_id: 7, username: "bob2" }, "https://github.com/o/r.git");
    await c.gitCredential({ user_id: 8, username: "bob" }, "https://github.com/o/r.git");
    expect(c0.calls).toHaveLength(6);
    expect(verify(c0.calls[5]?.identity, SVC)).toMatchObject({ user_id: 8, username: "bob" });
    expect(await c.gitCredential({ user_id: 7, username: "" }, "https://github.com/o/r.git")).toBeNull();
    expect(c0.calls).toHaveLength(6);
    c.clearCache();
    await c.connectorScopes(bob);
    expect(c0.calls).toHaveLength(7);
  });

  it("Git account scopes: host, path, exact case; unreadable entries dropped; read once per signed account", async () => {
    const c0 = await core({
      "/api/internal/git/connector-hosts": [
        200,
        JSON.stringify({
          ok: true,
          hosts: ["github.com"],
          scopes: [
            { host: "github.com", path: "acme", exact: true },
            { host: "git.lan:3000", path: "", exact: false },
            // Without its path or its case, a scope would cover more than the account: left out.
            { host: "sans-chemin.lan", exact: false },
            { host: "sans-casse.lan", path: "p" },
            { host: "casse-illisible.lan", path: "p", exact: "oui" },
            { host: "", path: "x" },
            { path: "y" },
            "pas un objet",
            null,
          ],
        }),
      ],
    });
    const c = new CallbackClient({ appUrl: c0.url, jeton: SVC, journal: journalMuet });
    const bob = { user_id: 7, username: "bob" };
    const expected = [
      { host: "github.com", path: "acme", exact: true },
      { host: "git.lan:3000", path: "", exact: false },
    ];
    expect(await c.connectorScopes(bob)).toEqual(expected);
    expect(await c.connectorScopes(bob)).toEqual(expected);
    expect(c0.calls.map((a) => `${a.method} ${a.url}`)).toEqual(["GET /api/internal/git/connector-hosts"]);
    expect(verify(c0.calls[0]?.identity, SVC)).toMatchObject(bob);
    await c.connectorScopes({ user_id: 8, username: "bob" });
    expect(c0.calls).toHaveLength(2);
    expect(await c.connectorScopes({ user_id: 7, username: "" })).toEqual([]);
    expect(await c.connectorScopes({ user_id: 0, username: "bob" })).toEqual([]);
    expect(c0.calls).toHaveLength(2);
    c.clearCache();
    await c.connectorScopes(bob);
    expect(c0.calls).toHaveLength(3);
  });

  it("scopes of the Git accounts: a core that does not give them is a failure, never an account without any", async () => {
    const bob = { user_id: 7, username: "bob" };
    const replies: [number, string][] = [
      [200, '{"ok":true,"hosts":["a.lan"]}'],
      [200, "not json"],
      [403, '{"detail":"no"}'],
      [500, "{}"],
    ];
    const clients = [
      { appUrl: "", jeton: SVC },
      { appUrl: "http://127.0.0.1:1", jeton: "" },
      { appUrl: "http://127.0.0.1:1", jeton: SVC },
    ];
    for (const reply of replies)
      clients.push({ appUrl: (await core({ "/api/internal/git/connector-hosts": reply })).url, jeton: SVC });
    for (const o of clients)
      await expect(
        new CallbackClient({ ...o, journal: journalMuet, timeoutMs: 500 }).connectorScopes(bob),
        JSON.stringify(o),
      ).rejects.toThrow("git accounts unavailable");
  });

  it("git credential: conversation and sub-agent of the call signed and in the cache key (the parent's entry never serves a sub-agent)", async () => {
    const c0 = await core({
      "/api/internal/git/credential": [
        200,
        '{"ok":true,"credential":{"username":"ci","token":"ghp_secret","host":"github.com"}}',
      ],
    });
    const c = new CallbackClient({ appUrl: c0.url, jeton: SVC, journal: journalMuet });
    const url = "https://github.com/o/r.git";
    const parent = { user_id: 7, username: "bob", chat_id: "c-1" };
    const child = { ...parent, chat_id: "c-1#task-a1", subagent: { type: "explore", id: "a1" } };
    await c.gitCredential(parent, url);
    await c.gitCredential(parent, url);
    expect(c0.calls).toHaveLength(1);
    await c.gitCredential(child, url);
    await c.gitCredential({ ...child, subagent: { type: "explore", id: "a2" } }, url);
    await c.gitCredential({ ...parent, chat_id: "routine:3:run:9" }, url);
    expect(c0.calls).toHaveLength(4);
    expect(verify(c0.calls[0]?.identity, SVC)).toMatchObject(parent);
    expect(verify(c0.calls[0]?.identity, SVC)?.subagent).toBeUndefined();
    expect(verify(c0.calls[1]?.identity, SVC)).toMatchObject({
      chat_id: "c-1#task-a1",
      subagent: { type: "explore", id: "a1", browser_session: "isolated" },
    });
    expect(verify(c0.calls[3]?.identity, SVC)).toMatchObject({ chat_id: "routine:3:run:9" });
  });

  it("PR: core outcome returned as is, 4xx refusal → `rejected`, 5xx or reply without an outcome → unreachable", async () => {
    const account = { user_id: 7, username: "bob" };
    const request = {
      remote_url: "https://h/o/r.git",
      head: "agent/x",
      base: "main",
      title: "t",
      body: "",
      draft: true,
    };
    const openPr = async (status: number, text: string): Promise<unknown> => {
      const c0 = await core({ "/api/internal/git/pr": [status, text] });
      return new CallbackClient({ appUrl: c0.url, jeton: SVC, journal: journalMuet }).openPr(
        account,
        request,
      );
    };
    expect(await openPr(200, '{"ok":true,"result":{"outcome":"no_api","provider_type":"generic"}}')).toEqual({
      outcome: "no_api",
      provider_type: "generic",
    });
    expect(await openPr(422, '{"detail":[]}')).toEqual({ outcome: "rejected", status: 422 });
    expect(await openPr(401, "{}")).toEqual({ outcome: "rejected", status: 401 });
    expect(await openPr(500, "{}")).toBeNull();
    expect(await openPr(200, '{"ok":true,"result":{"pas":"d\'issue"}}')).toBeNull();
  });

  it("refusal, false `ok`, malformed reply or unreachable core: empty, logged without a secret", async () => {
    lignesJournal.length = 0;
    const c0 = await core({
      "/api/internal/tokens/introspect": [401, '{"detail":"service token required"}'],
      "/api/internal/identity": [200, '{"ok":true,"username":"sans-id"}'],
      "/api/internal/git/credential": [200, '{"ok":false}'],
      "/api/internal/git/connector-hosts": [200, "pas du json"],
    });
    const c = new CallbackClient({ appUrl: c0.url, jeton: SVC, journal: journalMuet });
    expect(await c.introspectToken("ept_secret_du_client")).toBeNull();
    expect(await c.identityForUsername("x")).toBeNull();
    expect(await c.gitCredential({ user_id: 3, username: "x" }, "https://h/r.git?jeton=secret")).toBeNull();
    const dead = new CallbackClient({
      appUrl: "http://127.0.0.1:1",
      jeton: SVC,
      journal: journalMuet,
      timeoutMs: 500,
    });
    expect(await dead.identityForUsername("x")).toBeNull();
    const journal = lignesJournal.join("\n");
    expect(journal).toContain("[toolhost.client] POST /api/internal/tokens/introspect → 401");
    expect(journal).toContain("GET /api/internal/identity unreachable: ");
    for (const secret of [SVC, "ept_secret_du_client", "jeton=secret"]) expect(journal).not.toContain(secret);
  });

  it("account quota (cached), git credential saved and legacy credentials imported (never cached)", async () => {
    lignesJournal.length = 0;
    const c0 = await core({
      "/api/internal/sandbox/quota": [200, '{"ok":true,"quota_mb":250}'],
      "/api/internal/git/credential": [200, '{"ok":true,"saved":true,"connector_id":4,"host":"h"}'],
      "/api/internal/git/legacy-credentials": [200, '{"ok":true,"created":2}'],
    });
    const c = new CallbackClient({ appUrl: c0.url, jeton: SVC, journal: journalMuet });
    expect(await c.accountQuota(7)).toBe(250);
    expect(await c.accountQuota(7)).toBe(250);
    expect(await c.accountQuota(0)).toBeNull();
    const bob = { user_id: 7, username: "bob" };
    expect(await c.saveGitCredential(bob, "https://h/r.git", "u", "jeton-secret")).toBe(true);
    expect(await c.saveGitCredential(bob, "https://h/r.git", "u", "")).toBe(false);
    expect(await c.saveGitCredential(bob, "https://h/r.git", "u", "jeton-secret")).toBe(true);
    for (const incomplete of [
      { user_id: 0, username: "bob" },
      { user_id: 7, username: "" },
    ])
      expect(await c.saveGitCredential(incomplete, "https://h/r.git", "u", "jeton-secret")).toBe(false);
    expect(await c.importLegacy(bob, Buffer.from('{"github":{"token":"t"}}'))).toBe(2);
    expect(await c.importLegacy({ user_id: 7, username: "" }, Buffer.from("{}"))).toBe(-1);
    expect(c0.calls.map((a) => `${a.method} ${a.url}`)).toEqual([
      "GET /api/internal/sandbox/quota?user_id=7",
      "POST /api/internal/git/credential",
      "POST /api/internal/git/credential",
      "POST /api/internal/git/legacy-credentials",
    ]);
    expect(verify(c0.calls[1]?.identity, SVC)).toMatchObject(bob);
    expect(JSON.parse(c0.calls[1]?.body ?? "")).toEqual({
      target: "https://h/r.git",
      username: "u",
      token: "jeton-secret",
      origine: "editeur",
    });
    expect(JSON.parse(c0.calls[2]?.body ?? "")).not.toHaveProperty("provider_type");
    const refusingCore = await core({
      "/api/internal/git/credential": [
        200,
        '{"ok":true,"saved":false,"connector_id":null,"host":"","refus":"editor_only"}',
      ],
      "/api/internal/git/legacy-credentials": [200, '{"ok":true,"created":1,"refused":1}'],
    });
    const r = new CallbackClient({ appUrl: refusingCore.url, jeton: SVC, journal: journalMuet });
    expect(await r.saveGitCredential(bob, "https://h/r.git", "u", "jeton-secret")).toBe(false);
    expect(await r.importLegacy(bob, Buffer.from('{"gitea":{"token":"t","url":"https://h"}}'))).toBe(
      IMPORT_KEPT,
    );
    expect(verify(c0.calls[3]?.identity, SVC)).toMatchObject(bob);
    expect(JSON.parse(c0.calls[3]?.body ?? "")).toEqual({
      data_b64: Buffer.from('{"github":{"token":"t"}}').toString("base64"),
    });
    const empty = await core({
      "/api/internal/sandbox/quota": [200, '{"ok":true,"quota_mb":null}'],
      "/api/internal/git/credential": [500, "{}"],
      "/api/internal/git/legacy-credentials": [200, '{"ok":false}'],
    });
    const d = new CallbackClient({ appUrl: empty.url, jeton: SVC, journal: journalMuet });
    expect(await d.accountQuota(7)).toBeNull();
    const replies: Record<string, [number, string]> = { "/api/internal/sandbox/quota": [500, "{}"] };
    const mute = new CallbackClient({ appUrl: (await core(replies)).url, jeton: SVC, journal: journalMuet });
    expect(await mute.accountQuota(7)).toBeUndefined();
    replies["/api/internal/sandbox/quota"] = [200, '{"ok":true,"quota_mb":40}'];
    mute.clearCache();
    expect(await mute.accountQuota(7)).toBe(40);
    replies["/api/internal/sandbox/quota"] = [200, '{"ok":true,"quota_mb":"x"}'];
    mute.clearCache();
    expect(await mute.accountQuota(7)).toBe(40);
    expect(
      await d.saveGitCredential({ user_id: 7, username: "bob" }, "https://h/r.git", "u", "jeton-secret"),
    ).toBe(false);
    expect(await d.importLegacy({ user_id: 7, username: "bob" }, Buffer.from("{}"))).toBe(-1);
    expect(
      await new CallbackClient({ appUrl: "", jeton: SVC, journal: journalMuet }).importLegacy(
        { user_id: 7, username: "bob" },
        Buffer.alloc(0),
      ),
    ).toBe(-1);
    expect(lignesJournal.join("\n")).not.toContain("jeton-secret");
  });

  it("background jobs: core refusals returned as is, list without `ok`, acknowledged batch; account envelope, HTTP status", async () => {
    const account = { user_id: 7, username: "bob" };
    const c0 = await core({
      "/api/internal/jobs": [
        200,
        '{"ok":false,"error":"limit_exceeded","message":"m","active":[{"job_id":"j-00000001"}],"max_jobs":3}',
      ],
      "/api/internal/jobs/state": [200, '{"ok":false,"error":"job_not_found"}'],
      "/api/internal/jobs/events": [200, '{"ok":true,"acked_seq":4,"accepted":1,"rejected":0}'],
    });
    const c = new CallbackClient({ appUrl: c0.url, jeton: SVC, journal: journalMuet });
    expect(await c.registerJob(account, { chat_id: "c", command: "x" })).toEqual({
      ok: false,
      error: "limit_exceeded",
      message: "m",
      active: [{ job_id: "j-00000001" }],
      max_jobs: 3,
    });
    expect(await c.reportJobState(account, { job_id: "j-00000001", state: "running", pid: 5 })).toEqual({
      ok: false,
      error: "job_not_found",
    });
    // A bigint is sent with its digits.
    expect(await c.relayJobEvents(account, [{ seq: 4, n: 12345678901234567890n }], 4)).toMatchObject({
      acked_seq: 4,
    });
    expect(c0.calls[2]?.body).toBe('{"events":[{"seq":4,"n":12345678901234567890}],"last_seq":4}');
    expect(verify(c0.calls[0]?.identity, SVC)).toMatchObject({ user_id: 7, username: "bob" });
    expect(await c.accountJobs(account, "c")).toBeNull();
    const c1 = await core({ "/api/internal/jobs": [200, '{"jobs":[],"active_jobs":0,"max_jobs":3}'] });
    const d = new CallbackClient({ appUrl: c1.url, jeton: SVC, journal: journalMuet });
    expect(await d.accountJobs(account, "c")).toEqual({ jobs: [], active_jobs: 0, max_jobs: 3 });
    expect(c1.calls[0]?.url).toBe("/api/internal/jobs?chat_id=c");
    const c2 = await core({ "/api/internal/jobs": [422, '{"detail":[]}'] });
    const status = { code: 0 };
    expect(
      await new CallbackClient({ appUrl: c2.url, jeton: SVC, journal: journalMuet }).registerJob(
        account,
        {},
        status,
      ),
    ).toBeNull();
    expect(status.code).toBe(422);
  });
});

describe("connections of a sandbox", () => {
  const LAN = { host: "nas.lan", port: 443, local: true, by: "shell", terminal: false } as const;
  const WEB = { host: "example.org", port: 443, local: false, by: "shell", terminal: false } as const;
  const IDENTITY = { ok: true, user_id: 4, username: "alice", network_profile_id: "open", is_admin: false };

  it("asks the core only about what the account is asked about; a silent core keeps its last word", async () => {
    const replies: Record<string, [number, string]> = {
      "/api/internal/network/approval": [200, '{"ok":true,"approved":false}'],
    };
    const c = await core(replies);
    const client = new CallbackClient({ appUrl: c.url, jeton: SVC, journal: journalMuet });
    const allowed = async (asked?: string): Promise<boolean[]> => {
      replies["/api/internal/identity"] = asked
        ? [200, JSON.stringify({ ...IDENTITY, connections_asked: asked })]
        : [500, "{}"];
      await client.networkProfileOf(4);
      return [await client.destinationApproved(4, LAN), await client.destinationApproved(4, WEB)];
    };
    expect(await allowed("all")).toEqual([false, false]);
    expect(await allowed("local")).toEqual([false, true]);
    expect(await allowed()).toEqual([false, true]);
    expect(await allowed("none")).toEqual([true, true]);
  });
});
