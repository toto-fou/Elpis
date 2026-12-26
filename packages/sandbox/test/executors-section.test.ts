// SPDX-License-Identifier: MIT
/** packages/sandbox/test/executors-section.test.ts — the typed executors section as the sandbox reads it: no container created on an unreadable isolation setting, raw entry points of the console read like config.json, the fields consumers read, and 10,000 arbitrary Docker inspections that never break their readers. */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { brancherJournal } from "@elpis/common";
import { overrideConfig } from "@elpis/config";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  configBacDepuis,
  definirFabriqueAgent,
  DEFAUTS_DISQUE,
  domainesEpingles,
  ExecError,
  sandboxSettings,
  mountSettings,
  browserMountSources,
  sandboxAdminConfigFrom,
  UserSandbox,
} from "../src/index";
import { gitRuleFrom, networkProfileFrom } from "../src/profils";
import type { EtatBac } from "../src/index";
import { readEntry } from "../src/hardening";
import { configuredImage, executorsSection, profilReseauDepuis } from "../src/test";
import { regleGitDepuis, seuilsDisqueDepuis } from "./raw-readers";
import { dossierTemporaire, FauxCli } from "./aides";

const mute = (): void => undefined;

describe("an isolation setting that cannot be read creates no container", () => {
  let dir = "";
  let cleanup: () => void = () => undefined;
  let restore: () => void = () => undefined;
  let wait = 0;
  const warnings: string[] = [];

  beforeEach(() => {
    [dir, cleanup] = dossierTemporaire("elpis-sandbox-refusal-");
    mkdirSync(path.join(dir, "sb", "alice", "work"), { recursive: true });
    mkdirSync(path.join(dir, "agent"));
    writeFileSync(path.join(dir, "agent", "demarrage.sh"), "#!/bin/sh\n");
    mountSettings.agentDir = path.join(dir, "agent");
    browserMountSources.playwright = "/nonexistent/ms-playwright";
    restore = overrideConfig({ SANDBOX_DIR: path.join(dir, "sb") });
    vi.stubEnv("SANDBOX_READINESS_CACHE", "0");
    wait = sandboxSettings.creationWaitMs;
    sandboxSettings.creationWaitMs = 0;
    warnings.length = 0;
    brancherJournal(() => ({
      debug: mute,
      info: mute,
      warn: (...a: unknown[]) => warnings.push(a.join(" ")),
      error: mute,
    }));
    definirFabriqueAgent(() => ({
      hello: async () => ({}),
      archive: () => Promise.reject(new Error("unused")),
      extract: () => Promise.reject(new Error("unused")),
    }));
  });

  afterEach(() => {
    definirFabriqueAgent(null);
    brancherJournal(null);
    sandboxSettings.creationWaitMs = wait;
    mountSettings.agentDir = null;
    browserMountSources.playwright = null;
    restore();
    vi.unstubAllEnvs();
    cleanup();
  });

  const absent: EtatBac = {
    exists: false,
    running: false,
    container_id: null,
    container_name: null,
    image: null,
    started_at: null,
    error: null,
  };

  it.each([
    ["runtime", { runtime: true }, "executors.runtime"],
    ["runtime", { runtime: ["runsc"] }, "executors.runtime"],
    ["extra_run_args", { extra_run_args: "--shm-size=1g" }, "executors.extra_run_args"],
    ["extra_run_args", { extra_run_args: ["--dns", null, "192.0.2.1"] }, "executors.extra_run_args"],
  ])("%s %j: start refused, the key named in the log and never the value", async (_key, executors, key) => {
    const cfg = sandboxAdminConfigFrom(executorsSection(executors), mute);
    expect(cfg.unreadableKeys).toEqual([key]);
    const cli = new FauxCli();
    const sb = new UserSandbox(1, "alice", path.join(dir, "sb", "alice", "work"), cfg, "isolated", { cli });
    await expect(sb.ensureRunningLocked(absent)).rejects.toBeInstanceOf(ExecError);
    expect(cli.appels.some((a) => a[0] === "run")).toBe(false);
    expect(warnings.filter((w) => w.includes("not created"))).toEqual([
      `[sandbox] elpis-sb-alice not created: ${key} unreadable in config.json`,
    ]);
  });

  it("readable or unset isolation settings create the container", async () => {
    for (const executors of [
      {},
      { runtime: null, extra_run_args: null },
      { runtime: " runc ", extra_run_args: [] },
    ]) {
      const cfg = sandboxAdminConfigFrom(executorsSection(executors), mute);
      expect(cfg.unreadableKeys).toEqual([]);
      const cli = new FauxCli();
      const sb = new UserSandbox(1, "alice", path.join(dir, "sb", "alice", "work"), cfg, "isolated", { cli });
      await sb.ensureRunningLocked(absent);
      expect(cli.appels.some((a) => a[0] === "run")).toBe(true);
    }
  });
});

