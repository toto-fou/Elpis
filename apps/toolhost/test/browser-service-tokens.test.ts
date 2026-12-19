// SPDX-License-Identifier: MIT
/** apps/toolhost/test/browser-service-tokens.test.ts — tokens of a sandbox browser's service and relay: written in the host's private runtime folder (0700, files 0600), never in the account's folder; fresh at each service launch; after a host restart, read back and reused if the service accepts them. */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { surchargerConfig } from "@elpis/config";
import { chargerAutorite, cheminsNavigateurBac, serviceNavigateur } from "@elpis/browser";
import "@elpis/browser/test";

const tmpDir = mkdtempSync(path.join(tmpdir(), "nav-jetons-"));
const launches: { service: string; relay: string }[] = [];
let stops = 0;
let slowStopMs = 0;
let runningAtLaunch: boolean[] = [];
let server: Server | null = null;
let servedToken = "";

/** Fake sandbox service: answers /health 200 only to the token it was given at launch. */
async function startFakeService(socket: string, token: string): Promise<void> {
  await closeService();
  servedToken = token;
  rmSync(socket, { force: true });
  server = createServer((req, res) => {
    const ok = req.headers["authorization"] === `Bearer ${servedToken}`;
    res.statusCode = ok ? 200 : 401;
    res.end(JSON.stringify({ ok, uptime_sec: 5 }));
  });
  await new Promise<void>((done) => server?.listen(socket, done));
}

async function closeService(): Promise<void> {
  const s = server;
  server = null;
  if (s) await new Promise<void>((done) => (s.closeAllConnections(), s.close(() => done())));
}

vi.mock("../src/mcp/espace", () => ({
  bacDuCompteOutil: async (): Promise<unknown> => ({
    networkProfile: { id: "isolated", mode: "none", ips: [], domains: [], ports: [] },
    ensureRunning: async () => ({ running: true }),
    marquerActivite: async () => undefined,
    agent: { stat: async () => [{ kind: "missing" }] },
    stopBrowser: async () => {
      stops++;
      if (slowStopMs > 0) setTimeout(() => void closeService(), slowStopMs);
      else await closeService();
    },
    startBrowser: async (settings: Record<string, string>, [service = "", relay = ""]: string[]) => {
      runningAtLaunch.push(server !== null);
      launches.push({ service, relay });
      expect(JSON.stringify(settings)).not.toContain(service);
      await startFakeService(cheminsNavigateurBac("alice").socket, service);
      return process.getuid?.();
    },
  }),
}));
vi.mock("@elpis/sandbox", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  browserMounts: () => [],
}));

const { closeBrowserRelays, browserOverrides, browserTimings, accountService } =
  await import("../src/mcp/browser/sandbox-service");

let restore: () => void = () => undefined;

beforeAll(() => {
  restore = surchargerConfig({ SANDBOX_DIR: path.join(tmpDir, "sb") });
  process.env["RUNTIME_DIRECTORY"] = path.join(tmpDir, "run");
  browserOverrides.authority = chargerAutorite(path.join(tmpDir, "ca"));
  browserTimings.probeMs = 10;
  mkdirSync(path.dirname(cheminsNavigateurBac("alice").socket), { recursive: true });
});

afterEach(async () => {
  await closeBrowserRelays();
  await closeService();
  launches.length = 0;
  stops = 0;
  slowStopMs = 0;
  runningAtLaunch = [];
  rmSync(path.join(tmpDir, "run"), { recursive: true, force: true });
});

afterAll(() => {
  restore();
  delete process.env["RUNTIME_DIRECTORY"];
  browserOverrides.authority = null;
  rmSync(tmpDir, { recursive: true, force: true });
});

const firstLine = (f: string): string => readFileSync(f, "utf8").split("\n")[0] ?? "";

