// SPDX-License-Identifier: MIT
/** apps/core/test/interne-toolhost.test.ts — the tool host's `/api/internal/*` replayed (vectors): service token guards, refusals, introspection, identity, git credentials; anchors and pull requests of the signed account. */
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createUser, creerGardes, creerJeton, dependancesParDefaut, installerAuth } from "@elpis/auth";
import { overrideConfig } from "@elpis/config";
import { initDb } from "@elpis/db";
import { ouvrirBaseDeTest, PG_DE_TEST } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { configurerCoffre, creerIdentite, IDENTITY_HEADER, sign, tokenDigest } from "@elpis/security";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { composeCore } from "../src/composition";
import { createInternalToolhostRoutes } from "../src/relay/http-routes";
import { jetonServiceDuManifeste } from "../src/identity/service-token";
import { userContext, createConnector } from "../src/git/connectors";
import { setForbiddenAddresses } from "../src/git/guard";
import { openPrForHost } from "../src/git/pr";
import { installerPublicationNotifications } from "../src/notifications/envoi";
import { appTest, journalMuet } from "./aides";

const V = JSON.parse(readFileSync(new URL("./vecteurs/interne.json", import.meta.url), "utf-8")) as {
  svc: string;
  comptes: [string, number, Record<string, unknown>][];
  connecteurs: [string, string, string, string, string][];
  jetons_demandes: [string, string, string[] | null][];
  etapes: [string, string, Record<string, string>, unknown, boolean][];
  ids: Record<string, number>;
  jetons: Record<string, string>;
  reponses: { statut: number; corps: string; www: string | null }[];
};
const ENGINES = PG_DE_TEST ? (["sqlite", "postgres"] as const) : (["sqlite"] as const);
describe.each(ENGINES)("tool host internal API (%s)", (engine) => {
  let t: BaseDeTest;
  let app: FastifyInstance;
  let token = "";

  let vaultFolder = "";

  beforeAll(async () => {
    vaultFolder = mkdtempSync(join(tmpdir(), "elpis-interne-coffre-"));
    configurerCoffre({
      cleEnv: randomBytes(32).toString("base64"),
      systeme: join(vaultFolder, "absente.key"),
      repli: join(vaultFolder, ".vault.key"),
    });
    t = ouvrirBaseDeTest(engine);
    await initDb(t.base);
    for (const [name, admin, settings] of V.comptes) {
      const uid = await createUser(t.base, name, `mdp-${name}`, { isAdmin: admin === 1 ? 1 : 0 });
      await t.base.run("UPDATE users SET is_admin=?, settings_json=? WHERE id=?", [
        admin,
        JSON.stringify(settings),
        uid,
      ]);
    }
    for (const [name, type, host, secret, login] of V.connecteurs)
      await createConnector(
        t.base,
        V.ids[name] ?? 0,
        type,
        host,
        { token: secret, username: login },
        { userId: V.ids[name] ?? 0, username: name },
      );
    const auth = { ...dependancesParDefaut(t.base, () => token) };
    for (const [name, type, families] of V.jetons_demandes) {
      const [, item] = await creerJeton(
        auth,
        V.ids[name] ?? 0,
        type,
        "",
        families ?? undefined,
        type === "tools" ? 5 : undefined,
      );
      await t.base.run("UPDATE tool_tokens SET token_hash=? WHERE id=?", [
        tokenDigest(V.jetons[type] ?? ""),
        item.id,
      ]);
    }
    app = await appTest({
      familles: [createInternalToolhostRoutes({ auth, journal: journalMuet })],
      gardes: creerGardes(auth),
      extensions: [(a) => installerAuth(a, auth)],
    });
  });

  afterAll(async () => {
    await app.close();
    await t.fermer();
    rmSync(vaultFolder, { recursive: true, force: true });
  });

  it("replays the steps: recorded statuses, bodies and WWW-Authenticate (vectors)", async () => {
    for (const [i, [method, path, headers, body, noToken]] of V.etapes.entries()) {
      token = noToken ? "" : V.svc;
      const h: Record<string, string> = { ...headers };
      let payloadText: string | undefined;
      if (typeof body === "string" && body.startsWith("<<")) payloadText = body.slice(2, -2);
      else if (body !== null && body !== undefined) {
        payloadText = JSON.stringify(body);
        for (const [k, v] of Object.entries(V.jetons)) payloadText = payloadText.replaceAll(`<${k}>`, v);
      }
      if (payloadText !== undefined) h["content-type"] = "application/json";
      const r = await app.inject({
        method: method as "GET" | "POST",
        url: path,
        headers: h,
        payload: payloadText,
      });
      const seen = { statut: r.statusCode, corps: r.body, www: r.headers["www-authenticate"] ?? null };
      expect(seen, `step ${i} ${path}`).toEqual(V.reponses[i]);
    }
  });

  it("settings unreadable: an error, never the default network profile, so that the host keeps the one it knows", async () => {
    token = V.svc;
    const get = t.base.get.bind(t.base);
    vi.spyOn(t.base, "get").mockImplementation((sql, params) =>
      sql.startsWith("SELECT settings_json") ? Promise.reject(new Error("locked")) : get(sql, params),
    );
    const ask = () =>
      app.inject({
        url: `/api/internal/identity?user_id=${V.ids["bob"]}`,
        headers: { authorization: `Bearer ${V.svc}` },
      });
    expect((await ask()).statusCode).toBe(500);
    vi.restoreAllMocks();
    expect((await ask()).json()).toMatchObject({ ok: true, username: "bob" });
  });

  it("desktop anchors: the signed envelope's account only, bounded sizes", async () => {
    const restore = overrideConfig({ LOCAL_MCP_TOKEN: V.svc });
    token = V.svc;
    try {
      const env = (uid: number, name: string, key = V.svc): string =>
        sign(creerIdentite({ user_id: uid, username: name }), key);
      const call = (
        method: "GET" | "POST",
        url: string,
        body: unknown,
        identity: string | null,
      ): Promise<{ statusCode: number; json: () => unknown }> =>
        app.inject({
          method: method,
          url,
          headers: {
            authorization: `Bearer ${V.svc}`,
            ...(identity === null ? {} : { [IDENTITY_HEADER]: identity }),
            ...(body === undefined ? {} : { "content-type": "application/json" }),
          },
          ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
        });
      const bob = V.ids["bob"] ?? 0;
      const anchor = {
        target: "vm1",
        query: "enregistrer",
        auto_id: "saveBtn",
        role: "button",
        center: [8, 5],
      };
      const read = (uid: number, name: string): Promise<unknown> =>
        call(
          "GET",
          "/api/internal/desktop/anchor?target=vm1&query=enregistrer",
          undefined,
          env(uid, name),
        ).then((x) => x.json());
      expect((await call("POST", "/api/internal/desktop/anchor", anchor, null)).statusCode).toBe(401);
      expect(
        (await call("POST", "/api/internal/desktop/anchor", anchor, env(bob, "bob", "autre"))).statusCode,
      ).toBe(401);
      expect((await call("POST", "/api/internal/desktop/anchor", anchor, env(bob, "alice"))).statusCode).toBe(
        403,
      );
      expect((await call("POST", "/api/internal/desktop/anchor", anchor, env(999, "bob"))).statusCode).toBe(
        403,
      );
      expect(
        (await call("POST", "/api/internal/desktop/anchor", { ...anchor, auto_id: "" }, env(bob, "bob")))
          .statusCode,
      ).toBe(422);
      expect(
        (
          await call(
            "POST",
            "/api/internal/desktop/anchor",
            { ...anchor, target: "v".repeat(201) },
            env(bob, "bob"),
          )
        ).statusCode,
      ).toBe(422);
      expect((await call("POST", "/api/internal/desktop/anchor", anchor, env(bob, "bob"))).statusCode).toBe(
        200,
      );
      expect(await read(bob, "bob")).toEqual({
        ok: true,
        anchor: { auto_id: "saveBtn", role: "button", center: [8, 5] },
      });
      expect(await read(V.ids["admin"] ?? 0, "admin")).toEqual({ ok: true, anchor: null });
      expect(
        (await call("GET", "/api/internal/desktop/anchor?target=vm1", undefined, env(bob, "bob"))).statusCode,
      ).toBe(422);
    } finally {
      restore();
    }
  });

  it("PR: the signed envelope's account, exact host identifier, guarded api_base, token never returned", async () => {
    const restore = overrideConfig({ LOCAL_MCP_TOKEN: V.svc });
    token = V.svc;
    const received: { method: string; url: string; auth: string; type: string; body: string }[] = [];
    let disabled = false;
    const srv = createServer((req, res) => {
      let body = "";
      req.on("data", (m: Buffer) => (body += m.toString("utf-8")));
      req.on("end", () => {
        received.push({
          method: req.method ?? "",
          url: req.url ?? "",
          auth: req.headers.authorization ?? "",
          type: req.headers["content-type"] ?? "",
          body,
        });
        if (disabled && req.url === "/api/v1/repos/o/r") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ has_pull_requests: false }));
        } else if (disabled) {
          res.writeHead(404, { "content-type": "text/plain" });
          res.end("The target couldn't be found.");
        } else if (req.method === "GET") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end("[]");
        } else {
          res.writeHead(201, { "content-type": "application/json" });
          res.end(JSON.stringify({ html_url: "http://forge/o/r/pulls/4", number: 4 }));
        }
      });
    });
    await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", () => ok()));
    const host = `127.0.0.1:${(srv.address() as AddressInfo).port}`;
    try {
      const env = (uid: number, name: string): string =>
        sign(creerIdentite({ user_id: uid, username: name }), V.svc);
      const pr = async (
        body: unknown,
        identity: string | null,
      ): Promise<{ status: number; json: unknown }> => {
        const r = await app.inject({
          method: "POST",
          url: "/api/internal/git/pr",
          headers: {
            authorization: `Bearer ${V.svc}`,
            "content-type": "application/json",
            ...(identity === null ? {} : { [IDENTITY_HEADER]: identity }),
          },
          payload: JSON.stringify(body),
        });
        expect(r.body).not.toContain("s3cret-pr");
        return { status: r.statusCode, json: r.json() };
      };
      const uidA = await createUser(t.base, "pr-gitea", "mdp-pr-gitea");
      const uidB = await createUser(t.base, "pr-generique", "mdp-pr-generique");
      const uidC = await createUser(t.base, "pr-saisie", "mdp-pr-saisie");
      const actor = { userId: null, username: null };
      await createConnector(t.base, uidA, "gitea", host, { token: "s3cret-pr", username: "alice" }, actor);
      await createConnector(t.base, uidB, "generic", host, { token: "s3cret-pr" }, actor);
      await createConnector(
        t.base,
        uidC,
        "gitea",
        host,
        { token: "s3cret-pr", apiBase: `http://u:s3cret-pr@${host}/api/v1` },
        actor,
      );
      const request = {
        remote_url: `http://${host}/o/r.git`,
        head: "agent/x",
        base: "main",
        title: "Ajoute X",
        body: "corps",
        draft: true,
      };
      const fallbackUrl = `http://${host}/o/r/compare/main...agent/x`;
      expect((await pr(request, null)).status).toBe(401);
      expect((await pr(request, env(uidA, "bob"))).status).toBe(403);
      expect((await pr({ ...request, title: "" }, env(uidA, "pr-gitea"))).status).toBe(422);
      expect(
        await pr({ ...request, remote_url: "https://github.com/o/r.git" }, env(uidA, "pr-gitea")),
      ).toEqual({
        status: 200,
        json: {
          ok: true,
          result: {
            outcome: "fallback",
            provider: "github",
            host: "github.com",
            fallback_url: "https://github.com/o/r/compare/main...agent/x?expand=1",
          },
        },
      });
      expect((await pr(request, env(uidA, "pr-gitea"))).json).toEqual({
        ok: true,
        result: {
          outcome: "blocked_api_base",
          api_base: `http://${host}/api/v1`,
          reason: "blocked_ip (127.0.0.1)",
          fallback_url: fallbackUrl,
        },
      });
      expect((await pr(request, env(uidC, "pr-saisie"))).json).toEqual({
        ok: true,
        result: {
          outcome: "blocked_api_base",
          api_base: `http://***@${host}/api/v1`,
          reason: "credentials_in_url",
          fallback_url: fallbackUrl,
        },
      });
      for (const refused of [
        { remote_url: `http://${host}/o/r?x.git` },
        { remote_url: `http://${host}/o/r/x.git` },
        { remote_url: `http://${host}/../r.git` },
      ])
        expect(
          (await pr({ ...request, ...refused }, env(uidA, "pr-gitea"))).json,
          JSON.stringify(refused),
        ).toMatchObject({
          ok: true,
          result: { outcome: "error", message: "unsafe_pr_target" },
        });
      expect(received).toEqual([]);
      expect((await pr(request, env(uidB, "pr-generique"))).json).toEqual({
        ok: true,
        result: { outcome: "no_api", provider_type: "generic", fallback_url: "" },
      });
      setForbiddenAddresses(() => false);
      expect((await pr(request, env(uidA, "pr-gitea"))).json).toEqual({
        ok: true,
        result: {
          outcome: "opened",
          provider_type: "gitea",
          pr_url: "http://forge/o/r/pulls/4",
          pr_number: 4,
          draft: false,
          already_open: false,
        },
      });
      const basic = "Basic " + Buffer.from("alice:s3cret-pr").toString("base64");
      expect(received).toEqual([
        {
          method: "GET",
          url: "/api/v1/repos/o/r/pulls?state=open&sort=recentupdate&limit=50",
          auth: basic,
          type: "",
          body: "",
        },
        {
          method: "POST",
          url: "/api/v1/repos/o/r/pulls",
          auth: basic,
          type: "application/json",
          body: '{"title":"WIP: Ajoute X","body":"corps","head":"agent/x","base":"main"}',
        },
      ]);
      disabled = true;
      expect((await pr(request, env(uidA, "pr-gitea"))).json).toEqual({
        ok: true,
        result: {
          outcome: "failed",
          error_code: "pull_requests_disabled",
          error:
            'Pull Requests are DISABLED on this Gitea repository. Enable them: repository → Settings → "Units" tab (or Advanced) → check "Pull Requests", then retry.',
          status: 404,
          api_response: "",
          fallback_url: fallbackUrl,
        },
      });
      const silent = createServer(() => undefined);
      await new Promise<void>((ok) => silent.listen(0, "127.0.0.1", () => ok()));
      const silentHost = `127.0.0.1:${(silent.address() as AddressInfo).port}`;
      try {
        await createConnector(t.base, uidA, "gitea", silentHost, { token: "s3cret-pr" }, actor);
        expect(
          await openPrForHost(
            t.base,
            uidA,
            { ...request, remote_url: `http://${silentHost}/o/r.git` },
            { deadlineMs: 300, context: userContext(actor) },
          ),
        ).toMatchObject({ outcome: "failed", error_code: "pr_api_timeout", status: null });
      } finally {
        silent.closeAllConnections();
        await new Promise((ok) => silent.close(ok));
      }
    } finally {
      setForbiddenAddresses(null);
      restore();
      await new Promise((ok) => srv.close(ok));
    }
  });

  it("a non-ASCII header is refused with 401", async () => {
    token = V.svc;
    for (const value of [`Bearer ${V.svc}\u00e9`, `Bearer \u00e9${V.svc}`, "Bearer \u00e9"]) {
      const r = await app.inject({
        method: "GET",
        url: "/api/internal/identity?username=bob",
        headers: { authorization: value },
      });
      expect([r.statusCode, r.headers["www-authenticate"], r.json()], value).toEqual([
        401,
        "Bearer",
        { detail: "service token required" },
      ]);
    }
  });

  it("identity by canonical form (`canonical=1`): without the exact name, the only account of that form; several or none: unknown; envelope refused in English", async () => {
    token = V.svc;
    const read = async (q: string): Promise<unknown> =>
      (
        await app.inject({
          method: "GET",
          url: `/api/internal/identity?${q}`,
          headers: { authorization: `Bearer ${V.svc}` },
        })
      ).json();
    const id = await t.base.insertId(
      "INSERT INTO users(username, pass_salt, pass_hash, created_at) VALUES ('jean.dupont', '', '', 0)",
    );
    expect(await read("username=jeandupont")).toEqual({ ok: false });
    expect(await read("username=jeandupont&canonical=1")).toMatchObject({
      ok: true,
      user_id: id,
      username: "jean.dupont",
    });
    await t.base.run(
      "INSERT INTO users(username, pass_salt, pass_hash, created_at) VALUES ('jean@dupont', '', '', 0)",
    );
    expect(await read("username=jeandupont&canonical=1")).toEqual({ ok: false });
    const r = await app.inject({
      method: "POST",
      url: "/api/internal/desktop/anchor",
      headers: { authorization: `Bearer ${V.svc}`, "content-type": "application/json" },
      payload: "{}",
    });
    expect([r.statusCode, r.json()]).toEqual([401, { detail: "identity envelope missing or invalid" }]);
  });
});

