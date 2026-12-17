// SPDX-License-Identifier: MIT
/** apps/core/test/desktop/routes.test.ts — `/api/desktop/*`, `/agent`, `/agent.ps1`: targets per account, the active target, the agent archive, the installers and the local CA (served as a file response, public, 404 without a CA). */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { getUser } from "@elpis/auth";
import { ArchiveZip, HttpError } from "@elpis/common";
import { invalidateConfigCache, reloadDesktopConfigFromDisk, surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { installerComptesBureau, installPs1, installSh } from "../../src/bureau";
import { createDesktopRoutes } from "../../src/desktop/routes";
import { appTest } from "../aides";

const PEM = "-----BEGIN CERTIFICATE-----\nZmFrZQ==\n-----END CERTIFICATE-----\n";
const ENV = ["DESKTOP_ACTIVE_PATH", "ELPIS_CA_FILE"] as const;
const TARGETS = [
  { name: "vm1", os: "windows", agent_url: "http://127.0.0.1:1/a", default: true },
  { name: "vm2", os: "linux", agent_url: "http://127.0.0.1:1/b" },
  {
    name: "private",
    os: "Windows",
    agent_url: "http://127.0.0.1:1/c",
    access: "list",
    allowed_users: ["carol"],
  },
];

/** Session guard of the tests: the `x-uid` header, else 401. */
function session(req: FastifyRequest): void {
  const uid = req.headers["x-uid"];
  if (!uid) throw new HttpError(401, "not logged in");
  req.utilisateur = { id: Number(uid), username: null };
}

describe("desktop routes", () => {
  let app: FastifyInstance;
  let t: BaseDeTest;
  let dir: string;
  const restore: (() => void)[] = [];
  const envBefore = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
  const ids: Record<string, number> = {};

  const call = (method: "GET" | "POST", url: string, user?: string, payload?: string) =>
    app.inject({
      method,
      url,
      headers: {
        ...(user ? { "x-uid": String(ids[user]) } : {}),
        ...(payload !== undefined ? { "content-type": "application/json" } : {}),
      },
      ...(payload !== undefined ? { payload } : {}),
    });

  beforeAll(async () => {
    dir = mkdtempSync(path.join(tmpdir(), "elpis-desktop-routes-"));
    process.env["DESKTOP_ACTIVE_PATH"] = path.join(dir, "active.json");
    writeFileSync(path.join(dir, "config.json"), JSON.stringify({ desktop: { targets: TARGETS } }));
    writeFileSync(path.join(dir, "ca.crt"), PEM);
    restore.push(surchargerConfig({ CONFIG_JSON_PATH: path.join(dir, "config.json") }));
    invalidateConfigCache();
    reloadDesktopConfigFromDisk(true);
    t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    for (const [name, admin] of [
      ["alice", 1],
      ["bob", 0],
      ["carol", 0],
    ] as const) {
      await t.base.run(
        "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES(?,?,?,?,?)",
        [name, "s", "h", 0, admin],
      );
      ids[name] = (await getUser(t.base, name))?.id ?? 0;
    }
    installerComptesBureau({ estAdmin: async (name) => (await getUser(t.base, name))?.is_admin === 1 });
    app = await appTest({
      familles: [createDesktopRoutes({ base: t.base })],
      gardes: { session: (req) => session(req) },
    });
  });

  afterAll(async () => {
    await app.close();
    installerComptesBureau(null);
    await t.fermer();
    for (const r of restore.reverse()) r();
    for (const k of ENV) {
      if (envBefore[k] === undefined) delete process.env[k];
      else process.env[k] = envBefore[k];
    }
    invalidateConfigCache();
    rmSync(dir, { recursive: true, force: true });
  });

  beforeEach(() => {
    process.env["ELPIS_CA_FILE"] = path.join(dir, "ca.crt");
  });

  it("mounts the kept routes only, in main, public where an installer needs them", () => {
    const family = createDesktopRoutes({ base: t.base });
    expect(family.nom).toBe("desktop");
    expect(family.routes.map((r) => `${String(r.methode)} ${r.chemin} ${r.acces}`)).toEqual([
      "GET /api/desktop/targets session",
      "GET /api/desktop/active-target session",
      "POST /api/desktop/active-target session",
      "GET /api/desktop/agent-bundle public",
      "GET /api/desktop/install.sh public",
      "GET /api/desktop/install.ps1 public",
      "GET /api/desktop/ca.crt public",
      "GET /agent public",
      "GET /agent.ps1 public",
    ]);
    expect(new Set(family.routes.flatMap((r) => [...r.processus]))).toEqual(new Set(["main"]));
  });

  it("lists the targets each account may use; 401 without a session", async () => {
    const names = async (user: string): Promise<unknown> =>
      (await call("GET", "/api/desktop/targets", user)).json();
    expect(await names("bob")).toEqual({
      targets: [
        { name: "vm1", os: "windows", default: true },
        { name: "vm2", os: "linux", default: false },
      ],
      count: 2,
    });
    expect(((await names("carol")) as { count: number }).count).toBe(3);
    expect(((await names("alice")) as { count: number }).count).toBe(3);
    const anonymous = await call("GET", "/api/desktop/targets");
    expect([anonymous.statusCode, anonymous.json()]).toEqual([401, { detail: "not logged in" }]);
  });

  it("sets, reads and clears the active target; refuses a target the account may not use", async () => {
    expect((await call("GET", "/api/desktop/active-target", "bob")).json()).toEqual({ target: "" });
    expect((await call("POST", "/api/desktop/active-target", "bob", '{"target": " vm2 "}')).json()).toEqual({
      ok: true,
      target: "vm2",
    });
    expect((await call("GET", "/api/desktop/active-target", "bob")).json()).toEqual({ target: "vm2" });
    const refused = await call("POST", "/api/desktop/active-target", "bob", '{"target": "private"}');
    expect([refused.statusCode, refused.json()]).toEqual([400, { detail: "unknown target: private" }]);
    expect(
      (await call("POST", "/api/desktop/active-target", "carol", '{"target": "private"}')).json(),
    ).toEqual({
      ok: true,
      target: "private",
    });
    expect((await call("POST", "/api/desktop/active-target", "bob", '{"target": ""}')).json()).toEqual({
      ok: true,
      target: "",
    });
    expect((await call("GET", "/api/desktop/active-target", "bob")).json()).toEqual({ target: "" });
  });

  it("refuses an unreadable or ill-typed body without changing the active target", async () => {
    await call("POST", "/api/desktop/active-target", "bob", '{"target": "vm1"}');
    const unreadable = await call("POST", "/api/desktop/active-target", "bob", "not json");
    expect([unreadable.statusCode, unreadable.json()]).toEqual([400, { detail: "Corps JSON invalide." }]);
    expect((await call("POST", "/api/desktop/active-target", "bob", '{"target": 5}')).statusCode).toBe(422);
    expect((await call("POST", "/api/desktop/active-target", "bob", "[1]")).statusCode).toBe(422);
    expect((await call("GET", "/api/desktop/active-target", "bob")).json()).toEqual({ target: "vm1" });
  });

  it("zips the agent sources without a session; 404 when the server has none", async () => {
    const root = path.join(dir, "root");
    mkdirSync(path.join(root, "desktop-agent", "backends"), { recursive: true });
    writeFileSync(path.join(root, "desktop-agent", "server.py"), "print('agent')\n");
    writeFileSync(path.join(root, "desktop-agent", "backends", "__init__.py"), "");
    const undo = surchargerConfig({ PROJECT_ROOT: root });
    try {
      const r = await call("GET", "/api/desktop/agent-bundle");
      expect([r.statusCode, r.headers["content-type"], r.headers["content-disposition"]]).toEqual([
        200,
        "application/zip",
        'attachment; filename="desktop-agent.zip"',
      ]);
      expect(new ArchiveZip(r.rawPayload).membres.map((m) => m.nom).sort()).toEqual([
        "desktop-agent/backends/__init__.py",
        "desktop-agent/server.py",
      ]);
    } finally {
      undo();
    }
    const none = surchargerConfig({ PROJECT_ROOT: path.join(dir, "empty") });
    try {
      const r = await call("GET", "/api/desktop/agent-bundle");
      expect([r.statusCode, r.json()]).toEqual([
        404,
        { detail: "desktop-agent sources not found on server" },
      ]);
    } finally {
      none();
    }
  });

  it("serves the installers for the requesting host, under both paths; 400 for a bad host", async () => {
    const get = (url: string, host: string) => app.inject({ method: "GET", url, headers: { host } });
    for (const url of ["/api/desktop/install.sh", "/agent"]) {
      const r = await get(url, "elpis.lan");
      expect([r.statusCode, r.headers["content-type"], r.body]).toEqual([
        200,
        "text/x-shellscript; charset=utf-8",
        installSh("http://elpis.lan"),
      ]);
    }
    for (const url of ["/api/desktop/install.ps1", "/agent.ps1"]) {
      const r = await get(url, "10.0.0.5:8443");
      expect([r.statusCode, r.headers["content-type"], r.body]).toEqual([
        200,
        "text/plain; charset=utf-8",
        installPs1("http://10.0.0.5:8443"),
      ]);
    }
    expect((await get("/agent", "bad host")).statusCode).toBe(400);
  });

  it("serves the local CA without a session: ETag, byte ranges, 400 and 416, never a 304", async () => {
    const url = "/api/desktop/ca.crt";
    const full = await call("GET", url);
    const etag = full.headers["etag"] as string;
    expect([full.statusCode, full.body, full.headers["content-type"]]).toEqual([
      200,
      PEM,
      "application/x-pem-file",
    ]);
    expect(full.headers["content-disposition"]).toBe('attachment; filename="ca.crt"');
    expect(etag).toMatch(/^"[0-9a-f]{32}"$/);
    const part = await app.inject({ method: "GET", url, headers: { range: "bytes=2-6" } });
    expect([part.statusCode, part.body, part.headers["content-range"]]).toEqual([
      206,
      PEM.slice(2, 7),
      `bytes 2-6/${PEM.length}`,
    ]);
    const same = await app.inject({
      method: "GET",
      url,
      headers: { "if-none-match": etag, "if-modified-since": full.headers["last-modified"] as string },
    });
    expect([same.statusCode, same.body]).toEqual([200, PEM]);
    const bad = await app.inject({ method: "GET", url, headers: { range: "bytes" } });
    expect([bad.statusCode, bad.body]).toEqual([400, "Malformed range header."]);
    const beyond = await app.inject({ method: "GET", url, headers: { range: `bytes=${PEM.length + 5}-` } });
    expect([beyond.statusCode, beyond.headers["content-range"]]).toEqual([416, `bytes */${PEM.length}`]);
  });

  it("CA: 404 when missing; without ELPIS_CA_FILE, security.https.ca_file names it", async () => {
    process.env["ELPIS_CA_FILE"] = path.join(dir, "missing.crt");
    const missing = await call("GET", "/api/desktop/ca.crt");
    expect([missing.statusCode, missing.json()]).toEqual([
      404,
      { detail: "No local CA (HTTPS is not deployed on this instance)." },
    ]);
    delete process.env["ELPIS_CA_FILE"];
    writeFileSync(
      path.join(dir, "config.json"),
      JSON.stringify({
        desktop: { targets: TARGETS },
        security: { https: { ca_file: ` ${path.join(dir, "ca.crt")} ` } },
      }),
    );
    invalidateConfigCache();
    const configured = await call("GET", "/api/desktop/ca.crt");
    expect([configured.statusCode, configured.body]).toEqual([200, PEM]);
  });
});
