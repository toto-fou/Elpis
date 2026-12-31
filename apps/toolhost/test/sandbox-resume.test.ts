// SPDX-License-Identifier: MIT
/** apps/toolhost/test/sandbox-resume.test.ts — sandboxes left running by a former start of the host: back on the network once each, looked at again while Docker or the core is silent; those of former options stopped. */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";

import { overrideConfig } from "@elpis/config";
import { UserSandbox } from "@elpis/sandbox";
import { forgetAll, resolveUsername } from "@elpis/security";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CallbackClient } from "../src/callback";
import { resumeSandboxes } from "../src/sandbox/resume";
import { dossierTemporaire, journalMuet, SVC } from "./aides";

const NAMES: Record<number, string> = { 3: "alice", 4: "jean.dupont" };
/** What the core answers about an account. */
let core: (userId: number) => { status: number; body: unknown };
const known = (userId: number): { status: number; body: unknown } =>
  userId in NAMES
    ? {
        status: 200,
        body: { ok: true, user_id: userId, username: NAMES[userId], network_profile_id: "open" },
      }
    : { status: 200, body: { ok: false } };
const server = createServer((req, res) => {
  const { status, body } = core(Number(new URL(req.url ?? "", "http://core").searchParams.get("user_id")));
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
});
let client: CallbackClient;
let resumed: string[];
/** Docker does not say whether this one's container runs. */
let silentFor = "";
let undo: (() => void)[] = [];
/** No outdated sandbox to stop. */
const none = async (): Promise<void> => undefined;

beforeEach(async () => {
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const appUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  client = new CallbackClient({ appUrl, jeton: SVC, journal: journalMuet });
  const [dir, clean] = dossierTemporaire("resume-");
  undo = [overrideConfig({ SANDBOX_DIR: path.join(dir, "sb") }), clean, forgetAll];
  core = known;
  resumed = [];
  silentFor = "";
  vi.spyOn(UserSandbox.prototype, "resumeNetwork").mockImplementation(async function (this: UserSandbox) {
    resumed.push(`${this.containerName} ${resolveUsername(this.userId)}`);
    if (this.username === silentFor) throw new Error("docker call timeout");
    return true;
  });
});

afterEach(async () => {
  vi.restoreAllMocks();
  for (const f of undo) f();
  server.closeAllConnections();
  await new Promise((ok) => server.close(ok));
});

describe("sandboxes left running", () => {
  it("each put back once under the name the core gives, one Docker says nothing of looked at again, an account refused left aside", async () => {
    const pass = resumeSandboxes(client, async () => [3, 9, 4], none);
    silentFor = "alice";
    await pass();
    silentFor = "";
    for (let i = 0; i < 2; i++) await pass();
    // The accounts of one pass are put back together: in any order.
    expect([...resumed].sort()).toEqual([
      "elpis-sb-alice alice",
      "elpis-sb-alice alice",
      "elpis-sb-jeandupont jean.dupont",
    ]);
  });

  it("core silent: the rest waits for the next pass", async () => {
    const pass = resumeSandboxes(client, async () => [4, 3], none);
    core = (id) => (id === 3 ? { status: 503, body: {} } : known(id));
    await pass();
    expect(resumed).toEqual(["elpis-sb-jeandupont jean.dupont"]);
    core = known;
    await pass();
    expect(resumed).toEqual(["elpis-sb-jeandupont jean.dupont", "elpis-sb-alice alice"]);
  });

  it("outdated ones: stopped before the rest, again at each pass until none runs", async () => {
    const stop = vi.fn(async () => undefined).mockRejectedValueOnce(new Error("still running: elpis-sb-x"));
    const pass = resumeSandboxes(client, async () => [4], stop);
    await pass();
    expect(resumed).toEqual(["elpis-sb-jeandupont jean.dupont"]);
    for (let i = 0; i < 2; i++) await pass();
    expect([stop.mock.calls.length, resumed.length]).toEqual([2, 1]);
  });

  it("Docker silent: listed again at the next pass, then never again", async () => {
    const running = vi.fn(async () => [4]).mockRejectedValueOnce(new Error("docker ps failed"));
    const pass = resumeSandboxes(client, running, none);
    for (let i = 0; i < 3; i++) await pass();
    expect([running.mock.calls.length, resumed]).toEqual([2, ["elpis-sb-jeandupont jean.dupont"]]);
  });
});

describe("account asked by its id", () => {
  it.each([
    ["known", known(4), "open"],
    ["refused", { status: 200, body: { ok: false } }, null],
    ["reply that does not fit", { status: 200, body: { ok: true, user_id: "?" } }, undefined],
    ["core in error", { status: 500, body: {} }, undefined],
  ])("%s", async (_case, reply, profile) => {
    core = () => reply;
    expect(await client.networkProfileOf(4)).toBe(profile);
  });
});