describe("service token", () => {
  it("the manifest's toolhost entry first, then LOCAL_MCP_TOKEN", () => {
    const folder = mkdtempSync(join(tmpdir(), "elpis-manifeste-"));
    const restore = overrideConfig({ LOCAL_MCP_TOKEN: "  local  " });
    try {
      vi.stubEnv("APP_MCP_MANIFEST", join(folder, "absent.json"));
      expect(jetonServiceDuManifeste()).toBe("local");
      const manifest = join(folder, "mcp.json");
      writeFileSync(
        manifest,
        JSON.stringify({
          version: 1,
          mcpServers: {
            outils: {
              type: "http",
              url: "http://127.0.0.1:8765/mcp",
              headers: { Authorization: "Bearer du-manifeste" },
              "x-elpis": { role: "toolhost", families: ["fs"] },
            },
          },
        }),
      );
      vi.stubEnv("APP_MCP_MANIFEST", manifest);
      expect(jetonServiceDuManifeste()).toBe("du-manifeste");
    } finally {
      vi.unstubAllEnvs();
      restore();
      rmSync(folder, { recursive: true, force: true });
    }
  });
});

describe("composer without `dep`", () => {
  it("the `service` guard takes the token of the manifest's toolhost entry, otherwise LOCAL_MCP_TOKEN", async () => {
    const t = ouvrirBaseDeTest("sqlite");
    const folder = mkdtempSync(join(tmpdir(), "elpis-composer-jeton-"));
    const restore = overrideConfig({ LOCAL_MCP_TOKEN: "jeton-local" });
    try {
      await initDb(t.base);
      const manifest = join(folder, "mcp.json");
      writeFileSync(
        manifest,
        JSON.stringify({
          version: 1,
          mcpServers: {
            outils: {
              type: "http",
              url: "http://127.0.0.1:8765/mcp",
              headers: { Authorization: "Bearer jeton-du-manifeste" },
              "x-elpis": { role: "toolhost", families: ["fs"] },
            },
          },
        }),
      );
      vi.stubEnv("APP_MCP_MANIFEST", manifest);
      const c = await composeCore("main", t.base, journalMuet);
      const guard = c.gardes.service;
      if (guard === undefined) throw new Error("garde service absente");
      const withToken = (j: string): Promise<void> | void =>
        guard({ headers: { authorization: `Bearer ${j}` } } as FastifyRequest, {} as FastifyReply);
      await expect(Promise.resolve(withToken("jeton-du-manifeste"))).resolves.toBeUndefined();
      await expect(Promise.resolve().then(() => withToken("jeton-local"))).rejects.toMatchObject({
        statusCode: 401,
      });
      vi.stubEnv("APP_MCP_MANIFEST", join(folder, "absent.json"));
      await expect(Promise.resolve(withToken("jeton-local"))).resolves.toBeUndefined();
    } finally {
      installerPublicationNotifications(null);
      vi.unstubAllEnvs();
      restore();
      await t.fermer();
      rmSync(folder, { recursive: true, force: true });
    }
  });
});