describe("profile entries kept or dropped", () => {
  it("an entry whose id reads stays a profile, named by its id, when its name is whitespace or not text; an empty name drops it", () => {
    const cfg = configBacDepuis(
      executorsSection({
        network_profiles: [
          { id: "web", name: 5, mode: "bridge", git_access: "servers", git_servers: ["git.lan"] },
          { id: "lan", name: " ", mode: "allowlist_ip", ips: ["10.0.0.0/24"] },
          { id: 7, name: "Seven" },
          { id: "gone", name: 0, mode: "bridge" },
          { id: "empty", name: "", mode: "bridge" },
        ],
      }),
      mute,
    );
    expect(cfg.network_profiles.map((p) => [p.id, p.name, p.mode, p.git_access, p.git_servers])).toEqual([
      ["isolated", "Fully isolated", "none", "all", []],
      ["web", "web", "bridge", "servers", ["git.lan"]],
      ["lan", "lan", "allowlist_ip", "all", []],
      ["7", "Seven", "none", "all", []],
    ]);
  });
});

describe("raw entry points of the console read like config.json", () => {
  const entries: unknown[] = [
    {
      id: "web",
      name: "Web",
      mode: "allowlist_ip",
      ips: ["10.0.0.9/24"],
      domains: ["Example.COM."],
      ports: ["443", 80.5],
    },
    { id: "open", name: "Open", mode: "bridge", block_lan: "false", block_host: [], git_access: 5 },
    {
      id: "git",
      name: "Git",
      git_access: "servers",
      git_servers: ["https://Git.Example.com/org.git", null, 5],
    },
  ];

  it("profilReseauDepuis and regleGitDepuis give what the typed section gives", () => {
    for (const raw of entries) {
      const [entry] = executorsSection({ network_profiles: [raw] }).network_profiles;
      if (entry === undefined) throw new Error("no entry");
      expect(profilReseauDepuis(raw, mute)).toEqual(networkProfileFrom(entry, mute));
      expect(regleGitDepuis(raw, "x", mute)).toEqual(gitRuleFrom(entry, "x", mute));
    }
  });

  it("an entry that names no valid profile throws", () => {
    for (const raw of [null, "web", { id: "Web", name: "W" }, { id: "web" }])
      expect(() => profilReseauDepuis(raw, mute), JSON.stringify(raw)).toThrow(RangeError);
  });

  it("seuilsDisqueDepuis and configuredImage read their key as config.json does", () => {
    expect(seuilsDisqueDepuis({ warn_pct: "50", refuse_pct: 60 })).toEqual({ warn_pct: 50, refuse_pct: 60 });
    expect(seuilsDisqueDepuis({ warn_pct: 50.5 })).toEqual({ warn_pct: 50, refuse_pct: 97 });
    expect(seuilsDisqueDepuis({ warn_pct: "50.5" })).toEqual(DEFAUTS_DISQUE);
    expect(seuilsDisqueDepuis("x")).toEqual(DEFAUTS_DISQUE);
    expect([configuredImage(" autre/image:1 "), configuredImage(5), configuredImage(null)]).toEqual([
      "autre/image:1",
      "elpis/sandbox:1.8.1",
      "elpis/sandbox:1.8.1",
    ]);
  });
});

describe("fields their consumers read", () => {
  it("ConfigBac and ProfilReseau keep every key read in apps/core and apps/toolhost", () => {
    const cfg = configBacDepuis(
      executorsSection({ network_profiles: [{ id: "web", name: "W", mode: "bridge" }] }),
      mute,
    );
    expect(Object.keys(cfg).sort()).toEqual([
      "allow_sudo",
      "cpu_quota_pct",
      "exec_user",
      "extra_run_args",
      "force_user_docker",
      "idle_kill_hours",
      "memory_mb",
      "network_profiles",
      "pids_max",
      "runtime",
      "timeout_s",
      "unreadableKeys",
    ]);
    expect(Object.keys(cfg.network_profiles[1] ?? {}).sort()).toEqual([
      "block_host",
      "block_lan",
      "block_metadata",
      "description",
      "dns",
      "domains",
      "git_access",
      "git_servers",
      "id",
      "ips",
      "mode",
      "name",
      "ports",
    ]);
  });
});

/** Seeded generator (mulberry32): same cases on every run. */
function generator(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// prettier-ignore
const JSON_PIECES = [
  "null", "true", "false", "0", "1", '"NET_ADMIN"', '"ALL"', '"no-new-privileges"', '"no-new-privileges:true"',
  '["NET_ADMIN"]', '["no-new-privileges"]', '[1]', '[["x"]]', "{}", '{"a":["1.2.3.4"]}', '{"a":"1.2.3.4"}',
  '{"__proto__":["1.2.3.4"]}', '{"constructor":[]}', "[", "NaN", '"', "", " ",
];

describe("10,000 arbitrary Docker inspections", () => {
  beforeEach(() => brancherJournal(() => ({ debug: mute, info: mute, warn: mute, error: mute })));
  afterEach(() => brancherJournal(null));

  it("the entry reader and the pinned-addresses reader give a value of their shape or null, and never throw", () => {
    const next = generator(0x1d0c4e);
    const pick = (): string => JSON_PIECES[Math.floor(next() * JSON_PIECES.length)] ?? "";
    for (let i = 0; i < 10_000; i++) {
      const lines = Array.from({ length: 1 + Math.floor(next() * 4) }, pick).join("\n");
      const entry = readEntry(lines);
      if (entry !== null)
        expect([typeof entry.network, typeof entry.noNewPrivileges], `case ${i}`).toEqual([
          "boolean",
          "boolean",
        ]);
      const pinned = domainesEpingles(pick());
      if (pinned !== null)
        for (const ips of Object.values(pinned))
          expect(
            ips.every((ip) => typeof ip === "string"),
            `case ${i}`,
          ).toBe(true);
    }
  });
});
