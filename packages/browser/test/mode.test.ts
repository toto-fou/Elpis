// SPDX-License-Identifier: MIT
/** packages/browser/test/mode.test.ts — résolveur du service navigateur d'un compte : socket et jeton de son bac, services des bacs au jeton posé ; requête par le socket, refus d'un lien posé à sa place. */
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";

import { AGENT_RUN_DIR } from "@elpis/sandbox";
import { config, overrideConfig } from "@elpis/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  sandboxBrowserPaths,
  browserTokensDir,
  sandboxServiceSettings,
  serviceRequest,
  browserService,
} from "../src/mode";
import "./index";

const tmp = mkdtempSync(path.join(tmpdir(), "nav-mode-"));
let restaurer: () => void = () => undefined;

beforeAll(() => {
  process.env["RUNTIME_DIRECTORY"] = path.join(tmp, "run");
  restaurer = overrideConfig({ SANDBOX_DIR: path.join(tmp, "sb") });
});

afterAll(() => {
  delete process.env["RUNTIME_DIRECTORY"];
  restaurer();
  rmSync(tmp, { recursive: true, force: true });
});

describe("résolveur du service navigateur", () => {
  it("socket et jeton du bac du compte", () => {
    const c = sandboxBrowserPaths("alice");
    expect(c.socket).toBe(path.join(tmp, "sb", "alice", AGENT_RUN_DIR, "browser.sock"));
    expect(browserService("alice")).toEqual({ socket: c.socket, token: "" });
    mkdirSync(path.dirname(c.socket), { recursive: true });
    expect(path.dirname(c.token)).toBe(path.join(tmp, "run", "navigateur"));
    mkdirSync(path.dirname(c.token), { recursive: true });
    writeFileSync(c.token, "jeton-du-bac\n");
    expect(browserService("alice")).toEqual({ socket: c.socket, token: "jeton-du-bac" });
  });

  it("dossier des jetons : RUNTIME_DIRECTORY (première entrée), sinon <data>/user_db/run ; jamais dans <P>", () => {
    expect(browserTokensDir()).toBe(path.join(tmp, "run", "navigateur"));
    process.env["RUNTIME_DIRECTORY"] = `${path.join(tmp, "autre")}:${path.join(tmp, "run")}`;
    expect(sandboxBrowserPaths("alice").relayToken).toBe(
      path.join(tmp, "autre", "navigateur", "alice.relay.token"),
    );
    expect(browserTokensDir()).toBe(path.join(tmp, "autre", "navigateur"));
    delete process.env["RUNTIME_DIRECTORY"];
    expect(browserTokensDir()).toBe(path.join(config.DATA_DIR, "user_db", "run", "navigateur"));
    process.env["RUNTIME_DIRECTORY"] = path.join(tmp, "run");
  });

  it("requête par le socket du bac avec son jeton ; un lien à la place du socket est refusé", async () => {
    const c = sandboxBrowserPaths("alice");
    const vus: string[] = [];
    const srv = createServer((req, res) => {
      vus.push(String(req.headers["authorization"]));
      res.end('{"ok":true}');
    });
    await new Promise<void>((ok) => srv.listen(c.socket, () => ok()));
    try {
      const s = browserService("alice");
      const r = await serviceRequest(s, "/health", { delaiMs: 2000 });
      expect([r.statut, r.corps.toString(), vus]).toEqual([200, '{"ok":true}', ["Bearer jeton-du-bac"]]);
      const lien = path.join(tmp, "lien.sock");
      symlinkSync(c.socket, lien);
      await expect(
        serviceRequest({ ...s, socket: lien }, "/health", { delaiMs: 2000 }),
      ).rejects.toMatchObject({
        code: "ENOTSOCK",
      });
    } finally {
      srv.close();
    }
  });

  it("a socket that another account made, at the place of the service's, never receives the token", async () => {
    const c = sandboxBrowserPaths("alice");
    const seen: unknown[] = [];
    const srv = createServer((req, res) => (seen.push(req.headers), res.end("{}")));
    await new Promise<void>((ok) => srv.listen(c.socket, () => ok()));
    const call = (): Promise<{ statut: number }> =>
      serviceRequest(browserService("alice"), "/health", { delaiMs: 2000 });
    try {
      // Second line of the token's file: the account of the service, read when it started.
      writeFileSync(c.token, `t\n${sandboxServiceSettings.uid + 1}\n`);
      await expect(call()).rejects.toMatchObject({ code: "ENOTSOCK" });
      expect(seen).toEqual([]);
      writeFileSync(c.token, `t\n${sandboxServiceSettings.uid}\n`);
      expect((await call()).statut).toBe(200);
    } finally {
      rmSync(c.token);
      srv.close();
    }
  });

  it("réponse du service du bac bornée : au-delà de la borne, la requête échoue au lieu de tout garder en mémoire", async () => {
    const c = sandboxBrowserPaths("alice");
    const srv = createServer((_req, res) => res.end(Buffer.alloc(4096, 120)));
    await new Promise<void>((ok) => srv.listen(c.socket, () => ok()));
    const avant = sandboxServiceSettings.maxResponse;
    try {
      const s = browserService("alice");
      expect((await serviceRequest(s, "/x", { delaiMs: 2000 })).corps.length).toBe(4096);
      sandboxServiceSettings.maxResponse = 1024;
      await expect(serviceRequest(s, "/x", { delaiMs: 2000 })).rejects.toMatchObject({
        code: "UND_ERR_RES_EXCEEDED_MAX_SIZE",
      });
    } finally {
      sandboxServiceSettings.maxResponse = avant;
      srv.close();
    }
  });
});
