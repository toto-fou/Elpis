// SPDX-License-Identifier: MIT
/** packages/sandbox/test/isolated-builtin.test.ts — the network of the built-in isolated profile is the code's: an entry with its id keeps its name, description and Git rule, its network settings are not read (one warning by key path), and the other entries are read; a profile that does not exist reaches nothing, repositories included. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { brancherJournal } from "@elpis/common";
import { invalidateConfigCache, overrideConfig } from "@elpis/config";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { chargerConfigBac, oublierSignalements, profilParId } from "../src/index";
import { profilReseauDepuis } from "../src/test";

const OPEN_ISOLATED = {
  id: "isolated",
  name: "Ouvert à tous",
  description: "réécrit",
  mode: "bridge",
  ips: ["10.0.0.0/8"],
  domains: ["example.com"],
  ports: [443],
  block_lan: true,
  git_access: "servers",
  git_servers: ["git.example.com"],
};
const CLOSED_NETWORK = {
  id: "isolated",
  mode: "none",
  ips: [],
  domains: [],
  ports: [],
  dns: [],
  block_metadata: false,
  block_lan: false,
  block_host: false,
};
const BUILT_IN = {
  ...CLOSED_NETWORK,
  name: "Fully isolated",
  description: "No network access. Highest security.",
  git_access: "all",
  git_servers: [],
};
/** A profile that does not exist, or no longer. */
const NO_ACCESS = { ...BUILT_IN, git_access: "servers" };
/** The open entry once read: its own name, description and Git rule on the built-in network. */
const READ = {
  ...CLOSED_NETWORK,
  name: "Ouvert à tous",
  description: "réécrit",
  git_access: "servers",
  git_servers: ["git.example.com"],
};
const WARNING =
  "config.json › executors.network_profiles: the network of the built-in profile isolated is fixed (no network), these keys of its entry are not read: mode, ips, domains, ports";

let dir = "";
let restore: () => void = () => undefined;
const warnings: string[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "elpis-isolated-"));
  restore = overrideConfig({ CONFIG_JSON_PATH: join(dir, "config.json") });
  oublierSignalements();
  warnings.length = 0;
  const mute = (): void => undefined;
  brancherJournal(() => ({
    debug: mute,
    info: mute,
    warn: (...a: unknown[]) => warnings.push(a.map(String).join(" ")),
    error: mute,
  }));
});

afterEach(() => {
  brancherJournal(null);
  restore();
  invalidateConfigCache();
  rmSync(dir, { recursive: true, force: true });
});

function writeProfiles(profiles: unknown[]): void {
  writeFileSync(
    join(dir, "config.json"),
    JSON.stringify({ executors: { network_profiles: profiles } }),
    "utf-8",
  );
  invalidateConfigCache();
}

describe("the built-in isolated profile", () => {
  it("an entry written as an open profile is closed, warned once by key path; its name, description, Git rule and the other entries are read", () => {
    writeProfiles([{ id: "web", name: "Web", mode: "bridge" }, OPEN_ISOLATED]);
    for (let i = 0; i < 2; i++) {
      const cfg = chargerConfigBac();
      expect(cfg.network_profiles.map((p) => [p.id, p.mode])).toEqual([
        ["web", "bridge"],
        ["isolated", "none"],
      ]);
      expect(profilParId(cfg, "isolated")).toEqual(READ);
    }
    expect(warnings.filter((w) => w.includes("built-in"))).toEqual([WARNING]);
    expect(warnings.join("\n")).not.toContain("example");
  });

  it("an entry as the console writes it (mode none, no network) is read as written, without a warning", () => {
    writeProfiles([
      {
        id: "isolated",
        name: "Isolé maison",
        mode: "none",
        ips: [],
        domains: [],
        ports: [],
        dns: [],
        description: "",
        git_access: "accounts",
        git_servers: [],
      },
    ]);
    expect(profilParId(chargerConfigBac(), "isolated")).toEqual({
      ...CLOSED_NETWORK,
      name: "Isolé maison",
      description: "",
      git_access: "accounts",
      git_servers: [],
    });
    expect(warnings.filter((w) => w.includes("built-in"))).toEqual([]);
  });

  it("an entry written with spaces is read; an unknown id or no id reaches nothing, repositories included", () => {
    writeProfiles([
      { ...OPEN_ISOLATED, id: " isolated " },
      { id: "lan", name: "LAN", mode: "allowlist_ip", ips: ["10.0.0.0/24"] },
    ]);
    const cfg = chargerConfigBac();
    expect(profilParId(cfg, "isolated")).toEqual(READ);
    for (const id of ["unknown", ""]) expect(profilParId(cfg, id), id).toEqual(NO_ACCESS);
    expect(profilParId(cfg, "lan").ips).toEqual(["10.0.0.0/24"]);
    writeProfiles([{ id: "lan", name: "LAN" }]);
    expect(profilParId(chargerConfigBac(), "isolated")).toEqual(BUILT_IN);
    expect(profilParId(chargerConfigBac(), "unknown")).toEqual(NO_ACCESS);
  });

  it("the console's raw entry point reads the entry the same way", () => {
    expect(profilReseauDepuis(OPEN_ISOLATED, () => undefined)).toEqual(READ);
  });
});
