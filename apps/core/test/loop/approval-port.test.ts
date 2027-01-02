// SPDX-License-Identifier: MIT
/** apps/core/test/loop/approval-port.test.ts — the approval port on a database: the account's own rules and sensitive files read with the chat state, what a chat or the account keeps allowed (written, revoked), the rule each host falls under for the account's network. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { networkInterfaces, tmpdir } from "node:os";
import path from "node:path";

import { createUser, getUserSettings, mergeUserSettings } from "@elpis/auth";
import { overrideConfig } from "@elpis/config";
import { schemaCorpsReglages } from "@elpis/contracts";
import { initDb } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { remplacerBase } from "../../src/base";
import { setChatApprovalMode } from "../../src/chat/stockage";
import { identiteRelais } from "../../src/relay";
import { approvalPortOf } from "../../src/settings/approval-port";
import { readAccountSettings, writeAccountSettings } from "../../src/settings/document";
import { journal } from "../../src/journal";
import { approvalPort, installApprovals } from "../../src/loop/ports";
import type { ApprovalPort } from "../../src/loop/ports";

let t: BaseDeTest;
let uid = 0;
let folder = "";
let restore: () => void;

beforeEach(async () => {
  folder = mkdtempSync(path.join(tmpdir(), "elpis-approval-port-"));
  restore = overrideConfig({ CONFIG_JSON_PATH: path.join(folder, "config.json") });
  t = ouvrirBaseDeTest("sqlite");
  remplacerBase(t.base);
  await initDb(t.base);
  uid = await createUser(t.base, "alice", "mdp-alice-1");
  installApprovals(approvalPortOf(t.base, identiteRelais));
  await write({ beta_features: { approvals: true } });
});

afterEach(async () => {
  installApprovals(null);
  remplacerBase(undefined);
  restore();
  await t.fermer();
  rmSync(folder, { recursive: true, force: true });
});

const write = (body: unknown): Promise<void> =>
  writeAccountSettings(t.base, uid, schemaCorpsReglages.parse(body), "main", journal("test"));

function realPort(): ApprovalPort {
  const p = approvalPort();
  if (p === null) throw new Error("approval port not installed");
  return p;
}

const createChat = (): Promise<unknown> =>
  t.base.run(
    "INSERT INTO chats(id, user_id, title, messages_json, updated_at) VALUES('c', ?, 't', '[]', ?)",
    [uid, Date.now() / 1000],
  );

describe("approval port", () => {
  it("off until the account turns the beta on, and for a run without an account", async () => {
    await mergeUserSettings(t.base, uid, (s) => void delete s["beta_features"]);
    for (const who of [uid, null])
      expect(await realPort().state(who, null)).toMatchObject({ enabled: false });
  });

  it("a sub-agent follows the mode and the approvals of its chat; nothing of the chat is read while approvals are off", async () => {
    await createChat();
    await setChatApprovalMode(t.base, uid, "c", "step");
    await realPort().keep(uid, "c", ["network_lan:nas.lan"]);
    const followed = { enabled: true, mode: "step", grants: ["network_lan:nas.lan"] };
    expect(await realPort().state(uid, "c")).toMatchObject(followed);
    expect(await realPort().state(uid, "c#task-1")).toMatchObject(followed);
    await write({ beta_features: { approvals: false } });
    expect(await realPort().state(uid, "c")).toMatchObject({ enabled: false, grants: [] });
  });

  it("the chat's mode wins over the account's default, which wins over standard", async () => {
    await createChat();
    const mode = async (chatId: string | null): Promise<unknown> =>
      (await realPort().state(uid, chatId)).mode;
    expect(await mode("c")).toBe("standard");
    await write({ approval_mode_default: "step" });
    expect(await mode("c")).toBe("step");
    await setChatApprovalMode(t.base, uid, "c", "auto");
    expect([await mode("c"), await mode(null)]).toEqual(["auto", "step"]);
  });

  it("the state reads the rules, the own rules and the sensitive files in the same call", async () => {
    const approval_custom_rules = [
      { kind: "type", type: "delete", action: "ask" },
      { kind: "tool", pattern: "pw_*", action: "deny" },
      { kind: "command", pattern: "rm *", action: "ask" },
    ];
    await write({
      tool_approvals: { git_push: "deny" },
      approval_custom_rules,
      approval_sensitive_paths: [".env"],
      approval_sensitive_mode: "deny",
    });
    expect(await realPort().state(uid, null)).toMatchObject({
      rules: { git_push: "deny", network_lan: "ask", network_internet: "allow" },
      custom: approval_custom_rules,
      sensitive: [".env"],
      sensitiveMode: "deny",
    });
  });

  it("an own rule that does not read is skipped, by the loop as on the page: the others, Deny among them, still hold", async () => {
    const deny = { kind: "command", pattern: "rm *", action: "deny" };
    await mergeUserSettings(
      t.base,
      uid,
      (s) => void (s["approval_custom_rules"] = [{ ...deny, action: "allow" }, { kind: "regex" }, deny]),
    );
    expect((await realPort().state(uid, null)).custom).toEqual([deny]);
    const page = await readAccountSettings(t.base, uid, journal("test"), "main");
    expect(page["approval_custom_rules"]).toEqual([deny]);
    await write({ approval_custom_rules: page["approval_custom_rules"] });
  });

  it("what the chat and the account keep allowed are read together, each written and revoked on its own side", async () => {
    await createChat();
    const p = realPort();
    await p.keep(uid, "c", ["git_push:portal", "sensitive:.env"]);
    await p.keep(uid, "c", ["git_push:portal"]);
    await p.keep(uid, null, ["network_lan:nas.lan"]);
    const grants = async (chatId: string | null): Promise<readonly string[]> =>
      (await p.state(uid, chatId)).grants;
    expect(await grants("c")).toEqual(["git_push:portal", "sensitive:.env", "network_lan:nas.lan"]);
    expect(await grants(null)).toEqual(["network_lan:nas.lan"]);
    expect(await p.revoke(uid, "c", "sensitive:.env")).toBe(true);
    expect(await p.revoke(uid, null, "git_push:portal")).toBe(true);
    expect(await grants("c")).toEqual(["git_push:portal", "network_lan:nas.lan"]);
    expect(await p.revoke(uid, null, "network_lan:nas.lan")).toBe(true);
    expect(await grants(null)).toEqual([]);
    expect(await p.revoke(uid, "elsewhere", "git_push:portal")).toBe(false);
  });

  it("the account's list keeps the latest 500; one that does not read counts as empty and is written anew", async () => {
    await mergeUserSettings(t.base, uid, (s) => void (s["approval_always"] = "garbage"));
    expect((await realPort().state(uid, null)).grants).toEqual([]);
    await realPort().keep(
      uid,
      null,
      Array.from({ length: 501 }, (_, i) => `network_lan:h${i}`),
    );
    const stored = (await getUserSettings(t.base, uid))["approval_always"] as string[];
    expect([stored.length, stored[0], stored.at(-1)]).toEqual([500, "network_lan:h1", "network_lan:h500"]);
  });

  it("the page cannot write the list: a settings save leaves it as it was", async () => {
    await realPort().keep(uid, null, ["git_push:portal"]);
    await write({ approval_always: [], approval_mode_default: "auto" });
    expect(await getUserSettings(t.base, uid)).toMatchObject({
      approval_always: ["git_push:portal"],
      approval_mode_default: "auto",
    });
  });

  it("each host falls under the rule of its place, none where the network of the account refuses it", async () => {
    const open = { mode: "bridge", block_metadata: true, block_lan: false, block_host: true };
    const profiles = [
      { id: "open", name: "Open", ...open },
      { id: "no-lan", name: "No LAN", ...open, block_lan: true },
      { id: "listed", name: "Listed", mode: "allowlist_ip", ips: ["10.20.0.7"], ports: [5432] },
    ];
    writeFileSync(
      path.join(folder, "config.json"),
      JSON.stringify({ executors: { network_profiles: profiles } }),
    );
    const rules = async (profile: string, browser = false): Promise<readonly (string | null)[]> => {
      await mergeUserSettings(t.base, uid, (s) => void (s["network_profile_id"] = profile));
      const hosts = [
        { host: "10.20.0.7", port: 5432 },
        { host: "10.20.0.7", port: 22 },
        { host: "10.20.0.7", port: null },
        { host: "1.1.1.1", port: 443 },
        { host: "169.254.169.254", port: 80 },
      ];
      return realPort().networkRules(uid, hosts, browser);
    };
    const lan = "network_lan";
    expect(await rules("open")).toEqual([lan, lan, lan, "network_internet", null]);
    expect(await rules("no-lan")).toEqual([null, null, null, "network_internet", null]);
    expect(await rules("listed")).toEqual([lan, null, lan, null, null]);
    expect(await rules("isolated")).toEqual(Array(5).fill(null));
    expect(await rules("open", true)).toEqual([lan, lan, lan, "network_internet", null]);
  });

  const own = Object.entries(networkInterfaces())
    .flatMap(([name, all]) => (/^(?:docker|br-|veth|virbr)/u.test(name) ? [] : (all ?? [])))
    .find((i) => i.family === "IPv4" && !i.internal)?.address;
  it.skipIf(own === undefined)(
    "the browser never joins this machine, which an open profile may",
    async () => {
      const open = { id: "open", name: "Open", mode: "bridge", block_lan: false, block_host: false };
      writeFileSync(
        path.join(folder, "config.json"),
        JSON.stringify({ executors: { network_profiles: [open] } }),
      );
      await mergeUserSettings(t.base, uid, (s) => void (s["network_profile_id"] = "open"));
      const hosts = [{ host: own ?? "", port: 80 }];
      const asked = (browser: boolean) => realPort().networkRules(uid, hosts, browser);
      expect([await asked(false), await asked(true)]).toEqual([["network_lan"], [null]]);
    },
  );
});