describe("tokens of a sandbox browser", () => {
  it("written in the runtime folder (0700, files 0600), never in the account's folder; read by the resolver", async () => {
    const s = await accountService("alice");
    const c = cheminsNavigateurBac("alice");
    expect(path.dirname(c.jeton)).toBe(path.join(tmpDir, "run", "navigateur"));
    expect(statSync(path.dirname(c.jeton)).mode & 0o777).toBe(0o700);
    for (const f of [c.jeton, c.jetonRelais]) expect(statSync(f).mode & 0o777).toBe(0o600);
    expect(s).toEqual({ socket: c.socket, jeton: firstLine(c.jeton), uid: process.getuid?.() });
    expect(serviceNavigateur("alice")).toEqual(s);
    expect(launches).toEqual([{ service: firstLine(c.jeton), relay: firstLine(c.jetonRelais) }]);
    expect(launches[0]?.service).toMatch(/^[0-9a-f]{64}$/);
    expect(readdirSync(path.join(tmpDir, "run", "navigateur")).sort()).toEqual([
      "alice.relay.token",
      "alice.service.token",
    ]);
    expect(readdirSync(c.dossier).filter((n) => n.endsWith(".token"))).toEqual([]);
  });

  it("healthy service: tokens and service reused by the same process, no restart", async () => {
    await accountService("alice");
    const c = cheminsNavigateurBac("alice");
    const before = [firstLine(c.jeton), firstLine(c.jetonRelais)];
    await accountService("alice");
    await accountService("alice");
    expect(launches).toHaveLength(1);
    expect(stops).toBe(0);
    expect([firstLine(c.jeton), firstLine(c.jetonRelais)]).toEqual(before);
  });

  it("tool host restarted: the service that accepts the tokens read back is reused, no restart nor fresh token", async () => {
    await accountService("alice");
    const c = cheminsNavigateurBac("alice");
    const before = [firstLine(c.jeton), firstLine(c.jetonRelais)];
    await closeBrowserRelays();
    const s = await accountService("alice");
    expect(stops).toBe(0);
    expect(launches).toHaveLength(1);
    expect(s.jeton).toBe(before[0]);
    expect([firstLine(c.jeton), firstLine(c.jetonRelais)]).toEqual(before);
  });

  it("tool host restarted: the service that refuses the tokens read back is restarted once with fresh tokens", async () => {
    await accountService("alice");
    const c = cheminsNavigateurBac("alice");
    const first = { service: firstLine(c.jeton), relay: firstLine(c.jetonRelais) };
    await closeBrowserRelays();
    servedToken = "autre";
    const s = await accountService("alice");
    expect(stops).toBe(1);
    expect(launches).toHaveLength(2);
    expect(launches[1]?.service).not.toBe(first.service);
    expect(launches[1]?.relay).not.toBe(first.relay);
    expect(s.jeton).toBe(launches[1]?.service);
    expect(firstLine(c.jeton)).toBe(launches[1]?.service);
    expect(firstLine(c.jetonRelais)).toBe(launches[1]?.relay);
  });

  it("token refused: the new service starts only once the old one, which still answers, is gone", async () => {
    await accountService("alice");
    await closeBrowserRelays();
    servedToken = "autre";
    slowStopMs = 400;
    await accountService("alice");
    expect(stops).toBe(1);
    expect(runningAtLaunch).toEqual([false, false]);
  });

  it("service token: the in-memory one, even if the file is missing or changed", async () => {
    const first = await accountService("alice");
    const c = cheminsNavigateurBac("alice");
    rmSync(c.jeton);
    expect((await accountService("alice")).jeton).toBe(first.jeton);
    expect(first.jeton).toBe(launches[0]?.service);
  });

  it("service restarted by this process (service stopped): tokens renewed at each launch", async () => {
    await accountService("alice");
    await closeService();
    await accountService("alice");
    expect(launches).toHaveLength(2);
    expect(launches[1]?.service).not.toBe(launches[0]?.service);
    expect(launches[1]?.relay).not.toBe(launches[0]?.relay);
    expect(existsSync(cheminsNavigateurBac("alice").jeton)).toBe(true);
  });
});
